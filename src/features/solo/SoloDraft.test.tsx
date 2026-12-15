// @vitest-environment jsdom
import { soloDraft } from "../channel-navigation/routes";
import {
  MESSAGE_TOKENS_TAG,
  MESSAGE_TOKENS_TEXT_TAG,
  signedMessageTokenTags,
  tokensTextDigest,
} from "../messages/message-tokens";
import "@testing-library/jest-dom/vitest";
import { webcrypto } from "node:crypto";
import { projectTemplateId } from "./workspace";
import { composerDOMFixture } from "../messages/composer-testing";
import {
  assert,
  afterEach,
  beforeEach,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import type { ReactElement } from "react";
import { mentionDraft } from "../messages/mention-draft";
import {
  projectComposerDocument,
  readComposerDocument,
} from "../messages/composer-document";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RelaySession } from "../relay/session";
import * as modelStorage from "../messages/solo-model-picks-storage";
import { forgetSoloModelPicks } from "../messages/solo-model-picks";
import { readView, writeView } from "../../shared/view-state";
import { linkedDraftKey, type LinkedChat } from "./linked-chat";
import { SoloDraft, resetNewChatProject } from "./SoloDraft";
import {
  regionDraftKey,
  regionStartKey,
} from "../channel-navigation/solo-navigation";
import { writeDefaultLifetime } from "./default-lifetime";
import { ToastProvider } from "../../shared/design-system/ui/Toast";
import { ChatNotStarted, createChannelWrites } from "../relay/channel-writes";
import { createOutbox } from "../relay/outbox";
import { keypair, signed } from "../relay/testing";
import { ownedSoloAgents } from "../relay/solo-admins";
import { SOLO_LABEL } from "./labels";
import { attachmentDraft } from "../messages/attachment-draft";
import type {
  ComposerToolProps,
  ConversationExtensions,
} from "../conversation/contracts";
import { createAgentChoices } from "../agents/choices";
import { createAgentLibrary } from "../agents/library";
import { AgentsContext } from "../agents/react";
import type { Agents } from "../agents/service";
import { MentionCompletion } from "../../bundled/mentions/MentionCompletion";
import { mentionQuery } from "../../bundled/mentions/mention-query";
import { ChannelCompletion } from "../../bundled/channels/ChannelCompletion";
import { channelQuery } from "../../bundled/channels/channel-query";
import type { ComposerCompletion } from "../conversation/contracts";
import type { Contribution } from "../../plugins/contributions";
import type { SoloRegionSource } from "../channel-navigation/solo-navigation-contract";
import { MENTION_END_KEYS } from "../messages/mention-draft";
import { unsavedEditsHeld } from "../messages/unsaved-edits";

vi.mock(
  "../messages/solo-model-picks-storage",
  () => import("../messages/solo-model-picks-storage-testing"),
);

/** The plugin region a region draft's Send asks for; set per test. */
const regionNavigation = vi.hoisted(() => {
  let owner: unknown;
  let snapshot = { regions: [], excluded: new Set<string>() };
  const listeners = new Set<() => void>();
  return {
    set(next: unknown) {
      owner = next;
      snapshot = { ...snapshot };
      for (const listener of listeners) listener();
    },
    service: {
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      snapshot: () => snapshot,
      draftRegion: (label: string) =>
        label === "buzz.region:example:tasks" ? owner : undefined,
    },
  };
});
vi.mock("../channel-navigation/solo-navigation", async (original) => ({
  ...(await original<typeof import("../channel-navigation/solo-navigation")>()),
  soloNavigationFor: () => regionNavigation.service,
}));

composerDOMFixture();
vi.mock("../relay/solo-admins", async (original) => ({
  ...(await original<typeof import("../relay/solo-admins")>()),
  ownedSoloAgents: vi.fn(),
}));
afterEach(cleanup);
afterEach(() => regionNavigation.set(undefined));
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "locks");
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});
beforeEach(() => {
  vi.mocked(ownedSoloAgents).mockImplementation(
    async (_profiles, _viewer, keys) => new Set(keys),
  );
  localStorage.clear();
  forgetSoloModelPicks();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: async (_name: string, run: () => unknown) => run() },
  });
  // jsdom lacks what the completion popup uses to position and reveal rows.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
const existing = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Engineering",
  channelType: "stream" as const,
  members: ["a".repeat(64)],
};
function taggedDraft(
  text: string,
  key = "a".repeat(64),
  name = "Member agent",
) {
  const mention = `@${name}`;
  return {
    text: `${mention} ${text}`,
    recipients: [{ pubkey: key, name, start: 0, end: mention.length }],
  };
}
const noOperations: readonly never[] = [];
/** Stands in for the mentions picker's pill: same name, same audience contract. */
function Audience({ audience }: ComposerToolProps) {
  return audience ? (
    <>
      <output
        aria-label={`Sending to ${audience.recipients
          .map((person) => person.name)
          .join(", ")}. Change agents`}
      />
      {[
        { pubkey: "a".repeat(64), name: "Member agent" },
        { pubkey: "b".repeat(64), name: "Outside agent" },
      ].map((agent) => (
        <button
          key={agent.pubkey}
          type="button"
          onClick={() => audience.only([agent])}
        >
          Send to {agent.name}
        </button>
      ))}
    </>
  ) : null;
}
const pillTools = [
  {
    id: "audience",
    key: "test/audience",
    pluginId: "test",
    revision: "1",
    title: "Audience",
    component: Audience,
  },
];
const noInline: readonly never[] = [];
const withPill = {
  inline: { snapshot: () => noInline, subscribe: () => () => {} },
  tools: { snapshot: () => pillTools, subscribe: () => () => {} },
} as unknown as ConversationExtensions;
const sendingTo = (names: string) =>
  screen.getByRole("status", { name: `Sending to ${names}. Change agents` });
function setup(available = true) {
  const rows = [
    { pubkey: "a".repeat(64), name: "Member agent" },
    { pubkey: "b".repeat(64), name: "Outside agent" },
  ];
  const agents = {
    status: "ready",
    complete: true,
    identities: rows,
    selectable: rows,
    archives: { status: "unavailable" as const, archived: [] },
  };
  const emoji = { status: "ready", entries: [] };
  const channelWrites = {
    available,
    addAgents: vi.fn(async () => {}),
    create: vi.fn<RelaySession["channelWrites"]["create"]>(() =>
      "c".repeat(64),
    ),
    delivered: vi.fn<RelaySession["channelWrites"]["delivered"]>(
      async () => {},
    ),
    refresh: vi.fn(async () => {}),
    failed: (_id: string) => false,
    discardFailed: vi.fn(async (_id: string) => {}),
    ready: Promise.resolve() as Promise<void>,
    start: vi.fn(
      (
        id: string,
        title: string,
        members: readonly string[],
        ttlSeconds?: number,
        named = false,
        setup?: { canvas: string; apply(): Promise<void> },
      ) => {
        const create = channelWrites.create(
          id,
          title,
          ttlSeconds,
          named,
          members,
        );
        void channelWrites.ready.then(() => setup?.apply()).catch(() => {});
        return { create, ready: channelWrites.ready };
      },
    ),
  };
  const messages = {
    send: vi.fn<RelaySession["messages"]["send"]>(() => "d".repeat(64)),
  };
  const viewer = "f".repeat(64);
  let channelSnapshot = {
    channels: [
      {
        id: "",
        channelType: "solo" as const,
        creator: viewer,
        members: existing.members,
      },
    ],
  };
  const profileSnapshot = new Map();
  const session = {
    viewer,
    channelWrites,
    messages,
    channels: {
      list: () => {
        // The chat a start last refreshed, or the one it just created.
        const id =
          (
            channelWrites.refresh.mock.calls.at(-1) as string[] | undefined
          )?.[0] ??
          channelWrites.create.mock.calls.at(-1)?.[0] ??
          "";
        if (channelSnapshot.channels[0]?.id !== id)
          channelSnapshot = {
            channels: [
              {
                id,
                channelType: "solo",
                creator: viewer,
                members: existing.members,
              },
            ],
          };
        return channelSnapshot;
      },
      subscribeList: () => () => {},
    },
    profiles: {
      ensure: vi.fn(async () => {}),
      snapshot: () => profileSnapshot,
      subscribe: () => () => {},
    },
    agentChoices: {
      retain: () => () => {},
      snapshot: () => agents,
      subscribe: () => () => {},
      refresh: async () => {},
    },
    emoji: {
      snapshot: () => emoji,
      subscribe: () => () => {},
      ensure: async () => {},
    },
    outbox: {
      supports: () => true,
      snapshot: () => noOperations,
      subscribe: () => () => {},
      dismiss: vi.fn(async () => {}),
    },
    media: (url: string) => url,
  } as unknown as RelaySession;
  return { session, channelWrites, messages };
}
it("uses restored explicit mentions, not a separate picker", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  writeView("test", "solo:new-draft", {
    text: "@Outside agent Help",
    recipients: [
      { pubkey: "b".repeat(64), name: "Outside agent", start: 0, end: 14 },
    ],
  });
  render(
    <SoloDraft session={test.session} scope="test" onStarted={onStarted} />,
  );
  expect(screen.queryByRole("button", { name: "Choose an agent" })).toBeNull();
  await user.click(screen.getByRole("textbox"));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const id = test.channelWrites.create.mock.calls[0]?.[0];
  // The create names the agent; no separate add.
  expect(test.channelWrites.start).toHaveBeenCalledWith(
    id,
    expect.any(String),
    ["b".repeat(64)],
    undefined,
    false,
    undefined,
    { admins: ["b".repeat(64)] },
  );
  expect(test.channelWrites.addAgents).not.toHaveBeenCalled();
  expect(test.messages.send).toHaveBeenCalledWith(id, "@Outside agent Help", [
    "b".repeat(64),
  ]);
});

it.each([true, false])(
  "applies verified ownership equally to workspace defaults (owned=%s)",
  async (workspaceOwned) => {
    const test = await projectSetup(["b".repeat(64)]);
    const admins = workspaceOwned
      ? ["a".repeat(64), "b".repeat(64)]
      : ["a".repeat(64)];
    vi.mocked(ownedSoloAgents).mockResolvedValueOnce(new Set(admins));
    writeView(
      "test",
      "solo:project:work:new-draft",
      taggedDraft("Use the workspace"),
    );
    render(
      <SoloDraft
        session={test.session}
        scope="test"
        projectId="work"
        onStarted={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(test.messages.send).toHaveBeenCalledOnce());
    expect(test.channelWrites.start.mock.calls[0]?.[2]).toEqual([
      "a".repeat(64),
      "b".repeat(64),
    ]);
    expect(startOptions(test)).toMatchObject({ admins });
    expect(test.messages.send.mock.calls[0]?.[2]).toEqual(["a".repeat(64)]);
  },
);

it("sends to a shared opening agent without requesting Admin", async () => {
  const test = setup();
  vi.mocked(ownedSoloAgents).mockResolvedValueOnce(new Set());
  writeView(
    "test",
    "solo:new-draft",
    taggedDraft("Help with this", "b".repeat(64), "Outside agent"),
  );
  render(<SoloDraft session={test.session} scope="test" onStarted={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(test.messages.send).toHaveBeenCalledOnce());
  expect(startOptions(test)).toMatchObject({ admins: [] });
  expect(test.messages.send.mock.calls[0]?.[2]).toEqual(["b".repeat(64)]);
});
type User = ReturnType<typeof userEvent.setup>;
it.each([
  {
    begun: "text",
    begin: (user: User) => user.type(screen.getByRole("textbox"), "Next idea"),
    kept: () =>
      expect(screen.getByRole("textbox")).toHaveTextContent("Next idea"),
  },
  {
    begun: "a file",
    begin: (user: User) =>
      user.upload(
        screen.getByLabelText("Choose attachments"),
        new File(["notes"], "notes.txt", { type: "text/plain" }),
      ),
    // The chip is still animating in; whether it is kept is what matters.
    kept: () =>
      expect(
        screen.getByRole("button", { name: "Remove notes.txt" }),
      ).toBeInTheDocument(),
  },
  {
    begun: "settings",
    begin: async (user: User) => {
      await user.click(screen.getByRole("button", { name: "Chat settings" }));
      await user.click(
        await screen.findByRole("radio", { name: /^Temporary/ }),
      );
      await user.click(screen.getByRole("button", { name: "Save changes" }));
    },
    kept: () =>
      expect(readView("test", "solo:settings", null)).toMatchObject({
        ttlSeconds: 604800,
      }),
  },
  {
    begun: "a workspace",
    begin: async (user: User) => {
      await user.click(screen.getByRole("button", { name: "Add workspace" }));
      await user.click(
        await screen.findByRole("menuitemradio", { name: "Other" }),
      );
    },
    kept: () =>
      expect(
        screen.getByRole("button", { name: "Workspace: Other" }),
      ).toBeVisible(),
  },
])(
  "a refused start reports why and never overwrites $begun begun in New chat since",
  async ({ begin, kept }) => {
    const test = await projectSetup(),
      onStarted = vi.fn(),
      onFailed = vi.fn(),
      user = userEvent.setup();
    Object.assign(test.session, {
      attachments: { uploadForNewChat: vi.fn(async () => notes) },
    });
    const refuse = refusedStart(test);
    const view = () => (
      <SoloDraft
        session={test.session}
        scope="test"
        onStarted={onStarted}
        onFailed={onFailed}
      />
    );
    const first = render(view());
    await user.type(screen.getByRole("textbox"), "Lost start");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
    const id = test.channelWrites.create.mock.calls[0]?.[0];
    first.unmount();
    // A new chat is being written when the relay refuses the first.
    render(view());
    await begin(user);
    await refuse();
    await waitFor(() =>
      expect(onFailed).toHaveBeenCalledWith(
        id,
        expect.stringMatching(
          /^Couldn't start ".+": Channel creation rejected\. New chat has a newer draft, so your message was not restored\.$/,
        ),
      ),
    );
    kept();
    expect(screen.getByRole("textbox")).not.toHaveTextContent("Lost start");
    expect(readView("test", `draft:${id}`, null)).toBeNull();
  },
);
it("a refused start gives its prompt, files and settings back to a blank New chat", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const uploadForNewChat = vi.fn(async () => notes);
  Object.assign(test.session, { attachments: { uploadForNewChat } });
  const refuse = refusedStart(test);
  writeView("test", "solo:new-draft", taggedDraft("Audit the onboarding flow"));
  writeView("test", "solo:settings", { name: "Onboarding audit" });
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const first = render(view());
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  await waitFor(() => expect(uploadForNewChat).toHaveBeenCalledOnce());
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const id = test.channelWrites.create.mock.calls[0]?.[0];
  first.unmount();
  // New chat is open and still blank when the relay refuses the first.
  render(view());
  expect(screen.getByRole("textbox")).not.toHaveTextContent("Audit");
  await refuse();
  await waitFor(() =>
    expect(onFailed).toHaveBeenCalledWith(
      id,
      `Couldn't start "Onboarding audit": Channel creation rejected. Your message is back in New chat.`,
    ),
  );
  expect(screen.getByRole("textbox")).toHaveTextContent(
    "Audit the onboarding flow",
  );
  expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeTruthy();
  expect(readView("test", `draft:${id}`, null)).toBeNull();
  // Sending again starts a new chat with the same name and the upload made.
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(2));
  const retry = test.channelWrites.create.mock.calls[1]?.[0];
  expect(retry).not.toBe(id);
  expect(test.channelWrites.start).toHaveBeenLastCalledWith(
    retry,
    "Onboarding audit",
    ["a".repeat(64)],
    undefined,
    true,
    undefined,
    { admins: ["a".repeat(64)] },
  );
  expect(test.messages.send).toHaveBeenLastCalledWith(
    retry,
    taggedDraft("Audit the onboarding flow").text,
    ["a".repeat(64)],
    [notes],
  );
  expect(uploadForNewChat).toHaveBeenCalledOnce();
});
it("a start refused before New chat reopens saves its files with the draft", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const uploadForNewChat = vi.fn(async () => notes);
  Object.assign(test.session, { attachments: { uploadForNewChat } });
  const refuse = refusedStart(test);
  writeView("test", "solo:new-draft", taggedDraft("Audit the onboarding flow"));
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const first = render(view());
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  await waitFor(() => expect(uploadForNewChat).toHaveBeenCalledOnce());
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  first.unmount();
  // The relay refuses while no New chat composer is open.
  await refuse();
  await waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
  // The upload's reference is saved, so an app restart keeps it.
  expect(readView("test", "solo:new-draft:files", null)).toEqual([notes]);
  render(view());
  expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeTruthy();
});
/** The next start the relay refuses once `refuse` is called. */
function refusedStart(test: ReturnType<typeof setup>) {
  let refuse = () => {};
  const ready = new Promise<void>((_resolve, reject) => {
    refuse = () => reject(new ChatNotStarted("Channel creation rejected"));
  });
  ready.catch(() => {});
  test.channelWrites.ready = ready;
  return async () => {
    await act(async () => {
      refuse();
      await ready.catch(() => {});
    });
  };
}
/** Writes to these view keys fail, as when storage is full. */
function failingViewWrites(
  keys: readonly string[],
  fails: (value: string) => boolean = () => true,
) {
  const names = new Set(
    keys.map((key) => `buzz-view.v1:${JSON.stringify(["test", key])}`),
  );
  const setItem = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    name,
    value,
  ) {
    if (names.has(name) && fails(value)) throw new Error("Storage full");
    setItem.call(this, name, value);
  });
}
/** Starts a chat from `view`, then has the relay refuse it while its prompt
 * can't be saved back to New chat. */
async function refuseUnsavablePrompt(
  test: ReturnType<typeof setup>,
  view: () => ReactElement,
  onStarted: Mock,
  onFailed: Mock,
) {
  const refuse = refusedStart(test);
  const first = render(view());
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  first.unmount();
  render(view());
  const storage = failingViewWrites(["solo:new-draft"]);
  try {
    await refuse();
    await waitFor(() => expect(onFailed).toHaveBeenCalled());
  } finally {
    storage.mockRestore();
  }
}
it.each([true, false])(
  "a prompt given back to an open New chat keeps the caret only where it was (in the editor=%s)",
  async (inEditor) => {
    const test = setup(),
      onStarted = vi.fn(),
      onFailed = vi.fn(),
      user = userEvent.setup();
    const refuse = refusedStart(test);
    writeView("test", "solo:new-draft", taggedDraft("Audit the flow"));
    const view = (focusRequest = 0) => (
      <SoloDraft
        focusRequest={focusRequest}
        session={test.session}
        scope="test"
        onStarted={onStarted}
        onFailed={onFailed}
      />
    );
    const first = render(view());
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
    first.unmount();
    render(view(1));
    expect(screen.getByRole("textbox")).toHaveFocus();
    // Stands in for Settings or another surface that owns focus.
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    try {
      if (!inEditor) elsewhere.focus();
      await refuse();
      await waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
      const input = screen.getByRole("textbox") as HTMLTextAreaElement;
      expect(input).toHaveTextContent("Audit the flow");
      if (inEditor) {
        expect(input).toHaveFocus();
        expect(input.selectionStart).toBe(input.value.length);
      } else expect(elsewhere).toHaveFocus();
    } finally {
      elsewhere.remove();
    }
  },
);
it("a prompt that can't be saved back leaves an open New chat as it is", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn();
  writeView("test", "solo:new-draft", taggedDraft("Audit the flow"));
  writeView("test", "solo:settings", { name: "Audit the flow" });
  const picks = { ["a".repeat(64)]: { model: "deep", type: "test/agent" } };
  writeView("test", "solo:model-picks:solo:new-draft", picks);
  const agents = soloModelAgents();
  const view = () => (
    <AgentsContext.Provider value={agents}>
      <SoloDraft
        session={test.session}
        scope="test"
        onStarted={onStarted}
        onFailed={onFailed}
      />
    </AgentsContext.Provider>
  );
  await refuseUnsavablePrompt(test, view, onStarted, onFailed);
  expect(onFailed).toHaveBeenCalledWith(
    expect.any(String),
    expect.stringContaining("Retry to restore your message"),
    expect.any(Function),
    expect.any(Function),
  );
  // The offered retry holds the only copy, so an automatic restart waits.
  expect(unsavedEditsHeld()).toBe(true);
  expect(onFailed.mock.calls[0]?.[1]).toContain(
    "Your message could not be saved on this device.",
  );
  expect(onFailed.mock.calls[0]?.[1]).not.toContain("Window ownership");
  // Nothing else is given back either: the settings would be those of a
  // prompt New chat does not hold.
  expect(screen.getByRole("textbox")).not.toHaveTextContent("Audit");
  expect(readView("test", "solo:settings", null)).toBeNull();
  expect(
    readView("test", "solo:model-picks:solo:new-draft", null) ?? {},
  ).toEqual({});
  await act(async () => onFailed.mock.calls[0]?.[2]());
  expect(screen.getByRole("textbox")).toHaveTextContent("Audit the flow");
  expect(readView("test", "solo:settings", null)).toMatchObject({
    name: "Audit the flow",
  });
  expect(readView("test", "solo:model-picks:solo:new-draft", null)).toEqual(
    picks,
  );
  expect(onFailed.mock.calls[1]?.[1]).toContain(
    "Your message is back in New chat",
  );
  expect(onFailed.mock.calls[1]?.[2]).toBeUndefined();
  expect(unsavedEditsHeld()).toBe(false);
  expect(test.messages.send).toHaveBeenCalledOnce();
});
it("a retry given up after a failed restore releases the automatic restart", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn();
  writeView("test", "solo:new-draft", taggedDraft("Audit the flow"));
  await refuseUnsavablePrompt(
    test,
    () => (
      <SoloDraft
        session={test.session}
        scope="test"
        onStarted={onStarted}
        onFailed={onFailed}
      />
    ),
    onStarted,
    onFailed,
  );
  expect(unsavedEditsHeld()).toBe(true);
  act(() => onFailed.mock.calls[0]?.[3]());
  expect(unsavedEditsHeld()).toBe(false);
});
it.each(["start", "restore"])(
  "a refused prompt holds the automatic restart while its %s waits for the model lock",
  async (waiting) => {
    const test = setup(),
      onStarted = vi.fn(),
      onFailed = vi.fn(),
      user = userEvent.setup();
    const refuse = refusedStart(test);
    writeView("test", "solo:new-draft", taggedDraft("Audit the flow"));
    render(
      <SoloDraft
        session={test.session}
        scope="test"
        onStarted={onStarted}
        onFailed={onFailed}
      />,
    );
    let unlock!: () => void;
    const locked = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    let entered!: () => void;
    const requested = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const lock = () =>
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: {
          request: async (_name: string, run: () => unknown) => {
            entered();
            await locked;
            return run();
          },
        },
      });
    if (waiting === "start") lock();
    await user.click(screen.getByRole("button", { name: "Send message" }));
    if (waiting === "start") await requested;
    else {
      await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
      lock();
    }
    await refuse();
    // The withdrawn send and the cleared draft leave only this start's copy.
    expect(onFailed).not.toHaveBeenCalled();
    expect(unsavedEditsHeld()).toBe(true);
    await act(async () => unlock());
    await waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
    expect(onFailed.mock.calls[0]?.[1]).toContain(
      "Your message is back in New chat",
    );
    expect(unsavedEditsHeld()).toBe(false);
  },
);
it("a newer draft the composer couldn't save still keeps a refused prompt out of New chat", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const refuse = refusedStart(test);
  const refused = taggedDraft("Audit");
  writeView("test", "solo:new-draft", refused);
  const modelAgents = soloModelAgents();
  const view = () => (
    <AgentsContext.Provider value={modelAgents}>
      <SoloDraft
        session={test.session}
        scope="test"
        onStarted={onStarted}
        onFailed={onFailed}
      />
    </AgentsContext.Provider>
  );
  const first = render(view());
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  first.unmount();
  render(view());
  // Storage near its quota: the longer new prompt no longer fits, while the
  // shorter refused one still would.
  const storage = failingViewWrites(
    ["solo:new-draft"],
    (value) => value.length > JSON.stringify(refused).length,
  );
  try {
    const input = screen.getByRole("textbox") as HTMLTextAreaElement;
    input.value = "A much longer idea than storage has room for now. ".repeat(
      4,
    );
    fireEvent.input(input);
    expect(readView("test", "solo:new-draft", null)).toBe("");
    // Saving a model choice must not clear the unsaved text guard either.
    await user.click(
      screen.getByRole("button", { name: "Model and effort for this chat" }),
    );
    await user.click(
      screen.getByRole("button", {
        name: "Model for Member agent in this chat",
      }),
    );
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Deep" }),
    );
    // Remove the durable choice so only the unsaved text protects recovery.
    act(() => {
      writeView("test", "solo:model-picks:solo:new-draft", null);
    });
    await refuse();
    await waitFor(() =>
      expect(onFailed).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringMatching(
          /\. New chat has a newer draft, so your message was not restored\.$/,
        ),
      ),
    );
    expect(screen.getByRole("textbox")).toBe(input);
    expect(input.value).toContain("A much longer idea");
    expect(readView("test", "solo:new-draft", null)).toBe("");
  } finally {
    storage.mockRestore();
  }
});
it("a prompt given back whose settings can't be saved says so instead of retrying with defaults", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const refuse = refusedStart(test);
  writeView("test", "solo:new-draft", taggedDraft("Audit the flow"));
  writeView("test", "solo:settings", { name: "Audit", ttlSeconds: 604800 });
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const first = render(view());
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  first.unmount();
  render(view());
  const storage = failingViewWrites(["solo:settings", "solo:new-project"]);
  try {
    await refuse();
    await waitFor(() =>
      expect(onFailed).toHaveBeenCalledWith(
        expect.any(String),
        `Couldn't start "Audit": Channel creation rejected. Your message is back in New chat, but its settings and workspace could not be saved on this device.`,
      ),
    );
    expect(screen.getByRole("textbox")).toHaveTextContent("Audit the flow");
    expect(readView("test", "solo:settings", null)).toBeNull();
  } finally {
    storage.mockRestore();
  }
});
it("a refused start leaves New chat alone while its settings are being edited", async () => {
  const test = await projectSetup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const refuse = refusedStart(test);
  writeView("test", "solo:new-draft", taggedDraft("Audit the flow"));
  writeView("test", "solo:settings", { name: "Audit", ttlSeconds: 604800 });
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const first = render(view());
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  first.unmount();
  render(view());
  await user.click(screen.getByRole("button", { name: "Chat settings" }));
  const name = await screen.findByRole("textbox", { name: /^Chat name/ });
  expect(name).toHaveValue("");
  await refuse();
  await waitFor(() =>
    expect(onFailed).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringMatching(
        /\. New chat has a newer draft, so your message was not restored\.$/,
      ),
    ),
  );
  // The dialog saves what it shows, not settings it never showed.
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() =>
    expect(readView("test", "solo:settings", null)).toEqual({
      canvas: "",
      name: "",
    }),
  );
  expect(screen.getByRole("textbox")).not.toHaveTextContent("Audit the flow");
});
it("a second refused start finds the first's prompt in New chat and says so", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const refuseFirst = refusedStart(test);
  const first = render(view());
  await user.type(screen.getByRole("textbox"), "First idea");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  first.unmount();
  const refuseSecond = refusedStart(test);
  const second = render(view());
  await user.type(screen.getByRole("textbox"), "Second idea");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(2));
  second.unmount();
  const [a, b] = test.channelWrites.create.mock.calls.map((call) => call[0]);
  await refuseFirst();
  await waitFor(() =>
    expect(onFailed).toHaveBeenCalledWith(
      a,
      expect.stringMatching(/\. Your message is back in New chat\.$/),
    ),
  );
  await refuseSecond();
  await waitFor(() =>
    expect(onFailed).toHaveBeenCalledWith(
      b,
      expect.stringMatching(
        /\. New chat holds an earlier message that couldn't be sent, so this one was not restored\.$/,
      ),
    ),
  );
  render(view());
  expect(screen.getByRole("textbox")).toHaveTextContent("First idea");
  expect(screen.getByRole("textbox")).not.toHaveTextContent("Second idea");
});
it("keeps the chosen agent through draft remount, first send, refused-start recovery and retry", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const refuse = refusedStart(test);
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      extensions={withPill}
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const first = render(view());
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  await user.click(
    screen.getByRole("button", { name: "Send to Outside agent" }),
  );
  expect(sendingTo("Outside agent")).toBeInTheDocument();
  await user.type(screen.getByRole("textbox"), "Hello");
  first.unmount();
  const resumed = render(view());
  expect(screen.getByRole("textbox")).toHaveTextContent("Hello");
  await waitFor(() => expect(sendingTo("Outside agent")).toBeInTheDocument());
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const id = test.channelWrites.create.mock.calls[0]?.[0];
  expect(test.messages.send).toHaveBeenCalledExactlyOnceWith(id, "Hello", [
    "b".repeat(64),
  ]);
  expect(readView("test", "solo:new-draft:agents", null)).toBeNull();
  resumed.unmount();
  // A start the relay hasn't taken yet isn't the agent last started with.
  render(view());
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  await refuse();
  await waitFor(() =>
    expect(onFailed).toHaveBeenCalledWith(
      id,
      expect.stringMatching(/\. Your message is back in New chat\.$/),
    ),
  );
  expect(screen.getByRole("textbox")).toHaveTextContent("Hello");
  await waitFor(() => expect(sendingTo("Outside agent")).toBeInTheDocument());
  expect(screen.getByRole("textbox")).not.toHaveTextContent("@");
  // The relay accepts the retry.
  test.channelWrites.ready = Promise.resolve();
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(2));
  const retry = test.channelWrites.create.mock.calls[1]?.[0];
  expect(test.channelWrites.start).toHaveBeenLastCalledWith(
    retry,
    expect.any(String),
    ["b".repeat(64)],
    undefined,
    false,
    undefined,
    { admins: ["b".repeat(64)] },
  );
  expect(test.messages.send).toHaveBeenLastCalledWith(retry, "Hello", [
    "b".repeat(64),
  ]);
  // The pick was for that prompt: the next New chat starts from the default.
  expect(readView("test", "solo:new-draft:agents", null)).toBeNull();
});
it.each([
  ["without a Bestie, the agent it started with", null, "Outside agent"],
  ["a Bestie stays the default over", "a".repeat(64), "Member agent"],
])("the next New chat tags %s a sent chat", async (_title, bestie, next) => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  const session = {
    ...test.session,
    mainAgent: { read: async () => bestie, write: vi.fn() },
  } as unknown as RelaySession;
  const view = () => (
    <SoloDraft
      session={session}
      scope="test"
      extensions={withPill}
      onStarted={onStarted}
      onFailed={vi.fn()}
    />
  );
  const first = render(view());
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  await user.click(
    screen.getByRole("button", { name: "Send to Outside agent" }),
  );
  await user.type(screen.getByRole("textbox"), "Hello");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  first.unmount();
  render(view());
  await waitFor(() => expect(sendingTo(next)).toBeInTheDocument());
  expect(session.mainAgent?.write).not.toHaveBeenCalled();
});
/** Another window or build writes a key this window shares: the Bestie cache
 * by default. */
function otherWindowWrites(
  scope: string,
  value: unknown,
  name = "solo:default-agent",
) {
  const key = `buzz-view.v1:${JSON.stringify([scope, name])}`;
  const oldValue = localStorage.getItem(key);
  const newValue = JSON.stringify(value);
  localStorage.setItem(key, newValue);
  window.dispatchEvent(
    new StorageEvent("storage", {
      key,
      oldValue,
      newValue,
      storageArea: localStorage,
    }),
  );
}
it("a chat started while another window saves a Bestie never replaces that Bestie", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  let record: string | null = null;
  const account = () => ({ read: async () => record, write: vi.fn() });
  const session = (mainAgent: ReturnType<typeof account>) =>
    ({ ...test.session, mainAgent }) as unknown as RelaySession;
  const first = session(account());
  const view = (current: RelaySession, agent?: string) => (
    <SoloDraft
      session={current}
      scope="test"
      agent={agent}
      extensions={withPill}
      onStarted={onStarted}
      onFailed={vi.fn()}
    />
  );
  // Search opens a chat with Outside agent; meanwhile another window saves
  // Member agent as Bestie, caching it on this device too.
  const opened = render(view(first, "b".repeat(64)));
  await waitFor(() => expect(sendingTo("Outside agent")).toBeInTheDocument());
  await act(async () => {
    record = "a".repeat(64);
    otherWindowWrites("test", "a".repeat(64));
  });
  await user.type(screen.getByRole("textbox"), "Hello");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  opened.unmount();
  // The next session reads the account, and its Bestie still wins.
  render(view(session(account())));
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  expect(readView("test", "solo:default-agent", null)).toBe("a".repeat(64));
});
it("a refused start whose text names only a reference gives the pill's chosen agent back", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  Object.assign(test.session.agentChoices.snapshot(), { complete: true });
  const refuse = refusedStart(test);
  const person = "e".repeat(64);
  writeView("test", "solo:new-draft", {
    text: "ask @Pat",
    recipients: [{ pubkey: person, name: "Pat", start: 4, end: 8 }],
  });
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      extensions={withPill}
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const first = render(view());
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  await user.click(
    screen.getByRole("button", { name: "Send to Outside agent" }),
  );
  expect(sendingTo("Outside agent")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const id = test.channelWrites.create.mock.calls[0]?.[0];
  expect(test.messages.send).toHaveBeenLastCalledWith(
    id,
    "ask @Pat",
    ["b".repeat(64)],
    [],
    undefined,
    [person],
    {},
  );
  first.unmount();
  render(view());
  await refuse();
  await waitFor(() =>
    expect(onFailed).toHaveBeenCalledWith(
      id,
      expect.stringMatching(/\. Your message is back in New chat\.$/),
    ),
  );
  // The reference addresses nobody, so the pill's pick comes back with it.
  expect(screen.getByRole("textbox")).toHaveTextContent("ask @Pat");
  await waitFor(() => expect(sendingTo("Outside agent")).toBeInTheDocument());
  test.channelWrites.ready = Promise.resolve();
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(2));
  const retry = test.channelWrites.create.mock.calls[1]?.[0];
  expect(test.messages.send).toHaveBeenLastCalledWith(
    retry,
    "ask @Pat",
    ["b".repeat(64)],
    [],
    undefined,
    [person],
    {},
  );
});
for (const [title, pick] of [
  ["an emptied pill", "remove"],
  ["a pick the text also tags", "pick"],
] as const)
  it(`a refused start gives back ${title}, so the retry reaches only the tagged agent`, async () => {
    const test = setup(),
      onStarted = vi.fn(),
      onFailed = vi.fn(),
      user = userEvent.setup();
    const refuse = refusedStart(test);
    const outside = "b".repeat(64);
    writeView("test", "solo:new-draft", {
      text: "Ask @Outside agent",
      recipients: [
        { pubkey: outside, name: "Outside agent", start: 4, end: 18 },
      ],
    });
    const view = () => (
      <SoloDraft
        session={test.session}
        scope="test"
        extensions={withPill}
        onStarted={onStarted}
        onFailed={onFailed}
      />
    );
    const first = render(view());
    await waitFor(() =>
      expect(sendingTo("Member agent, Outside agent")).toBeInTheDocument(),
    );
    if (pick === "remove")
      await user.click(
        screen.getByRole("button", {
          name: `Remove agent Member agent ${"a".repeat(64)}`,
        }),
      );
    else
      await user.click(
        screen.getByRole("button", { name: "Send to Outside agent" }),
      );
    expect(sendingTo("Outside agent")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
    const id = test.channelWrites.create.mock.calls[0]?.[0];
    expect(test.messages.send).toHaveBeenLastCalledWith(
      id,
      "Ask @Outside agent",
      [outside],
    );
    first.unmount();
    render(view());
    await refuse();
    await waitFor(() =>
      expect(onFailed).toHaveBeenCalledWith(
        id,
        expect.stringMatching(/\. Your message is back in New chat\.$/),
      ),
    );
    expect(screen.getByRole("textbox")).toHaveTextContent("Ask @Outside agent");
    await waitFor(() => expect(sendingTo("Outside agent")).toBeInTheDocument());
    test.channelWrites.ready = Promise.resolve();
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(2));
    const retry = test.channelWrites.create.mock.calls[1]?.[0];
    expect(test.messages.send).toHaveBeenLastCalledWith(
      retry,
      "Ask @Outside agent",
      [outside],
    );
  });
it("a refused start keeps an agent picked in New chat while it was starting", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const refuse = refusedStart(test);
  const outside = "b".repeat(64);
  writeView("test", "solo:new-draft", {
    text: "Ask @Outside agent",
    recipients: [{ pubkey: outside, name: "Outside agent", start: 4, end: 18 }],
  });
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      extensions={withPill}
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const first = render(view());
  await waitFor(() =>
    expect(sendingTo("Member agent, Outside agent")).toBeInTheDocument(),
  );
  await user.click(
    screen.getByRole("button", {
      name: `Remove agent Member agent ${"a".repeat(64)}`,
    }),
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  first.unmount();
  // While the start is pending, the cleared New chat gets a new pick.
  render(view());
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  await user.click(
    screen.getByRole("button", { name: "Send to Outside agent" }),
  );
  expect(sendingTo("Outside agent")).toBeInTheDocument();
  await refuse();
  await waitFor(() =>
    expect(onFailed).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringMatching(/\. Your message is back in New chat\.$/),
    ),
  );
  expect(screen.getByRole("textbox")).toHaveTextContent("Ask @Outside agent");
  // The newer pick stays; the refused start's emptied pill doesn't replace it.
  expect(readView("test", "solo:new-draft:agents", null)).toEqual([
    { pubkey: outside, name: "Outside agent" },
  ]);
  // The refused start never counts as the agent last started with.
  expect(readView("test", "solo:last-agent", null)).toMatchObject({
    agent: "a".repeat(64),
  });
});
it("a start interrupted before the relay takes it never counts as the agent last started with", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  const interrupted = Promise.reject(
    new Error("The community connection changed."),
  );
  interrupted.catch(() => {});
  test.channelWrites.ready = interrupted;
  const outside = "b".repeat(64);
  writeView("test", "solo:new-draft", {
    text: "Ask @Outside agent",
    recipients: [{ pubkey: outside, name: "Outside agent", start: 4, end: 18 }],
  });
  render(
    <SoloDraft
      session={test.session}
      scope="test"
      extensions={withPill}
      onStarted={onStarted}
    />,
  );
  await waitFor(() =>
    expect(sendingTo("Member agent, Outside agent")).toBeInTheDocument(),
  );
  await user.click(
    screen.getByRole("button", {
      name: `Remove agent Member agent ${"a".repeat(64)}`,
    }),
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  await act(async () => {
    await interrupted.catch(() => {});
  });
  expect(readView("test", "solo:last-agent", null)).toMatchObject({
    agent: "a".repeat(64),
  });
});
it("a pick after a refused start's agent comes back replaces it across remounts", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const refuse = refusedStart(test);
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      extensions={withPill}
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const sent = render(view());
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  await user.click(
    screen.getByRole("button", { name: "Send to Outside agent" }),
  );
  await user.type(screen.getByRole("textbox"), "Hello");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  sent.unmount();
  await refuse();
  await waitFor(() =>
    expect(onFailed).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringMatching(/\. Your message is back in New chat\.$/),
    ),
  );
  const restored = render(view());
  await waitFor(() => expect(sendingTo("Outside agent")).toBeInTheDocument());
  await user.click(
    screen.getByRole("button", { name: "Send to Member agent" }),
  );
  expect(sendingTo("Member agent")).toBeInTheDocument();
  restored.unmount();
  // Shown again, New chat keeps the viewer's replacement of the refused pick.
  render(view());
  expect(screen.getByRole("textbox")).toHaveTextContent("Hello");
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
});
it("a refused linked start gives its source and workspace back to the New chat opened after it", async () => {
  const test = await projectSetup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const refuse = refusedStart(test);
  const linkedId = "22222222-2222-4222-8222-222222222222";
  const source: LinkedChat = {
    channelId: "design",
    link: "buzz://channel/design",
  };
  writeView("test", linkedDraftKey(linkedId), source);
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      linkedId={linkedId}
      source={source}
      focusRequest={1}
      extensions={withPill}
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const first = render(view());
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  expect(screen.getByRole("textbox")).toHaveValue(`${source.link} `);
  await user.keyboard("Investigate");
  await user.click(screen.getByRole("button", { name: "Add workspace" }));
  await user.click(await screen.findByRole("menuitemradio", { name: "Other" }));
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  first.unmount();
  // The start used up the source, so nothing could open this draft again.
  expect(readView("test", linkedDraftKey(linkedId), null)).toBeNull();
  await refuse();
  await waitFor(() =>
    expect(onFailed).toHaveBeenCalledWith(
      test.channelWrites.create.mock.calls[0]?.[0],
      expect.stringMatching(/\. Your message is back in New chat\.$/),
    ),
  );
  expect(readView("test", linkedDraftKey(linkedId), null)).toEqual(source);
  expect(test.messages.send).toHaveBeenCalledExactlyOnceWith(
    test.channelWrites.create.mock.calls[0]?.[0],
    `${source.link} Investigate`,
    ["a".repeat(64)],
  );
  // New chat, opened as the refusal is reported, holds it all again.
  render(view());
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  const input = screen.getByRole("textbox") as HTMLTextAreaElement;
  expect(input.value).toBe(`${source.link} Investigate`);
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(input.value.length);
  expect(
    screen.getByRole("button", { name: "Workspace: Other" }),
  ).toBeVisible();
});

it("a start that is only unconfirmed keeps the chat and its message", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  test.channelWrites.ready = Promise.reject(
    new Error("Still waiting for confirmation"),
  );
  test.channelWrites.ready.catch(() => {});
  render(
    <SoloDraft
      session={test.session}
      scope="test"
      onStarted={onStarted}
      onFailed={onFailed}
    />,
  );
  await user.type(screen.getByRole("textbox"), "Maybe made");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  await act(() => test.channelWrites.ready.catch(() => {}));
  expect(onFailed).not.toHaveBeenCalled();
  expect(test.session.outbox?.dismiss).not.toHaveBeenCalled();
  expect(test.channelWrites.discardFailed).not.toHaveBeenCalled();
  expect(readView("test", "solo:new-draft", null)).toBe("");
});
it("cannot send on an unsupported community", async () => {
  const test = setup(false),
    user = userEvent.setup();
  render(
    <SoloDraft session={test.session} scope="test" onStarted={() => {}} />,
  );
  await user.type(screen.getByRole("textbox"), "Draft");
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  expect(test.channelWrites.create).not.toHaveBeenCalled();
});

it.each([true, false])(
  "a first message references a person outside the chat, as later ones do (complete inventory=%s)",
  async (complete) => {
    const test = setup(),
      onStarted = vi.fn(),
      user = userEvent.setup();
    Object.assign(test.session.agentChoices.snapshot(), { complete });
    const person = "e".repeat(64);
    writeView("test", "solo:new-draft", {
      text: "@Member agent ask @Pat",
      recipients: [
        { pubkey: "a".repeat(64), name: "Member agent", start: 0, end: 13 },
        { pubkey: person, name: "Pat", start: 18, end: 22 },
      ],
    });
    render(
      <SoloDraft session={test.session} scope="test" onStarted={onStarted} />,
    );
    await user.click(screen.getByRole("textbox"));
    // Only a complete agent read can call the person a reference.
    const notice = screen.queryByRole("status", {
      name: "People outside this chat",
    });
    if (complete)
      expect(notice).toHaveTextContent(
        "Pat isn't in this chat and won't be notified.",
      );
    else expect(notice).toBeNull();
    await user.keyboard("{Enter}");
    if (!complete) {
      // A partial agent read cannot tell that key from one of your agents.
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Could not load your agents. Retry.",
      );
      expect(test.channelWrites.start).not.toHaveBeenCalled();
      return;
    }
    await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
    const id = test.channelWrites.create.mock.calls[0]?.[0];
    // Only the agent joins and is notified; the person is named, not added.
    expect(test.channelWrites.start).toHaveBeenCalledWith(
      id,
      expect.any(String),
      ["a".repeat(64)],
      undefined,
      false,
      undefined,
      { admins: ["a".repeat(64)] },
    );
    expect(test.messages.send).toHaveBeenCalledWith(
      id,
      "@Member agent ask @Pat",
      ["a".repeat(64)],
      [],
      undefined,
      [person],
      {},
    );
  },
);

it("opens the chat and sends its message before the relay confirms the create", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  test.channelWrites.ready = new Promise(() => {});
  render(
    <SoloDraft session={test.session} scope="test" onStarted={onStarted} />,
  );
  await user.type(screen.getByRole("textbox"), "Right away");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  expect(test.channelWrites.start).toHaveBeenCalledOnce();
  expect(test.channelWrites.delivered).not.toHaveBeenCalled();
  expect(test.messages.send).toHaveBeenCalledWith(
    test.channelWrites.create.mock.calls[0]?.[0],
    "Right away",
    ["a".repeat(64)],
  );
});

it.each([false, true])(
  "applies section defaults once the chat starts; failed setup still keeps the chat (failure=%s)",
  async (failure) => {
    vi.stubGlobal("crypto", webcrypto);
    try {
      const test = setup();
      const sequence: string[] = [];
      const onStarted = vi.fn();
      const id = await projectTemplateId("work");
      const canvasSave = vi.fn(async (_channel: string, _content: string) => {
        sequence.push("canvas");
        if (failure) throw new Error("Canvas save failed");
        return { id: "f".repeat(64) };
      });
      Object.assign(test.session, {
        channelKit: {
          refresh: async () => {},
          snapshot: () => ({
            status: "ready",
            entries: [
              {
                eventId: "head",
                record: {
                  value: {
                    type: "template",
                    id,
                    canvas: "Use /repo",
                    agents: [],
                    teamIds: [],
                  },
                },
              },
            ],
          }),
        },
        sidebarPreferences: {
          writable: true,
          refresh: async () => {},
          snapshot: () => ({
            status: "ready",
            data: { sections: [{ id: "work", name: "Work" }], assignments: {} },
          }),
          assign: async () => {
            sequence.push("placement");
          },
        },
        canvas: { read: async () => undefined, save: canvasSave },
      });
      test.messages.send.mockImplementation(() => {
        sequence.push("send");
        return "d".repeat(64);
      });
      writeView(
        "test",
        "solo:project:work:new-draft",
        taggedDraft("Build this"),
      );
      render(
        <SoloDraft
          session={test.session}
          scope="test"
          projectId="work"
          onStarted={onStarted}
        />,
      );
      const user = userEvent.setup();
      await user.click(
        screen.getByRole("textbox", { name: "Message your agents" }),
      );
      await user.keyboard("{Enter}");
      await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
      expect(test.channelWrites.create).toHaveBeenCalledOnce();
      await waitFor(() =>
        // The chat joins its workspace at once and its message goes out;
        // the Canvas is saved behind them.
        expect(sequence).toEqual(["placement", "send", "canvas"]),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("starts a chat begun from Favorites in its own draft and files it in Favorites", async () => {
  const test = setup();
  const setStar = vi.fn(async () => []);
  Object.assign(test.session, {
    sidebarPreferences: {
      writable: true,
      refresh: async () => {},
      snapshot: () => ({
        status: "ready",
        data: { sections: [], assignments: {} },
      }),
      subscribe: () => () => {},
      setStar,
    },
  });
  writeView("test", "solo:new-draft", taggedDraft("Ordinary idea"));
  writeView("test", "solo:starred:new-draft", taggedDraft("Favorite idea"));
  const onStarted = vi.fn();
  const ordinary = render(
    <SoloDraft session={test.session} scope="test" onStarted={vi.fn()} />,
  );
  const favorites = render(
    <SoloDraft
      session={test.session}
      scope="test"
      starred
      onStarted={onStarted}
    />,
  );
  expect(within(ordinary.container).getByRole("textbox")).toHaveTextContent(
    "Ordinary idea",
  );
  const favoriteDraft = within(favorites.container);
  expect(favoriteDraft.getByRole("textbox")).toHaveTextContent("Favorite idea");
  await userEvent.click(
    favoriteDraft.getByRole("button", { name: "Send message" }),
  );
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  expect(setStar).toHaveBeenCalledWith(onStarted.mock.calls[0]?.[0], true);
  expect(readView("test", "solo:starred:new-draft", null)).toBe("");
  expect(readView("test", "solo:new-draft", null)).toMatchObject({
    text: expect.stringContaining("Ordinary idea"),
  });
});

it("edits draft settings before creation, restores them, and applies Canvas once the chat starts", async () => {
  const test = setup();
  const order: string[] = [];
  const saveCanvas = vi.fn(async () => {
    order.push("canvas");
  });
  Object.assign(test.session, {
    canvas: { read: async () => undefined, save: saveCanvas },
  });
  test.messages.send.mockImplementation(() => {
    order.push("send");
    return "d".repeat(64);
  });
  const onStarted = vi.fn();
  const user = userEvent.setup();
  const view = (focusRequest: number | AbortSignal = 0) => (
    <SoloDraft
      focusRequest={focusRequest}
      session={test.session}
      scope="test"
      onStarted={onStarted}
    />
  );
  let mounted = render(view());
  await user.click(screen.getByRole("button", { name: "Chat settings" }));
  const canvas = await screen.findByRole("textbox", { name: /^Instructions/ });
  expect(canvas).toHaveValue("");
  await user.clear(canvas);
  await user.type(canvas, "Keep the change small");
  // A stray outside click keeps the dialog and the typed instructions.
  const backdrop = document.querySelector(".buzz-dialog-backdrop") as Element;
  fireEvent.pointerDown(backdrop);
  fireEvent.mouseDown(backdrop);
  fireEvent.click(backdrop);
  await Promise.resolve();
  expect(screen.getByRole("textbox", { name: /^Instructions/ })).toHaveValue(
    "Keep the change small",
  );
  await user.click(screen.getByRole("radio", { name: /^Temporary/ }));
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Chat settings" })).toHaveFocus(),
  );
  expect(screen.queryByRole("menu")).toBeNull();
  expect(test.channelWrites.create).not.toHaveBeenCalled();
  expect(saveCanvas).not.toHaveBeenCalled();
  mounted.unmount();
  mounted = render(view(1));
  const composer = screen.getByRole("textbox", {
    name: "Message your agents",
  });
  expect(composer).toHaveFocus();
  const actions = screen.getByRole("button", { name: "Chat settings" });
  actions.focus();
  expect(actions).toHaveFocus();
  mounted.rerender(view(new AbortController().signal));
  expect(composer).toHaveFocus();
  await user.type(composer, "Build this");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(onStarted).toHaveBeenCalled());
  expect(test.channelWrites.create.mock.calls[0]?.[2]).toBe(604800);
  expect(test.channelWrites.create).toHaveBeenCalledOnce();
  await waitFor(() =>
    expect(saveCanvas).toHaveBeenCalledWith(
      expect.any(String),
      "Keep the change small",
      undefined,
    ),
  );
  expect(order).toEqual(["send", "canvas"]);
});

it("a new Solo chat starts with the default lifetime unless its settings chose another", async () => {
  const f = setup(),
    started = vi.fn(),
    user = userEvent.setup();
  writeDefaultLifetime("test", 86400);
  const mounted = render(
    <SoloDraft session={f.session} scope="test" onStarted={started} />,
  );
  await user.click(screen.getByRole("button", { name: "Chat settings" }));
  expect(
    await screen.findByRole("radio", { name: /^Temporary/ }),
  ).toBeChecked();
  expect(
    screen.getByText("after 1 day", { selector: "strong" }),
  ).toBeInTheDocument();
  // Saving other settings with the lifetime unchanged keeps following the
  // default, even after it changes.
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(readView("test", "solo:settings", null)).not.toHaveProperty(
    "ttlSeconds",
  );
  writeDefaultLifetime("test", 604800);
  await user.type(screen.getByRole("textbox"), "First");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  expect(f.channelWrites.create.mock.calls[0]?.[2]).toBe(604800);
  mounted.unmount();
  render(<SoloDraft session={f.session} scope="test" onStarted={started} />);
  await user.click(screen.getByRole("button", { name: "Chat settings" }));
  await user.click(await screen.findByRole("radio", { name: /^Ongoing/ }));
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  // A chosen Ongoing saves no lifetime, which older builds read as Ongoing.
  expect(readView("test", "solo:settings", null)).toEqual({
    canvas: "",
    name: "",
    lifetimeChosen: true,
  });
  await user.type(screen.getByRole("textbox"), "Second");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledTimes(2));
  expect(f.channelWrites.create.mock.calls[1]?.[2]).toBeUndefined();
});

it("a named agent route replaces an empty draft's saved pill and sends to that agent", async () => {
  const f = setup();
  const user = userEvent.setup();
  const started = vi.fn();
  const agent = "b".repeat(64);
  const first = render(
    <SoloDraft
      session={f.session}
      scope="me-route-agent"
      extensions={withPill}
      onStarted={started}
    />,
  );
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  await user.click(
    screen.getByRole("button", { name: "Send to Member agent" }),
  );
  first.unmount();
  render(
    <SoloDraft
      agent={agent}
      session={f.session}
      scope="me-route-agent"
      extensions={withPill}
      onStarted={started}
    />,
  );
  const input = screen.getByRole("textbox");
  await waitFor(() => expect(sendingTo("Outside agent")).toBeInTheDocument());
  // The agent is never inserted into the text.
  expect(input).not.toHaveTextContent("@");
  await user.type(input, "Hello");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  const [id] = started.mock.calls[0] ?? [];
  expect(f.messages.send).toHaveBeenCalledExactlyOnceWith(id, "Hello", [agent]);
});

it("a named agent replaces a saved new-chat draft that holds only another agent's tag", async () => {
  const f = setup();
  const scope = "me-route-agent-after-default";
  // A draft saved by an earlier default that tagged its agent in the text.
  writeView(scope, "solo:new-draft", taggedDraft(""));
  render(
    <SoloDraft
      agent={"b".repeat(64)}
      session={f.session}
      scope={scope}
      extensions={withPill}
      onStarted={vi.fn()}
    />,
  );
  const input = screen.getByRole("textbox");
  await waitFor(() => expect(sendingTo("Outside agent")).toBeInTheDocument());
  expect(input).not.toHaveTextContent("@Member agent");
});

it("a named agent keeps a saved new-chat draft that has the person's own text, whose mention is the recipient", async () => {
  const f = setup();
  const user = userEvent.setup();
  const started = vi.fn();
  const scope = "me-route-agent-after-text";
  writeView(scope, "solo:new-draft", taggedDraft("Keep this"));
  render(
    <SoloDraft
      agent={"b".repeat(64)}
      session={f.session}
      scope={scope}
      extensions={withPill}
      onStarted={started}
    />,
  );
  const input = screen.getByRole("textbox");
  await waitFor(() => expect(input).toHaveTextContent("Keep this"));
  expect(input).toHaveTextContent("@Member agent");
  expect(input).not.toHaveTextContent("@Outside agent");
  // Its inline mention decides who hears it; the named agent steps aside.
  expect(sendingTo("Member agent")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  expect(f.messages.send).toHaveBeenCalledExactlyOnceWith(
    started.mock.calls[0]?.[0],
    expect.stringContaining("Keep this"),
    ["a".repeat(64)],
  );
});

it("a new Solo chat needs a tagged agent to send", async () => {
  const f = setup();
  // No agent is available, so nothing seeds the pill.
  const none = {
    status: "ready",
    complete: true,
    identities: [],
    selectable: [],
    archives: { status: "unavailable" as const, archived: [] },
  };
  Object.assign(f.session.agentChoices, { snapshot: () => none });
  const user = userEvent.setup();
  render(
    <SoloDraft
      session={f.session}
      scope="me-untagged"
      extensions={withPill}
      onStarted={vi.fn()}
    />,
  );
  expect(sendingTo("")).toBeInTheDocument();
  const input = screen.getByRole("textbox") as HTMLTextAreaElement;
  input.value = "Start here";
  fireEvent.input(input);
  await user.keyboard("{Enter}");
  const form = input.closest("form");
  if (!form) throw new Error("Missing composer form");
  fireEvent.submit(form);
  expect(screen.getByRole("button", { name: "Send message" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(f.channelWrites.create).not.toHaveBeenCalled();
});

it("opens and saves local draft settings in a fresh Solo project after a failed initial read", async () => {
  vi.stubGlobal("crypto", webcrypto);
  try {
    const f = setup();
    const refreshSolo = vi.fn(async () => {});
    // Both the workspace's preload on mount and the settings dialog's read
    // fail.
    refreshSolo
      .mockRejectedValueOnce(new Error("Settings unavailable"))
      .mockRejectedValueOnce(new Error("Settings unavailable"));
    Object.assign(f.session, {
      sidebarPreferences: {
        writable: true,
        refresh: refreshSolo,
        snapshot: () => ({
          status: "ready",
          data: {
            sections: [{ id: "solo-only", name: "Work" }],
            assignments: {},
          },
        }),
      },
      channelKit: {
        refresh: async () => {},
        snapshot: () => ({ status: "ready", entries: [] }),
      },
    });
    const view = () => (
      <SoloDraft
        session={f.session}
        scope="solo-settings"
        projectId="solo-only"
        onStarted={() => {}}
      />
    );
    const user = userEvent.setup();
    const mounted = render(view());
    const open = async () => {
      await user.click(screen.getByRole("button", { name: "Chat settings" }));
    };
    await open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Settings unavailable",
    );
    expect(screen.queryByText("Loading settings…")).toBeNull();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    refreshSolo.mockImplementationOnce(() => held);
    const reads = refreshSolo.mock.calls.length;
    try {
      await user.click(screen.getByRole("button", { name: "Retry settings" }));
      await waitFor(() => expect(refreshSolo).toHaveBeenCalledTimes(reads + 1));
      expect(screen.getByRole("status")).toHaveTextContent("Loading settings…");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Save changes" }),
      ).toBeDisabled();
    } finally {
      release();
    }
    await user.type(
      await screen.findByRole("textbox", { name: /^Instructions/ }),
      "Keep this Solo draft",
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(refreshSolo).toHaveBeenCalledTimes(reads + 1);
    mounted.unmount();
    render(view());
    await open();
    expect(
      await screen.findByRole("textbox", { name: /^Instructions/ }),
    ).toHaveValue("Keep this Solo draft");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
    expect(f.channelWrites.create).not.toHaveBeenCalled();
    expect(f.messages.send).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("invalid stored draft lifetime fails visibly without a new create", async () => {
  const h = setup();
  writeView("test", "solo:new-draft", taggedDraft("Keep this draft"));
  writeView("test", "solo:settings", { canvas: "", ttlSeconds: -1 });
  const user = userEvent.setup();
  render(<SoloDraft session={h.session} scope="test" onStarted={() => {}} />);
  await user.click(screen.getByRole("button", { name: "Send message" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "duration could not be verified",
  );
  expect(h.channelWrites.create).not.toHaveBeenCalled();
  expect(h.channelWrites.delivered).not.toHaveBeenCalled();
});

async function projectSetup(agents: string[] = []) {
  vi.stubGlobal("crypto", webcrypto);
  const f = setup();
  if (agents.length) {
    const choices = f.session.agentChoices.snapshot();
    const withTemplates = {
      ...choices,
      templates: {
        status: "ready" as const,
        complete: true,
        identities: choices.identities.map((agent) => ({
          ...agent,
          managed: true,
        })),
      },
      archives: { status: "ready" as const, archived: [] },
    };
    Object.assign(f.session.agentChoices, { snapshot: () => withTemplates });
  }
  const entries = await Promise.all(
    ["work", "other"].map(async (id) => ({
      eventId: id,
      record: {
        value: {
          type: "template",
          id: await projectTemplateId(id),
          canvas: `${id} instructions`,
          agents,
          teamIds: [],
        },
      },
    })),
  );
  const preferences = {
    status: "ready",
    data: {
      sections: [
        { id: "work", name: "Work" },
        { id: "other", name: "Other" },
      ],
      assignments: {},
    },
  };
  const saveCanvas = vi.fn(async () => {});
  const assign = vi.fn(async (_id: string, _sectionId?: string) => {});
  Object.assign(f.session, {
    sidebarPreferences: {
      writable: true,
      refresh: async () => {},
      snapshot: () => preferences,
      subscribe: () => () => {},
      assign,
    },
    channelKit: {
      refresh: async () => {},
      snapshot: () => ({ status: "ready", entries }),
    },
    canvas: { read: async () => undefined, save: saveCanvas },
  });
  return { ...f, saveCanvas, assign, entries };
}

it("a workspace's defaults changed while New chat is open start the chat", async () => {
  const f = await projectSetup();
  const refresh = vi.fn(async () => {});
  Object.assign(f.session.channelKit, { refresh });
  const user = userEvent.setup();
  const started = vi.fn();
  render(
    <SoloDraft
      session={f.session}
      scope="changed-defaults"
      projectId="work"
      onStarted={started}
    />,
  );
  // The defaults load once the workspace is picked; then they are saved anew.
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  await act(async () => {});
  const [work] = f.entries;
  if (!work) throw new Error("missing work defaults");
  f.entries[0] = {
    ...work,
    eventId: "work-2",
    record: {
      value: { ...work.record.value, canvas: "new work instructions" },
    },
  };
  await user.type(screen.getByRole("textbox"), "Go");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(f.saveCanvas).toHaveBeenCalledWith(
      expect.any(String),
      "new work instructions",
      undefined,
    ),
  );
});

it("re-entering a mounted project clears changed defaults", async () => {
  const f = await projectSetup();
  const started = vi.fn();
  const scope = "project-reset";
  const key = "solo:project:work";
  writeView(scope, `${key}:new-project`, "other");
  writeView(scope, `${key}:settings`, "other edited instructions");
  render(
    <SoloDraft
      projectId="work"
      session={f.session}
      scope={scope}
      onStarted={started}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Workspace: Other" }),
  ).toBeVisible();
  act(() => resetNewChatProject(scope, "work"));
  expect(
    await screen.findByRole("button", { name: "Workspace: Work" }),
  ).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Chat settings" }));
  expect(
    await screen.findByRole("textbox", { name: /^Instructions/ }),
  ).toHaveValue("work instructions");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await userEvent.type(screen.getByRole("textbox"), "Start in Work");
  await userEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  expect(f.assign).toHaveBeenCalledWith(expect.any(String), "work");
  expect(f.saveCanvas).toHaveBeenCalledWith(
    expect.any(String),
    "work instructions",
    undefined,
  );
});

it("keeps a locally chosen project when its persistence fails and other draft writes succeed", async () => {
  const f = await projectSetup();
  const started = vi.fn();
  const user = userEvent.setup();
  const scope = "project-write-failure";
  const key = `buzz-view.v1:${JSON.stringify([scope, "solo:project:work:new-project"])}`;
  const setItem = Storage.prototype.setItem;
  const storage = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, name, value) {
      if (name === key) throw new Error("Storage unavailable");
      setItem.call(this, name, value);
    });
  try {
    render(
      <SoloDraft
        projectId="work"
        session={f.session}
        scope={scope}
        onStarted={started}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Workspace: Work" }));
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Other" }),
    );
    await user.type(screen.getByRole("textbox"), "Keep this project");
    expect(
      screen.getByRole("button", { name: "Workspace: Other" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(f.assign).toHaveBeenCalledWith(expect.any(String), "other");
  } finally {
    storage.mockRestore();
  }
});

it("`#` chooses New chat's workspace without leaving text, and Send files the chat there", async () => {
  const f = await projectSetup();
  const user = userEvent.setup();
  const started = vi.fn();
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const completions: readonly Contribution<ComposerCompletion>[] = [
    {
      id: "channel-typeahead",
      key: "buzz.channels/channel-typeahead",
      pluginId: "buzz.channels",
      style: "channel",
      revision: "1",
      title: "Channel",
      match: ({ text, start }) => channelQuery(text, start),
      component: ChannelCompletion,
    },
  ];
  // Named, as relay channels are; a joined stream follows the workspace rows.
  const list = f.session.channels.list;
  let named: { source: unknown; value: ReturnType<typeof list> } | undefined;
  const team = {
    id: "team",
    name: "other-team",
    channelType: "stream" as const,
    members: [f.session.viewer ?? ""],
  };
  Object.assign(f.session.channels, {
    list: () => {
      const source = list();
      if (named?.source !== source)
        named = {
          source,
          value: {
            ...source,
            channels: [
              ...source.channels.map((channel) =>
                Object.assign({ name: "" }, channel),
              ),
              team,
            ],
          },
        };
      return named.value;
    },
  });
  render(
    <SoloDraft
      session={f.session}
      scope="hash-workspace"
      onStarted={started}
      extensions={{
        tools: none,
        inline: none,
        completions: { snapshot: () => completions, subscribe: () => () => {} },
      }}
    />,
  );
  const input = screen.getByRole("textbox");
  await user.type(input, "Plan #oth");
  const row = await screen.findByRole("option", { name: /Other/ });
  expect(
    screen.getAllByRole("option").map((option) => option.textContent),
  ).toEqual(["OtherWorkspaceEnter", "other-team"]);
  expect(row).toHaveAttribute("aria-selected", "true");
  await user.keyboard("{Enter}");
  expect(input).toHaveValue("Plan ");
  expect(
    screen.getByRole("button", { name: "Workspace: Other" }),
  ).toBeVisible();
  expect(screen.queryByRole("option")).toBeNull();
  await user.type(input, "it", { skipClick: true });
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  expect(f.assign).toHaveBeenCalledWith(expect.any(String), "other");
  expect(f.messages.send.mock.calls[0]?.[1]).not.toContain("#");
});

it("inherits the project's defaults for two consecutive new chats", async () => {
  const f = await projectSetup();
  const user = userEvent.setup();
  const started = vi.fn();
  for (let index = 0; index < 2; index++) {
    const view = render(
      <SoloDraft
        session={f.session}
        scope="repeat-project"
        projectId="work"
        onStarted={started}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Workspace: Work" }),
    ).toBeVisible();
    await user.type(screen.getByRole("textbox"), `Chat ${index}`);
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(started).toHaveBeenCalledTimes(index + 1));
    await waitFor(() =>
      expect(f.saveCanvas).toHaveBeenNthCalledWith(
        index + 1,
        expect.any(String),
        "work instructions",
        undefined,
      ),
    );
    view.unmount();
  }
  expect(f.channelWrites.create.mock.calls[0]?.[0]).not.toBe(
    f.channelWrites.create.mock.calls[1]?.[0],
  );
});

it.each([
  { saved: true, remount: true, fromProject: true },
  { saved: false, remount: false, fromProject: false },
])(
  "switching projects uses new defaults and retains independent naming/lifetime (saved=$saved, remount=$remount, fromProject=$fromProject)",
  async ({ saved, remount, fromProject }) => {
    const f = await projectSetup();
    const user = userEvent.setup();
    const started = vi.fn();
    const draftKey = fromProject ? "solo:project:work" : "solo";
    writeView("switch-project", `${draftKey}:settings`, {
      name: "My chosen title",
      ttlSeconds: 600,
    });
    const view = () => (
      <SoloDraft
        session={f.session}
        scope="switch-project"
        projectId={fromProject ? "work" : undefined}
        onStarted={started}
      />
    );
    const mounted = render(view());
    const openSettings = async () => {
      await user.click(screen.getByRole("button", { name: "Chat settings" }));
      return screen.findByRole("textbox", { name: /^Instructions/ });
    };
    if (saved) {
      const canvas = await openSettings();
      await waitFor(() =>
        expect(canvas).toHaveValue(fromProject ? "work instructions" : ""),
      );
      await user.clear(canvas);
      await user.type(canvas, "Old project override");
      await user.click(screen.getByRole("button", { name: "Save changes" }));
    }
    await user.click(
      screen.getByRole("button", {
        name: fromProject ? "Workspace: Work" : "Add workspace",
      }),
    );
    await user.click(
      await screen.findByRole("menuitemradio", { name: /^Other$/ }),
    );
    if (remount) {
      mounted.unmount();
      render(view());
    }
    const canvas = await openSettings();
    await waitFor(() => expect(canvas).toHaveValue("other instructions"));
    expect(screen.getByRole("textbox", { name: /^Chat name/ })).toHaveValue(
      "My chosen title",
    );
    expect(screen.getByRole("radio", { name: /^Temporary/ })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await user.type(screen.getByRole("textbox"), "New project chat");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(f.channelWrites.create).toHaveBeenCalledWith(
      expect.any(String),
      "My chosen title",
      600,
      true,
      ["a".repeat(64)],
    );
    await waitFor(() =>
      expect(f.assign).toHaveBeenCalledWith(expect.any(String), "other"),
    );
    expect(f.saveCanvas).toHaveBeenCalledWith(
      expect.any(String),
      "other instructions",
      undefined,
    );
  },
);

it("allows changing an unavailable assistant before any remote creation", async () => {
  const f = setup();
  const user = userEvent.setup();
  const started = vi.fn();
  const choices = f.session.agentChoices.snapshot();
  vi.spyOn(f.session.agentChoices, "snapshot").mockReturnValue({
    ...choices,
    selectable: choices.selectable.filter(
      (agent) => agent.pubkey === "a".repeat(64),
    ),
  });
  writeView(
    "unavailable-agent",
    "solo:new-draft",
    taggedDraft("Keep my draft", "b".repeat(64), "Outside agent"),
  );
  render(
    <SoloDraft
      session={f.session}
      scope="unavailable-agent"
      onStarted={started}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await screen.findByText(
    "Only your available agents can be mentioned in Solo chats. Remove the unavailable recipient and retry.",
  );
  expect(f.channelWrites.create).not.toHaveBeenCalled();
  cleanup();
  writeView(
    "unavailable-agent",
    "solo:new-draft",
    taggedDraft("Keep my draft"),
  );
  render(
    <SoloDraft
      session={f.session}
      scope="unavailable-agent"
      onStarted={started}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  expect(f.messages.send).toHaveBeenCalledWith(
    expect.any(String),
    "@Member agent Keep my draft",
    ["a".repeat(64)],
  );
});

it.each([{ fields: { name: 7 } }, { fields: { name: "x".repeat(121) } }])(
  "rejects malformed persisted naming before start side effects: $fields",
  async ({ fields }) => {
    const h = setup(),
      user = userEvent.setup(),
      started = vi.fn();
    const refreshPreferences = vi.fn(async () => {});
    const refreshSetup = vi.fn(async () => {});
    const readCanvas = vi.fn(async () => undefined);
    const saveCanvas = vi.fn(async () => {});
    const refreshAgents = vi.fn(async () => {});
    Object.assign(h.session, {
      channelKit: { refresh: refreshSetup },
      sidebarPreferences: {
        refresh: refreshPreferences,
        snapshot: () => ({
          data: { sections: [{ id: "work", name: "Work" }] },
        }),
      },
      canvas: { read: readCanvas, save: saveCanvas },
      agentChoices: { ...h.session.agentChoices, refresh: refreshAgents },
    });
    const key = "solo:project:work";
    writeView("test", `${key}:new-draft`, taggedDraft("Keep this draft"));
    writeView("test", `${key}:settings`, fields);
    render(
      <SoloDraft
        session={h.session}
        scope="test"
        projectId="work"
        onStarted={started}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/name/i);
    // The workspace's defaults load when it is picked; that is a read, not a
    // start.
    for (const operation of [
      readCanvas,
      saveCanvas,
      refreshAgents,
      h.channelWrites.create,
      h.channelWrites.delivered,
      h.channelWrites.refresh,
      h.channelWrites.addAgents,
      h.messages.send,
      started,
    ]) {
      expect(operation).not.toHaveBeenCalled();
    }
  },
);

it("opens Chat settings over a malformed persisted name and saves a repaired one", async () => {
  const h = setup(),
    user = userEvent.setup();
  writeView("malformed-name", "solo:settings", { name: 7 });
  render(
    <SoloDraft
      session={h.session}
      scope="malformed-name"
      onStarted={vi.fn()}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Chat settings" }));
  await screen.findByRole("textbox", { name: /^Instructions/ });
  expect(screen.getByRole("textbox", { name: /^Chat name/ })).toHaveValue("");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(readView("malformed-name", "solo:settings", null)).toMatchObject({
    name: "",
  });
});

it.each([false, true])(
  "naming crosses the real composer → creation/outbox boundary with frozen intent (explicit=%s)",
  async (explicit) => {
    const h = setup();
    const viewer = keypair();
    const publish = vi.fn(async (_event: Parameters<typeof signed>[1]) => {});
    const sign = vi.fn(async (template: Parameters<typeof signed>[1]) =>
      signed(viewer, template),
    );
    const outbox = createOutbox(
      viewer.pubkey,
      { kinds: [9, 9007], sign, publish },
      { load: () => [], save() {} },
    );
    const lifetime = new AbortController();
    writeView("real-creation", "solo:settings", {
      name: explicit ? "Chosen title" : "",
      ttlSeconds: 600,
    });
    writeView(
      "real-creation",
      "solo:new-draft",
      taggedDraft(
        "Original [\\#design](buzz://channel/design) prompt",
        viewer.pubkey,
        "Viewer",
      ),
    );
    let observed = outbox.outbox.snapshot();
    let channelList = {
      status: "ready" as const,
      channels: [] as {
        id: string;
        name: string;
        channelType: "solo";
        creator: string;
        members: string[];
      }[],
    };
    const channels = {
      ...h.session.channels,
      list: () => {
        const next = outbox.outbox.snapshot();
        if (next !== observed) {
          observed = next;
          channelList = {
            status: "ready",
            channels: next
              .filter(({ event }) => event.kind === 9007)
              .map(({ event }) => ({
                id: event.tags.find(([key]) => key === "h")?.[1] ?? "",
                name: "Chosen title",
                channelType: "solo",
                creator: viewer.pubkey,
                members: [viewer.pubkey],
              })),
          };
        }
        return channelList;
      },
    };
    const authority = keypair();
    const channelWrites = createChannelWrites(
      outbox.outbox,
      channels,
      {
        read: async (filters) =>
          filters.flatMap((filter) =>
            filter.kinds?.includes(39002)
              ? [
                  signed(authority, {
                    kind: 39002,
                    content: "",
                    created_at: 1,
                    tags: [
                      ["d", filter["#d"]?.[0] ?? ""],
                      ["p", viewer.pubkey],
                    ],
                  }),
                ]
              : [],
          ),
      },
      lifetime.signal,
      undefined,
      undefined,
      undefined,
      authority.pubkey,
      undefined,
      true,
      { sign, publish },
    );
    const agent = { pubkey: viewer.pubkey, name: "Viewer", managed: true };
    const eligible = {
      ...h.session.agentChoices.snapshot(),
      identities: [agent],
      selectable: [agent],
    };
    const session = {
      ...h.session,
      agentChoices: { ...h.session.agentChoices, snapshot: () => eligible },
      viewer: viewer.pubkey,
      channels,
      channelWrites,
      messages: {
        ...h.session.messages,
        send: (id: string, text: string, recipients: readonly string[] = []) =>
          outbox.outbox.send({
            kind: 9,
            content: text,
            tags: [["h", id], ...recipients.map((key) => ["p", key])],
          }),
      },
    } as RelaySession;
    const started = vi.fn();
    const mounted = render(
      <SoloDraft session={session} scope="real-creation" onStarted={started} />,
    );
    try {
      await userEvent
        .setup()
        .click(screen.getByRole("button", { name: "Send message" }));
      await waitFor(() => expect(started).toHaveBeenCalledOnce());
      const created = publish.mock.calls
        .map(([event]) => event)
        .find((event) => event.kind === 9007);
      expect(created?.tags).toContainEqual([
        "name",
        explicit ? "Chosen title" : "Original #design prompt",
      ]);
      expect(created?.tags).toContainEqual(["t", SOLO_LABEL]);
      expect(created?.tags.some(([key]) => key === "about")).toBe(false);
      expect(created?.tags).toContainEqual(["ttl", "600"]);
      expect(publish.mock.calls.map(([event]) => event.kind)).toEqual([
        9007, 9,
      ]);
      expect(publish.mock.calls[1]?.[0].content).toContain(
        "[\\#design](buzz://channel/design)",
      );
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      mounted.unmount();
      lifetime.abort();
      outbox.dispose();
    }
  },
);

it("starts a new chat with a session card and no caption", async () => {
  const h = setup(),
    started = vi.fn(),
    user = userEvent.setup();
  const link = "[Session: Fix](buzz://channel/session-id)";
  writeView("test", "solo:new-draft", taggedDraft(link));
  render(<SoloDraft session={h.session} scope="test" onStarted={started} />);
  const send = screen.getByRole("button", { name: "Send message" });
  await waitFor(() => expect(send).toBeEnabled());
  await user.click(send);
  await waitFor(() => expect(started).toHaveBeenCalled());
  expect(h.channelWrites.create).toHaveBeenCalledOnce();
  expect(h.messages.send).toHaveBeenCalledWith(
    h.channelWrites.create.mock.calls[0]?.[0],
    expect.stringContaining(link),
    ["a".repeat(64)],
  );
});

it("starting titles omit structured leading tags but retain literal @ text", async () => {
  const f = setup();
  const content = "@Literal investigate this";
  writeView("clean-title", "solo:new-draft", taggedDraft(content));
  render(
    <SoloDraft session={f.session} scope="clean-title" onStarted={vi.fn()} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(f.messages.send).toHaveBeenCalledOnce());
  expect(f.channelWrites.create.mock.calls[0]?.[1]).toBe(content);
});

it.each(["remember", "off"])(
  "first Solo send reaches all tagged agents and leaves the chat's next draft empty, as every routed send does (%s)",
  async (mode) => {
    const { setRememberAgentsPreference } = await import(
      "../messages/mention-preferences"
    );
    const { followupDraft } = await import("../messages/mention-draft");
    const f = setup();
    const recipients = [
      { pubkey: "a".repeat(64), name: "Member agent" },
      { pubkey: "b".repeat(64), name: "Outside agent" },
    ];
    const tags = followupDraft(recipients);
    writeView("first-followup", "solo:new-draft", {
      ...tags,
      text: `${tags.text}Start here`,
    });
    if (mode === "off") setRememberAgentsPreference(false);
    const started = vi.fn();
    render(
      <SoloDraft
        session={f.session}
        scope="first-followup"
        onStarted={started}
      />,
    );
    try {
      await userEvent.click(
        screen.getByRole("button", { name: "Send message" }),
      );
      await waitFor(() => expect(started).toHaveBeenCalledOnce());
      expect(f.messages.send).toHaveBeenCalledOnce();
      expect(f.channelWrites.create).toHaveBeenCalledOnce();
      expect((f.channelWrites.start.mock.calls[0] as unknown[])[6]).toEqual({
        admins: recipients.map((recipient) => recipient.pubkey),
      });
      const id = started.mock.calls[0]?.[0];
      expect(readView("first-followup", `draft:${id}`, null)).toEqual({
        text: "",
        recipients: [],
      });
      expect(f.messages.send.mock.calls[0]?.[2]).toEqual(
        recipients.map((r) => r.pubkey),
      );
    } finally {
      setRememberAgentsPreference(true);
    }
  },
);

it("a routed first send leaves the chat's follow-up draft empty", async () => {
  const f = setup();
  const started = vi.fn();
  render(
    <SoloDraft
      session={f.session}
      scope="routed-followup"
      extensions={withPill}
      onStarted={started}
    />,
  );
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  await userEvent.type(screen.getByRole("textbox"), "Start here");
  await userEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  const id = started.mock.calls[0]?.[0];
  expect(f.messages.send.mock.calls[0]?.[2]).toEqual(["a".repeat(64)]);
  expect(readView("routed-followup", `draft:${id}`, null)).toEqual({
    text: "",
    recipients: [],
  });
});

const notes = {
  name: "notes.txt",
  url: `https://relay.test/media/${"f".repeat(64)}.txt`,
  type: "text/plain",
  size: 5,
  sha256: "f".repeat(64),
};

it("uploads files as soon as they are attached to a new chat, then sends them", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  const upload = vi.fn();
  const uploadForNewChat = vi.fn(async () => notes);
  Object.assign(test.session, { attachments: { upload, uploadForNewChat } });
  writeView("test", "solo:new-draft", taggedDraft("See attached"));
  render(
    <SoloDraft session={test.session} scope="test" onStarted={onStarted} />,
  );
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  await waitFor(() => expect(uploadForNewChat).toHaveBeenCalledOnce());
  expect(test.channelWrites.create).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  expect(uploadForNewChat).toHaveBeenCalledOnce();
  expect(upload).not.toHaveBeenCalled();
  const id = test.channelWrites.create.mock.calls[0]?.[0];
  expect(test.messages.send).toHaveBeenCalledWith(
    id,
    expect.stringContaining("See attached"),
    ["a".repeat(64)],
    [notes],
  );
  if (!id) throw new Error("Expected a created chat");
  expect(
    attachmentDraft(test.session, `test:draft:${id}`, id).snapshot(),
  ).toEqual([]);
});

it("a file dropped anywhere on the new chat page attaches to its composer", async () => {
  const test = setup();
  const uploadForNewChat = vi.fn(async () => notes);
  Object.assign(test.session, {
    attachments: { upload: vi.fn(), uploadForNewChat },
  });
  render(<SoloDraft session={test.session} scope="test" onStarted={vi.fn()} />);
  const page = screen.getByRole("region", { name: "New chat" });
  const dataTransfer = {
    types: ["Files"],
    files: [new File(["notes"], "notes.txt", { type: "text/plain" })],
    dropEffect: "uninitialized",
  };
  fireEvent.dragEnter(page, { dataTransfer });
  expect(
    await screen.findByText("Drop files into this conversation"),
  ).toBeInTheDocument();
  fireEvent.drop(page, { dataTransfer });
  await waitFor(() => expect(uploadForNewChat).toHaveBeenCalledOnce());
  expect(screen.queryByText("Drop files into this conversation")).toBeNull();
});

it("a failed upload blocks a new chat before anything is created", async () => {
  const test = setup(),
    user = userEvent.setup();
  const uploadForNewChat = vi.fn(async () => {
    throw new Error("Upload failed. Retry or remove this file.");
  });
  Object.assign(test.session, { attachments: { uploadForNewChat } });
  writeView("test", "solo:new-draft", taggedDraft("See attached"));
  render(<SoloDraft session={test.session} scope="test" onStarted={vi.fn()} />);
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  expect(
    await screen.findByRole("button", { name: "Retry notes.txt" }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  expect(test.channelWrites.create).not.toHaveBeenCalled();
  expect(test.messages.send).not.toHaveBeenCalled();
});

it("a first message that can't go out waits in the new chat's composer with its files", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  Object.assign(test.session, {
    attachments: { uploadForNewChat: vi.fn(async () => notes) },
  });
  test.messages.send.mockImplementationOnce(() => {
    throw new Error("offline");
  });
  writeView("test", "solo:new-draft", taggedDraft("See attached"));
  render(
    <SoloDraft session={test.session} scope="test" onStarted={onStarted} />,
  );
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const [id] = onStarted.mock.calls[0] ?? [];
  expect(readView("test", `draft:${id}`, null)).toEqual(
    taggedDraft("See attached"),
  );
  expect(
    attachmentDraft(test.session, `test:draft:${id}`, id)
      .snapshot()
      .map((item) => item.uploaded),
  ).toEqual([notes]);
});

function soloModelAgents() {
  const pubkey = "a".repeat(64);
  const agent = {
    pubkey,
    key: pubkey,
    name: "Member agent",
    type: "test/agent",
  };
  const snapshot = { status: "ready", agents: [agent] };
  const types = [
    {
      key: "test/agent",
      models: () => ({
        current: "fast",
        sendDefaults: true,
        models: [
          { id: "fast", label: "Fast", efforts: [] },
          {
            id: "deep",
            label: "Deep",
            efforts: [
              { id: "low", label: "Low" },
              { id: "high", label: "High" },
            ],
          },
        ],
      }),
    },
  ];
  return {
    find: (key: string) => (key === pubkey ? agent : undefined),
    joinable: () => [],
    sessionState: () => "unavailable" as const,
    subscribe: () => () => {},
    snapshot: () => snapshot,
    types: () => types,
  } as unknown as Agents;
}

it("sends the selected model and effort with a Solo chat's first message", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  const pubkey = "a".repeat(64);
  const modelAgents = soloModelAgents();
  writeView("test", "solo:new-draft", taggedDraft("Start with care"));
  const firstMount = render(
    <AgentsContext.Provider value={modelAgents}>
      <SoloDraft session={test.session} scope="test" onStarted={onStarted} />
    </AgentsContext.Provider>,
  );

  await user.click(
    await screen.findByRole("button", { name: /Model.*effort/ }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: "Model for Member agent in this chat",
    }),
  );
  await user.click(await screen.findByRole("menuitemradio", { name: "Deep" }));
  const effort = await screen.findByLabelText(
    "Effort for Member agent in this chat",
  );
  effort.focus();
  await user.keyboard("{ArrowRight}");
  expect(effort).toHaveAttribute("aria-valuetext", "High");

  expect(readView("test", "solo:model-picks:solo:new-draft", null)).toEqual({
    [pubkey]: { model: "deep", effort: "high", type: "test/agent" },
  });
  firstMount.unmount();
  render(
    <AgentsContext.Provider value={modelAgents}>
      <SoloDraft session={test.session} scope="test" onStarted={onStarted} />
    </AgentsContext.Provider>,
  );
  await user.click(
    screen.getByRole("button", { name: "Model and effort for this chat" }),
  );
  const restoredModel = await screen.findByRole("button", {
    name: "Model for Member agent in this chat",
  });
  expect(restoredModel).toHaveTextContent("Deep");
  expect(
    await screen.findByLabelText("Effort for Member agent in this chat"),
  ).toHaveAttribute("aria-valuetext", "High");

  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const [id] = onStarted.mock.calls[0] ?? [];
  expect(test.messages.send).toHaveBeenLastCalledWith(
    id,
    "@Member agent Start with care",
    [pubkey],
    [],
    undefined,
    [],
    { [pubkey]: { model: "deep", effort: "high" } },
  );
  expect(readView("test", `solo:model-picks:${id}`, null)).toEqual({
    [pubkey]: { model: "deep", effort: "high", type: "test/agent" },
  });
  await waitFor(() =>
    expect(
      readView("test", "solo:model-picks:solo:new-draft", null),
    ).toBeNull(),
  );
});

it("retains a saved first-chat model when its catalog no longer needs controls", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  const pubkey = "a".repeat(64);
  const agents = soloModelAgents();
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  const types = [
    {
      key: "test/agent",
      models: async () => {
        await ready;
        return {
          current: "deep",
          sendDefaults: true,
          models: [{ id: "deep", label: "Deep", efforts: [] }],
        };
      },
    },
  ];
  const modelAgents = { ...agents, types: () => types } as unknown as Agents;
  const picks = { [pubkey]: { model: "deep", type: "test/agent" } };
  writeView("test", "solo:new-draft", taggedDraft("Keep my model"));
  writeView("test", "solo:model-picks:solo:new-draft", picks);
  render(
    <AgentsContext.Provider value={modelAgents}>
      <SoloDraft session={test.session} scope="test" onStarted={onStarted} />
    </AgentsContext.Provider>,
  );

  await user.click(
    await screen.findByRole("button", {
      name: "Model and effort for this chat",
    }),
  );
  try {
    expect(await screen.findByText("Loading model and effort…")).toBeVisible();
  } finally {
    await act(async () => release());
  }
  expect(
    screen.getByRole("button", { name: "Reset model and effort" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", {
      name: "Model for Member agent in this chat",
    }),
  ).toBeNull();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const [id] = onStarted.mock.calls[0] ?? [];
  expect(test.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [pubkey]: { model: "deep" },
  });
  expect(readView("test", `solo:model-picks:${id}`, null)).toEqual(picks);
  expect(readView("test", "solo:model-picks:solo:new-draft", null)).toBeNull();
});

it("restores model and effort after a refused first Solo start", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  const pubkey = "a".repeat(64);
  const modelAgents = soloModelAgents();
  const refuse = refusedStart(test);
  writeView("test", "solo:new-draft", taggedDraft("Retry with care"));
  render(
    <AgentsContext.Provider value={modelAgents}>
      <SoloDraft
        session={test.session}
        scope="test"
        onStarted={onStarted}
        onFailed={onFailed}
      />
    </AgentsContext.Provider>,
  );

  await user.click(
    screen.getByRole("button", { name: "Model and effort for this chat" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Model for Member agent in this chat" }),
  );
  await user.click(await screen.findByRole("menuitemradio", { name: "Deep" }));
  const effort = await screen.findByLabelText(
    "Effort for Member agent in this chat",
  );
  effort.focus();
  await user.keyboard("{ArrowRight}");
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const [id] = onStarted.mock.calls[0] ?? [];
  expect(test.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [pubkey]: { model: "deep", effort: "high" },
  });

  await refuse();
  await waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
  expect(readView("test", `solo:model-picks:${id}`, null)).toBeNull();
  expect(readView("test", "solo:model-picks:solo:new-draft", null)).toEqual({
    [pubkey]: { model: "deep", effort: "high", type: "test/agent" },
  });
  expect(
    screen.getByRole("button", { name: "Model and effort for this chat" }),
  ).toBeVisible();

  test.channelWrites.ready = Promise.resolve();
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(2));
  expect(test.messages.send.mock.calls[1]?.at(-1)).toEqual({
    [pubkey]: { model: "deep", effort: "high" },
  });
});

it.each(["select", "reset"])(
  "consumes the saved New chat baseline after an unsaved %s and storage recovery",
  async (action) => {
    const test = setup(),
      onStarted = vi.fn(),
      user = userEvent.setup();
    const pubkey = "a".repeat(64);
    const key = "solo:model-picks:solo:new-draft";
    const modelAgents = soloModelAgents();
    writeView("test", "solo:new-draft", taggedDraft("First start"));
    const baseline = {
      [pubkey]: {
        model: action === "select" ? "fast" : "deep",
        type: "test/agent",
      },
    };
    writeView("test", key, baseline);
    const view = () => (
      <AgentsContext.Provider value={modelAgents}>
        <SoloDraft session={test.session} scope="test" onStarted={onStarted} />
      </AgentsContext.Provider>
    );
    const first = render(view());
    await user.click(
      await screen.findByRole("button", { name: /Model.*effort/ }),
    );
    const storage = failingViewWrites([key]);
    try {
      if (action === "select") {
        await user.click(
          await screen.findByRole("button", {
            name: "Model for Member agent in this chat",
          }),
        );
        await user.click(
          await screen.findByRole("menuitemradio", { name: "Deep" }),
        );
      } else {
        await user.click(
          screen.getByRole("button", { name: "Reset model and effort" }),
        );
      }
      expect(readView("test", key, null)).toEqual(baseline);
    } finally {
      storage.mockRestore();
    }
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
    const [id] = onStarted.mock.calls[0] ?? [];
    expect(test.messages.send.mock.calls[0]?.[6]).toEqual(
      action === "select" ? { [pubkey]: { model: "deep" } } : undefined,
    );
    expect(readView("test", `solo:model-picks:${id}`, null)).toEqual(
      action === "select"
        ? { [pubkey]: { model: "deep", type: "test/agent" } }
        : null,
    );
    expect(readView("test", key, null)).toBeNull();
    first.unmount();
    writeView("test", "solo:new-draft", taggedDraft("Next start"));
    render(view());
    await user.click(
      await screen.findByRole("button", { name: /Model.*effort/ }),
    );
    expect(
      await screen.findByRole("button", {
        name: "Model for Member agent in this chat",
      }),
    ).toHaveTextContent("Fast");
  },
);

it.each(["before Send", "after notification", "during upload"])(
  "compares shared model choices against the accepted Send snapshot for a write %s while uploading",
  async (timing) => {
    const test = setup(),
      onStarted = vi.fn(),
      user = userEvent.setup();
    const pubkey = "a".repeat(64);
    const key = "solo:model-picks:solo:new-draft";
    const newer = { [pubkey]: { model: "fast", type: "test/agent" } };
    let release!: () => void;
    const pending = new Promise<typeof notes>((resolve) => {
      release = () => resolve(notes);
    });
    const uploadForNewChat = vi.fn(() => pending);
    Object.assign(test.session, { attachments: { uploadForNewChat } });
    writeView("test", "solo:new-draft", taggedDraft("First start"));
    writeView("test", key, {
      [pubkey]: { model: "deep", effort: "high", type: "test/agent" },
    });
    render(
      <AgentsContext.Provider value={soloModelAgents()}>
        <SoloDraft session={test.session} scope="test" onStarted={onStarted} />
      </AgentsContext.Provider>,
    );
    try {
      await user.upload(
        screen.getByLabelText("Choose attachments"),
        new File(["notes"], "notes.txt", { type: "text/plain" }),
      );
      await waitFor(() => expect(uploadForNewChat).toHaveBeenCalledOnce());
      if (timing === "during upload")
        await user.click(screen.getByRole("button", { name: "Send message" }));
      const storageKey = `buzz-view.v1:${JSON.stringify(["test", key])}`;
      localStorage.setItem(storageKey, JSON.stringify(newer));
      if (timing === "after notification") {
        const send = screen.getByRole("button", { name: "Send message" });
        act(() => {
          // Deliver the external revision, then submit before its render commits.
          window.dispatchEvent(
            new StorageEvent("storage", {
              key: storageKey,
              storageArea: localStorage,
            }),
          );
          send.click();
        });
        // IDB's post-notification read must commit before a second Send.
        expect(test.channelWrites.start).not.toHaveBeenCalled();
        await waitFor(() =>
          expect(
            screen
              .getByRole("form")
              .querySelector('.buzz-loading-region[aria-busy="true"]'),
          ).toBeNull(),
        );
        await user.click(send);
      }
      if (timing === "before Send")
        await user.click(screen.getByRole("button", { name: "Send message" }));
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeDisabled();
      expect(test.channelWrites.start).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        release();
        await pending;
      });
    }
    await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
    expect(test.messages.send.mock.calls[0]?.at(-1)).toEqual({
      [pubkey]:
        timing === "after notification"
          ? { model: "fast" }
          : { model: "deep", effort: "high" },
    });
    // After notification the accepted Send consumes the reconciled snapshot;
    // otherwise a write unseen by that Send belongs to the next draft.
    expect(readView("test", key, null)).toEqual(
      timing === "after notification" ? null : newer,
    );
  },
);

it("keeps a newer New chat draft while the first start awaits model ownership", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  writeView("test", "solo:new-draft", taggedDraft("First start"));
  render(
    <AgentsContext.Provider value={soloModelAgents()}>
      <SoloDraft session={test.session} scope="test" onStarted={onStarted} />
    </AgentsContext.Provider>,
  );
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const requested = new Promise<void>((resolve) => {
    entered = resolve;
  });
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (_name: string, run: () => unknown) => {
        entered();
        await pending;
        return run();
      },
    },
  });
  const newer = taggedDraft("Newer draft");
  try {
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await requested;
    expect(test.messages.send).toHaveBeenCalledOnce();
    expect(onStarted).not.toHaveBeenCalled();
    // Another context can begin its next draft while local ownership is pending.
    writeView("test", "solo:new-draft", newer);
    writeView("test", "solo:settings", { name: "Newer title" });
  } finally {
    await act(async () => {
      release();
      await pending;
    });
  }
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  expect(readView("test", "solo:new-draft", null)).toEqual(newer);
  expect(readView("test", "solo:settings", null)).toEqual({
    name: "Newer title",
  });
});

it.each([
  ...["created", "refused"].flatMap((outcome) =>
    ["saved", "unsaved"].map((storage) => ({ outcome, storage })),
  ),
  { outcome: "refused", storage: "pending" },
  { outcome: "refused", storage: "reset" },
])(
  "keeps a later New chat's $storage choices separate while the first start is $outcome",
  async ({ outcome, storage }) => {
    const test = setup(),
      onStarted = vi.fn(),
      onFailed = vi.fn(),
      user = userEvent.setup();
    const pubkey = "a".repeat(64);
    const modelAgents = soloModelAgents();
    const picks = { [pubkey]: { model: "deep", type: "test/agent" } };
    let settle!: () => void;
    const ready = new Promise<void>((resolve, reject) => {
      settle = () => {
        if (outcome === "created") resolve();
        else reject(new ChatNotStarted("Channel creation rejected"));
      };
    });
    test.channelWrites.ready = ready;
    writeView("test", "solo:new-draft", taggedDraft("First start"));
    writeView("test", "solo:model-picks:solo:new-draft", picks);
    const view = () => (
      <AgentsContext.Provider value={modelAgents}>
        <SoloDraft
          session={test.session}
          scope="test"
          onStarted={onStarted}
          onFailed={onFailed}
        />
      </AgentsContext.Provider>
    );
    const first = render(view());
    let writes: ReturnType<typeof failingViewWrites> | undefined;
    let release: (() => void) | undefined;
    let tail: Promise<unknown> = Promise.resolve();
    try {
      await user.click(screen.getByRole("button", { name: "Send message" }));
      await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
      first.unmount();
      render(view());
      if (storage === "pending") {
        tail = new Promise<void>((resolve) => {
          release = resolve;
        });
        let entered!: () => void;
        const requested = new Promise<void>((resolve) => {
          entered = resolve;
        });
        Object.defineProperty(navigator, "locks", {
          configurable: true,
          value: {
            request: (_name: string, run: () => unknown) => {
              entered();
              const result = tail.then(run);
              tail = result.catch(() => {});
              return result;
            },
          },
        });
        // Queue refusal recovery before the new pick's save can acquire ownership.
        await act(async () => {
          settle();
          await ready.catch(() => {});
          await requested;
        });
      }
      if (storage === "unsaved")
        writes = failingViewWrites(["solo:model-picks:solo:new-draft"]);
      await user.click(
        screen.getByRole("button", { name: "Model and effort for this chat" }),
      );
      const model = screen.getByRole("button", {
        name: "Model for Member agent in this chat",
      });
      expect(model).toHaveTextContent("Fast");
      // Deliberately choose the same model: equality with the first start's
      // snapshot must not let that start clear this later draft's choice.
      await user.click(model);
      await user.click(
        await screen.findByRole("menuitemradio", { name: "Deep" }),
      );
      if (storage === "reset") {
        await user.click(
          screen.getByRole("button", { name: "Reset model and effort" }),
        );
        await waitFor(() =>
          expect(
            readView("test", "solo:model-picks:solo:new-draft", null),
          ).toEqual({}),
        );
      }
      if (writes) {
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Could not save model and effort",
        );
        writes.mockRestore();
        // A successful text save must not clear the unsaved model guard.
        const input = screen.getByRole("textbox") as HTMLTextAreaElement;
        input.value = " ";
        fireEvent.input(input);
      }
    } finally {
      writes?.mockRestore();
      await act(async () => {
        release?.();
        await tail;
        if (storage !== "pending") settle();
        await ready.catch(() => {});
      });
    }
    if (outcome === "refused")
      await waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
    expect(readView("test", "solo:model-picks:solo:new-draft", null)).toEqual(
      storage === "unsaved" ? null : storage === "reset" ? {} : picks,
    );
    if (storage === "reset")
      await user.click(
        screen.getByRole("button", { name: "Model and effort for this chat" }),
      );
    expect(
      screen.getByRole("button", {
        name: "Model for Member agent in this chat",
      }),
    ).toHaveTextContent(storage === "reset" ? "Fast" : "Deep");
    expect(screen.getByRole("textbox")).not.toHaveTextContent("First start");
    if (outcome === "refused")
      expect(onFailed).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining("New chat has a newer draft"),
      );
  },
);

it.each([
  // SoloDraft sees the same rejection whether locks are missing or refuse.
  { ownership: "missing", failureAt: "transfer", newer: false, reset: false },
  ...["transfer", "restore"].flatMap((failureAt) =>
    [false, true].map((newer) => ({
      ownership: "rejected",
      failureAt,
      newer,
      reset: false,
    })),
  ),
  { ownership: "rejected", failureAt: "transfer", newer: false, reset: true },
])(
  "retains a refused start for retry after $ownership ownership at $failureAt, protecting newer work=$newer, reset=$reset",
  async ({ ownership, failureAt, newer, reset }) => {
    const test = setup(),
      onStarted = vi.fn(),
      onFailed = vi.fn(),
      user = userEvent.setup();
    const pubkey = "a".repeat(64);
    const picks = { [pubkey]: { model: "deep", type: "test/agent" } };
    const modelKey = "solo:model-picks:solo:new-draft";
    const modelAgents = soloModelAgents();
    const refuse = refusedStart(test);
    writeView(
      "test",
      "solo:new-draft",
      taggedDraft("Keep this refused message"),
    );
    writeView("test", modelKey, picks);
    const view = () => (
      <AgentsContext.Provider value={modelAgents}>
        <SoloDraft
          session={test.session}
          scope="test"
          onStarted={onStarted}
          onFailed={onFailed}
        />
      </AgentsContext.Provider>
    );
    const first = render(view());
    const locks = navigator.locks;
    const failOwnership = () =>
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value:
          ownership === "missing"
            ? undefined
            : {
                request: async () => {
                  throw new Error("Lock refused");
                },
              },
      });
    if (failureAt === "transfer") failOwnership();
    if (reset) {
      await user.click(
        screen.getByRole("button", { name: "Model and effort for this chat" }),
      );
      await user.click(
        screen.getByRole("button", { name: "Reset model and effort" }),
      );
      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Could not save model and effort",
        ),
      );
    }
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
    const id = onStarted.mock.calls[0]?.[0];
    first.unmount();
    render(view());
    failOwnership();
    const draftPicks = failureAt === "transfer" ? picks : null;
    const chatPicks = failureAt === "transfer" ? null : picks;
    try {
      await refuse();
      await waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
      // Ownership failure changes neither shared model map.
      expect(readView("test", modelKey, null)).toEqual(draftPicks);
      expect(readView("test", `solo:model-picks:${id}`, null)).toEqual(
        chatPicks,
      );
      expect(onFailed.mock.calls[0]?.[1]).toContain("Window ownership");
      const retry = onFailed.mock.calls[0]?.[2];
      expect(retry).toEqual(expect.any(Function));
      await act(async () => {
        await retry();
      });
      expect(onFailed).toHaveBeenCalledTimes(2);
      expect(onFailed.mock.calls[1]?.[2]).toBe(retry);
      expect(readView("test", modelKey, null)).toEqual(draftPicks);
      expect(readView("test", `solo:model-picks:${id}`, null)).toEqual(
        chatPicks,
      );
    } finally {
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: locks,
      });
    }
    if (newer) {
      await user.type(screen.getByRole("textbox"), "Newer draft");
      await user.click(
        screen.getByRole("button", { name: "Model and effort for this chat" }),
      );
      await user.click(
        screen.getByRole("button", {
          name: "Model for Member agent in this chat",
        }),
      );
      await user.click(
        await screen.findByRole("menuitemradio", { name: "Fast" }),
      );
    }
    await act(async () => {
      const retry = onFailed.mock.calls[1]?.[2];
      await Promise.all([retry(), retry()]);
    });
    await waitFor(() => expect(onFailed).toHaveBeenCalledTimes(3));
    expect(screen.getByRole("textbox")).toHaveTextContent(
      newer ? "Newer draft" : "Keep this refused message",
    );
    expect(readView("test", modelKey, null)).toEqual(
      newer
        ? { [pubkey]: { model: "fast", type: "test/agent" } }
        : reset
          ? {}
          : picks,
    );
    expect(readView("test", `solo:model-picks:${id}`, null)).toBeNull();
    expect(onFailed.mock.calls[2]?.[1]).toContain(
      newer ? "New chat has a newer draft" : "Your message is back in New chat",
    );
    // A stale callback is harmless after a completed restore.
    writeView("test", `solo:model-picks:${id}`, picks);
    await act(async () => {
      await onFailed.mock.calls[1]?.[2]();
    });
    expect(readView("test", `solo:model-picks:${id}`, null)).toEqual(picks);
    expect(onFailed).toHaveBeenCalledTimes(3);
    expect(test.messages.send).toHaveBeenCalledOnce();
    if (reset) {
      expect(test.messages.send.mock.calls[0]?.[6]).toBeUndefined();
      await user.click(
        screen.getByRole("button", { name: "Model and effort for this chat" }),
      );
      expect(
        screen.getByRole("button", {
          name: "Model for Member agent in this chat",
        }),
      ).toHaveTextContent("Fast");
      await user.keyboard("{Escape}");
      test.channelWrites.ready = Promise.resolve();
      await user.click(screen.getByRole("button", { name: "Send message" }));
      await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(2));
      expect(test.messages.send.mock.calls[1]?.[6]).toBeUndefined();
    }
  },
);

it.each(["newer text", "failed prompt write"])(
  "retains recovery through failed compensation after %s during the model commit",
  async (interruption) => {
    const test = setup(),
      onStarted = vi.fn(),
      onFailed = vi.fn(),
      user = userEvent.setup();
    const modelKey = "solo:model-picks:solo:new-draft";
    const picks = { ["a".repeat(64)]: { model: "deep", type: "test/agent" } };
    let refuse!: () => void;
    test.channelWrites.ready = new Promise<void>((_resolve, reject) => {
      refuse = () => reject(new ChatNotStarted("Channel creation rejected"));
    });
    void test.channelWrites.ready.catch(() => {});
    writeView("test", "solo:new-draft", taggedDraft("Original prompt"));
    writeView("test", modelKey, picks);
    render(
      <AgentsContext.Provider value={soloModelAgents()}>
        <SoloDraft
          session={test.session}
          scope="test"
          onStarted={onStarted}
          onFailed={onFailed}
        />
      </AgentsContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const committed = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const transact = modelStorage.transactModelPicks;
    let failUndo = true;
    let held = false;
    const storage = vi
      .spyOn(modelStorage, "transactModelPicks")
      .mockImplementation(async (scope, keys, change) => {
        if (held && keys.length === 1 && failUndo)
          throw new Error("IDB compensation unavailable");
        const result = await transact(scope, keys, change);
        if (!held && keys.length === 2) {
          held = true;
          entered();
          await gate;
        }
        return result;
      });
    let textFailure: ReturnType<typeof failingViewWrites> | undefined;
    try {
      act(() => refuse());
      await committed;
      if (interruption === "newer text")
        fireEvent.input(screen.getByRole("textbox"), {
          target: { textContent: "Newer prompt" },
        });
      else textFailure = failingViewWrites(["solo:new-draft"]);
      await act(async () => {
        release();
      });
      await waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
      const retry = onFailed.mock.calls[0]?.[2];
      expect(retry).toEqual(expect.any(Function));
      await act(async () => retry());
      expect(onFailed.mock.calls[1]?.[2]).toBe(retry);
      failUndo = false;
      textFailure?.mockRestore();
      await act(async () => retry());
      expect(onFailed).toHaveBeenCalledTimes(3);
      expect(screen.getByRole("textbox")).toHaveTextContent(
        interruption === "newer text" ? "Newer prompt" : "Original prompt",
      );
      expect(readView("test", modelKey, null)).toEqual(
        interruption === "newer text" ? {} : picks,
      );
      expect(test.messages.send).toHaveBeenCalledOnce();
    } finally {
      release();
      textFailure?.mockRestore();
      storage.mockRestore();
    }
  },
);

it.each(["chat", "draft", "missing", "rejected"])(
  "reports and recovers failed first-send choice storage for the %s",
  async (failure) => {
    const test = setup(),
      onStarted = vi.fn(),
      user = userEvent.setup();
    const pubkey = "a".repeat(64);
    const picks = { [pubkey]: { model: "deep", type: "test/agent" } };
    writeView("test", "solo:new-draft", taggedDraft("Keep the first send"));
    writeView("test", "solo:model-picks:solo:new-draft", picks);
    const create = test.channelWrites.start.getMockImplementation();
    if (!create) throw new Error("Expected the start fixture implementation");
    let storage: ReturnType<typeof failingViewWrites> | undefined;
    test.channelWrites.start.mockImplementationOnce((...args) => {
      if (failure === "missing" || failure === "rejected") {
        Object.defineProperty(navigator, "locks", {
          configurable: true,
          value:
            failure === "missing"
              ? undefined
              : {
                  request: async () => {
                    throw new Error("Lock refused");
                  },
                },
        });
      } else
        storage = failingViewWrites([
          failure === "chat"
            ? `solo:model-picks:${args[0]}`
            : "solo:model-picks:solo:new-draft",
        ]);
      return create(...args);
    });
    render(
      <ToastProvider>
        <AgentsContext.Provider value={soloModelAgents()}>
          <SoloDraft
            session={test.session}
            scope="test"
            onStarted={onStarted}
          />
        </AgentsContext.Provider>
      </ToastProvider>,
    );
    try {
      await user.click(screen.getByRole("button", { name: "Send message" }));
      await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
      expect(test.messages.send.mock.calls[0]?.at(-1)).toEqual({
        [pubkey]: { model: "deep" },
      });
      expect(
        await screen.findByRole("dialog", {
          name:
            failure === "chat"
              ? "Could not save model and effort for this chat. Choose them again before your next message."
              : "Could not clear model and effort from New chat. Reset them before starting another chat.",
        }),
      ).toBeVisible();
    } finally {
      storage?.mockRestore();
    }
    if (failure === "draft") {
      expect(readView("test", "solo:model-picks:solo:new-draft", null)).toEqual(
        picks,
      );
      await user.click(
        screen.getByRole("button", { name: "Model and effort for this chat" }),
      );
      await user.click(
        screen.getByRole("button", { name: "Reset model and effort" }),
      );
      expect(readView("test", "solo:model-picks:solo:new-draft", null)).toEqual(
        {},
      );
      expect(test.messages.send).toHaveBeenCalledOnce();
    }
  },
);

it("keeps provider defaults unchanged on an unconfigured Solo first message", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  const pubkey = "a".repeat(64);
  const agent = {
    pubkey,
    key: pubkey,
    name: "Member agent",
    type: "test/agent",
  };
  const snapshot = { status: "ready", agents: [agent] };
  const types = [
    {
      key: "test/agent",
      models: () => ({
        current: "fast",
        sendDefaults: true,
        models: [
          { id: "fast", label: "Fast", efforts: [] },
          { id: "deep", label: "Deep", efforts: [] },
        ],
      }),
    },
  ];
  const modelAgents = {
    find: (key: string) => (key === pubkey ? agent : undefined),
    joinable: () => [],
    sessionState: () => "unavailable" as const,
    subscribe: () => () => {},
    snapshot: () => snapshot,
    types: () => types,
  } as unknown as Agents;
  writeView("test", "solo:new-draft", taggedDraft("Use configured defaults"));
  render(
    <AgentsContext.Provider value={modelAgents}>
      <SoloDraft session={test.session} scope="test" onStarted={onStarted} />
    </AgentsContext.Provider>,
  );

  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const [id] = onStarted.mock.calls[0] ?? [];
  expect(test.messages.send).toHaveBeenLastCalledWith(
    id,
    "@Member agent Use configured defaults",
    [pubkey],
  );
  expect(readView("test", `solo:model-picks:${id}`, null)).toBeNull();
});

it("resumes a new chat's interrupted upload after navigating away and back", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  const uploadForNewChat = vi.fn(
    (_file: File, signal: AbortSignal) =>
      new Promise<typeof notes>((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  );
  Object.assign(test.session, { attachments: { uploadForNewChat } });
  writeView("test", "solo:new-draft", taggedDraft("See attached"));
  const view = render(
    <SoloDraft session={test.session} scope="test" onStarted={onStarted} />,
  );
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  await waitFor(() => expect(uploadForNewChat).toHaveBeenCalledOnce());
  view.unmount();

  uploadForNewChat.mockImplementation(async () => notes);
  render(
    <SoloDraft session={test.session} scope="test" onStarted={onStarted} />,
  );
  await waitFor(() => expect(uploadForNewChat).toHaveBeenCalledTimes(2));
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  expect(test.messages.send).toHaveBeenCalledWith(
    test.channelWrites.create.mock.calls[0]?.[0],
    expect.stringContaining("See attached"),
    ["a".repeat(64)],
    [notes],
  );
});

it("shows an editable ordinary source link and sends it to the pill's default agent", async () => {
  const t = setup();
  const linkedId = "22222222-2222-4222-8222-222222222222";
  const source: LinkedChat = {
    channelId: "design",
    link: `buzz://message?channel=design&id=${"c".repeat(64)}&thread=${"b".repeat(64)}`,
  };
  writeView("test", linkedDraftKey(linkedId), source);
  const started = vi.fn();
  render(
    <SoloDraft
      session={t.session}
      scope="test"
      linkedId={linkedId}
      source={source}
      extensions={withPill}
      onStarted={started}
    />,
  );
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  const input = screen.getByRole("textbox") as HTMLTextAreaElement;
  expect(input.value).toContain(source.link);
  expect(input.value).not.toContain("@Member agent");
  expect(t.channelWrites.create).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  const id = started.mock.calls[0]?.[0];
  expect(t.channelWrites.start).toHaveBeenCalledWith(
    id,
    expect.any(String),
    ["a".repeat(64)],
    undefined,
    false,
    undefined,
    { admins: ["a".repeat(64)] },
  );
  expect(t.messages.send).toHaveBeenCalledWith(
    id,
    expect.stringContaining(source.link),
    ["a".repeat(64)],
  );
});
it("types prose after a seeded source link instead of extending it", async () => {
  const t = setup();
  const linkedId = "22222222-2222-4222-8222-222222222222";
  const source: LinkedChat = {
    channelId: "design",
    link: `buzz://message?channel=design&id=${"c".repeat(64)}`,
  };
  writeView("test", linkedDraftKey(linkedId), source);
  render(
    <SoloDraft
      session={t.session}
      scope="test"
      linkedId={linkedId}
      source={source}
      focusRequest={1}
      extensions={withPill}
      onStarted={vi.fn()}
    />,
  );
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  const input = screen.getByRole("textbox") as HTMLTextAreaElement;
  expect(input.value).toBe(`${source.link} `);
  expect(input.selectionStart).toBe(input.value.length);
  await userEvent.keyboard("Investigate");
  expect(input.value).toBe(`${source.link} Investigate`);
});
it("starting again from a sent source seeds its link and the pill's default agent again", async () => {
  const t = setup();
  const linkedId = "22222222-2222-4222-8222-222222222222";
  const source: LinkedChat = {
    channelId: "design",
    link: "buzz://channel/design",
  };
  const start = () => {
    writeView("test", linkedDraftKey(linkedId), source);
    return render(
      <SoloDraft
        session={t.session}
        scope="test"
        linkedId={linkedId}
        source={source}
        extensions={withPill}
        onStarted={started}
      />,
    );
  };
  const started = vi.fn();
  const first = start();
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  await userEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  first.unmount();
  start();
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  const again = screen.getByRole("textbox") as HTMLTextAreaElement;
  expect(again.value).toContain(source.link);
  expect(again.value).not.toContain("@Member agent");
});
it("keeps the pill's default agent out of the text when the linked draft is reopened", async () => {
  const t = setup();
  const linkedId = "22222222-2222-4222-8222-222222222222";
  const source: LinkedChat = {
    channelId: "design",
    link: "buzz://channel/design",
  };
  writeView("test", linkedDraftKey(linkedId), source);
  const draft = () => (
    <SoloDraft
      session={t.session}
      scope="test"
      linkedId={linkedId}
      source={source}
      extensions={withPill}
      onStarted={vi.fn()}
    />
  );
  const first = render(draft());
  await waitFor(() => expect(sendingTo("Member agent")).toBeInTheDocument());
  const input = screen.getByRole("textbox") as HTMLTextAreaElement;
  await userEvent.clear(input);
  await userEvent.type(input, source.link);
  await waitFor(() =>
    expect(
      readView<{ text?: string } | null>(
        "test",
        `${linkedDraftKey(linkedId)}:new-draft`,
        null,
      )?.text,
    ).toBe(source.link),
  );
  first.unmount();
  render(draft());
  const reopened = screen.getByRole("textbox") as HTMLTextAreaElement;
  expect(reopened.value).toBe(source.link);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(reopened.value).not.toContain("@Member agent");
  // The pill still holds the default agent; it is never a removable tag.
  expect(sendingTo("Member agent")).toBeInTheDocument();
});
it("keeps an edited linked draft instead of reinserting its removed source", async () => {
  const t = setup();
  const started = vi.fn();
  const linkedId = "22222222-2222-4222-8222-222222222222";
  const source: LinkedChat = {
    channelId: "design",
    link: "buzz://channel/design",
  };
  writeView(
    "test",
    `${linkedDraftKey(linkedId)}:new-draft`,
    taggedDraft("Changed request"),
  );
  render(
    <SoloDraft
      session={t.session}
      scope="test"
      linkedId={linkedId}
      source={source}
      onStarted={started}
    />,
  );
  expect(
    (screen.getByRole("textbox") as HTMLTextAreaElement).value,
  ).not.toContain(source.link);
  await userEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  expect(t.messages.send.mock.calls[0]?.[1]).toBe(
    "@Member agent Changed request",
  );
});
const aaron = { pubkey: "e".repeat(64), name: "Aaron" };
/** A new Solo chat over the real mentions completion, with the agent
 * inventory answered by `read`; returns the composer and the `p` tags the
 * eventual send carried. */
function soloDraftWithInventory(
  read: () => Promise<{ definitions: []; identities: [typeof aaron] }>,
) {
  const test = setup();
  const library = createAgentLibrary(read);
  const session = {
    ...test.session,
    agentChoices: createAgentChoices({
      scope: "test",
      library: library.queries,
      signal: new AbortController().signal,
    }),
  } as unknown as RelaySession;
  const completions: readonly Contribution<ComposerCompletion>[] = [
    {
      id: "typeahead",
      key: "buzz.mentions/typeahead",
      pluginId: "buzz.mentions",
      endKeys: MENTION_END_KEYS,
      style: "mention",
      revision: "1",
      title: "Mention",
      match: ({ text, start }) => mentionQuery(text, start),
      component: MentionCompletion,
    },
  ];
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const onStarted = vi.fn();
  render(
    <SoloDraft
      session={session}
      scope="test"
      onStarted={onStarted}
      extensions={{
        tools: none,
        inline: none,
        completions: { snapshot: () => completions, subscribe: () => () => {} },
      }}
    />,
  );
  const input = screen.getByRole("textbox");
  return {
    input,
    agents: () => session.agentChoices.snapshot(),
    chip: () =>
      within(input).queryByRole("img", { name: "Resolving mention Aaron" }),
    async send() {
      await userEvent.click(
        screen.getByRole("button", { name: "Send message" }),
      );
      await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
      const id = test.channelWrites.create.mock.calls[0]?.[0];
      expect(test.channelWrites.start).toHaveBeenCalledWith(
        id,
        expect.any(String),
        [aaron.pubkey],
        undefined,
        false,
        undefined,
        { admins: [aaron.pubkey] },
      );
      expect(test.messages.send).toHaveBeenCalledWith(id, "@Aaron hi", [
        aaron.pubkey,
      ]);
    },
    dispose: library.dispose,
  };
}
it("tags an agent whose name was typed with Space before the agent inventory loaded", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const draft = soloDraftWithInventory(async () => {
    await gate;
    return { definitions: [], identities: [aaron] };
  });
  try {
    // Fast typing: the inventory has not answered when Space arrives.
    await userEvent.type(draft.input, "@Aaron hi");
    expect(draft.input).toHaveValue("@Aaron hi");
    expect(draft.chip()).toHaveAttribute("aria-busy", "true");
    await act(async () => release());
    await waitFor(() => expect(draft.chip()).toBeNull());
    await draft.send();
  } finally {
    release();
    draft.dispose();
  }
});
it("tags an agent whose name was typed with Space while a retry after a failed inventory read loads", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  const draft = soloDraftWithInventory(async () => {
    if (reads++ === 0) throw new Error("offline");
    await gate;
    return { definitions: [], identities: [aaron] };
  });
  try {
    await waitFor(() => expect(draft.agents().status).toBe("error"));
    // No standing composer notice: recovery sits beside the mention menu.
    expect(screen.queryByRole("button", { name: "Retry agents" })).toBeNull();
    await userEvent.type(draft.input, "@");
    await userEvent.click(
      await screen.findByRole("option", { name: "Retry suggestions" }),
    );
    await userEvent.clear(draft.input);
    // The failed read settled the roster empty; the retry's Space must wait
    // for the retry, not consume that settled roster.
    await userEvent.type(draft.input, "@Aaron hi");
    expect(draft.input).toHaveValue("@Aaron hi");
    expect(draft.chip()).toHaveAttribute("aria-busy", "true");
    await act(async () => release());
    await waitFor(() => expect(draft.chip()).toBeNull());
    await draft.send();
  } finally {
    release();
    draft.dispose();
  }
});

it("does not start a named Solo chat from a file alone", async () => {
  const test = setup(),
    user = userEvent.setup();
  const uploadForNewChat = vi.fn(async () => notes);
  Object.assign(test.session, { attachments: { uploadForNewChat } });
  render(<SoloDraft session={test.session} scope="test" onStarted={vi.fn()} />);
  await user.clear(screen.getByRole("textbox"));
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  await waitFor(() => expect(uploadForNewChat).toHaveBeenCalledOnce());
  // The pill addresses the main agent, so only the missing text disables Send.
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  const form = screen.getByRole("textbox").closest("form");
  if (!form) throw new Error("Expected composer form");
  fireEvent.submit(form);
  expect(test.channelWrites.create).not.toHaveBeenCalled();
  expect(test.messages.send).not.toHaveBeenCalled();
});

const REGION = "buzz.region:example:tasks";
const regionBinding = { scope: "test", viewer: "f".repeat(64), incarnation: 1 };
it("updates the region draft breadcrumb from the chosen workspace and original context", async () => {
  const test = await projectSetup();
  const user = userEvent.setup();
  const draft = { key: "item:42", context: { parent: "item:42" } };
  let parent = "Parent";
  let enabled = true;
  const draftHeader = vi.fn<NonNullable<SoloRegionSource["draftHeader"]>>(
    (_binding, input) =>
      enabled
        ? ["Solo", input.workspace ?? "Unfiled", parent, "New subtask"]
        : [],
  );
  const source = { draftHeader };
  regionNavigation.set({ source, binding: regionBinding });
  render(
    <SoloDraft
      session={test.session}
      scope="test"
      region={REGION}
      projectId="work"
      draft={draft}
      onStarted={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("heading", { name: "Solo › work › Parent › New subtask" }),
  ).toBeVisible();
  await user.type(screen.getByRole("textbox"), "Keep this brief");
  await user.click(screen.getByRole("button", { name: "Workspace: Work" }));
  await user.click(await screen.findByRole("menuitemradio", { name: "Other" }));
  expect(
    screen.getByRole("heading", {
      name: "Solo › other › Parent › New subtask",
    }),
  ).toBeVisible();
  expect(draftHeader).toHaveBeenLastCalledWith(regionBinding, {
    workspace: "other",
    draft,
  });
  parent = "Renamed parent";
  act(() => regionNavigation.set({ source, binding: regionBinding }));
  expect(
    screen.getByRole("heading", {
      name: "Solo › other › Renamed parent › New subtask",
    }),
  ).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Chat settings and draft location" }),
  );
  const settings = await screen.findByRole("dialog");
  expect(
    within(settings).getByText("Solo › other › Renamed parent › New subtask"),
  ).toBeVisible();
  enabled = false;
  act(() => regionNavigation.set({ source, binding: regionBinding }));
  expect(
    within(settings).queryByText("Solo › other › Renamed parent › New subtask"),
  ).not.toBeInTheDocument();
  await user.click(within(settings).getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("heading", { name: "New chat" })).toBeVisible();
  expect(screen.getByRole("textbox")).toHaveTextContent("Keep this brief");
});

it.each(["throws", "invalid labels"])(
  "keeps the native draft usable when its breadcrumb %s",
  async (failure) => {
    const test = await projectSetup();
    regionNavigation.set({
      source: {
        draftHeader: () => {
          if (failure === "throws") throw new Error("Unavailable");
          return ["x".repeat(161)];
        },
      },
      binding: regionBinding,
    });
    render(
      <SoloDraft
        session={test.session}
        scope="test"
        region={REGION}
        onStarted={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "New chat" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "draft location is unavailable",
    );
    expect(screen.getByRole("button", { name: "Chat settings" })).toBeEnabled();
    await userEvent.setup().type(screen.getByRole("textbox"), "Still editable");
    expect(screen.getByRole("textbox")).toHaveTextContent("Still editable");
  },
);

const startOptions = (test: ReturnType<typeof setup>) =>
  (test.channelWrites.start.mock.calls[0] as unknown[] | undefined)?.[6];
it.each([false, true])(
  "prepares a region start before creating the chat or sending (explicit context=%s)",
  async (explicit) => {
    // Include an agent from workspace defaults as well as the addressed agent.
    const test = await projectSetup(["b".repeat(64)]);
    const draft = explicit
      ? { key: "item:42", context: { item: "42" } }
      : undefined;
    const prepareStart = vi.fn<NonNullable<SoloRegionSource["prepareStart"]>>(
      (binding, input) => {
        expect(binding).toEqual(regionBinding);
        expect(input).toEqual({
          channelId: expect.any(String),
          members: ["a".repeat(64), "b".repeat(64)],
          start: {
            workspace: "work",
            draft: draft ?? {
              context: { saved: { region: REGION, workspace: "work" } },
            },
          },
        });
        expect(readView("test", regionStartKey(input.channelId), null)).toEqual(
          {
            region: REGION,
            workspace: "work",
            ...(draft ? { draft } : {}),
          },
        );
        expect(test.channelWrites.start).not.toHaveBeenCalled();
        expect(test.channelWrites.create).not.toHaveBeenCalled();
        expect(test.messages.send).not.toHaveBeenCalled();
      },
    );
    regionNavigation.set({ source: { prepareStart }, binding: regionBinding });
    writeView(
      "test",
      `${regionDraftKey(REGION, "work", draft?.key)}:new-draft`,
      taggedDraft("Plan the launch"),
    );
    render(
      <SoloDraft
        session={test.session}
        scope="test"
        projectId="work"
        region={REGION}
        {...(draft ? { draft } : {})}
        onStarted={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeEnabled(),
    );
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(test.messages.send).toHaveBeenCalledOnce());
    expect(prepareStart).toHaveBeenCalledOnce();
    expect(prepareStart.mock.results[0]?.type).toBe("return");
    expect(test.channelWrites.start.mock.calls[0]?.[0]).toBe(
      prepareStart.mock.calls[0]?.[1].channelId,
    );
    expect(test.channelWrites.start.mock.calls[0]?.[2]).toEqual(
      prepareStart.mock.calls[0]?.[1].members,
    );
    expect(startOptions(test)).toMatchObject({
      admins: ["a".repeat(64), "b".repeat(64)],
    });
    expect(test.messages.send.mock.calls[0]?.[0]).toBe(
      prepareStart.mock.calls[0]?.[1].channelId,
    );
  },
);

function preparingRegionDraft() {
  const test = setup();
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const pending = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  const prepareStart = vi.fn<NonNullable<SoloRegionSource["prepareStart"]>>(
    () => pending,
  );
  const source = { prepareStart };
  regionNavigation.set({ source, binding: regionBinding });
  writeView(
    "test",
    `${regionDraftKey(REGION)}:new-draft`,
    taggedDraft("Plan the launch"),
  );
  const view = render(
    <SoloDraft
      session={test.session}
      scope="test"
      region={REGION}
      onStarted={vi.fn()}
    />,
  );
  return { ...test, source, prepareStart, resolve, reject, view };
}

it("awaits asynchronous region preparation before creating or sending", async () => {
  const test = preparingRegionDraft();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled(),
  );
  vi.useFakeTimers();
  try {
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Send message" })),
    );
    expect(test.prepareStart).toHaveBeenCalledOnce();
    expect(test.channelWrites.start).not.toHaveBeenCalled();
    expect(test.messages.send).not.toHaveBeenCalled();
    // A second Send while preparation is pending cannot duplicate the start.
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Send message" })),
    );
    expect(test.prepareStart).toHaveBeenCalledOnce();
    await act(async () => test.resolve());
    expect(test.channelWrites.start).toHaveBeenCalledOnce();
    expect(test.messages.send).toHaveBeenCalledOnce();
  } finally {
    test.resolve();
    vi.useRealTimers();
  }
});

it.each(["throw", "reject", "timeout"] as const)(
  "warns and sends anyway when region preparation fails: %s",
  async (failure) => {
    const test = preparingRegionDraft();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeEnabled(),
    );
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    if (failure === "throw")
      test.prepareStart.mockImplementation(() => {
        throw new Error("setup failed");
      });
    vi.useFakeTimers();
    try {
      await act(async () =>
        fireEvent.click(screen.getByRole("button", { name: "Send message" })),
      );
      expect(test.prepareStart).toHaveBeenCalledOnce();
      if (failure !== "throw") {
        expect(test.channelWrites.start).not.toHaveBeenCalled();
        expect(test.messages.send).not.toHaveBeenCalled();
        if (failure === "reject") {
          await act(async () => test.reject(new Error("setup failed")));
        } else {
          await act(async () => vi.advanceTimersByTimeAsync(2_999));
          expect(test.channelWrites.start).not.toHaveBeenCalled();
          expect(test.messages.send).not.toHaveBeenCalled();
          await act(async () => vi.advanceTimersByTimeAsync(1));
        }
      }
      expect(test.channelWrites.start).toHaveBeenCalledOnce();
      expect(test.messages.send).toHaveBeenCalledOnce();
      expect(warning).toHaveBeenCalledWith(
        "Solo region could not prepare its chat",
        expect.any(Error),
      );
      // A late rejection remains observed, and cannot send a second message.
      if (failure === "timeout")
        await act(async () => test.reject(new Error("late failure")));
      expect(test.messages.send).toHaveBeenCalledOnce();
    } finally {
      test.resolve();
      vi.useRealTimers();
      warning.mockRestore();
    }
  },
);

it.each(["source stops", "draft unmounts"])(
  "does not create a chat when %s during preparation",
  async (change) => {
    const test = preparingRegionDraft();
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(test.prepareStart).toHaveBeenCalledOnce();
    const id = test.prepareStart.mock.calls[0]?.[1]?.channelId;
    assert(id);
    if (change === "source stops") act(() => regionNavigation.set(undefined));
    else test.view.unmount();
    await act(async () => test.resolve());
    expect(test.channelWrites.start).not.toHaveBeenCalled();
    expect(test.messages.send).not.toHaveBeenCalled();
    expect(readView("test", regionStartKey(id), null)).toBeNull();
  },
);

it.each(["source", "binding"])(
  "keeps the draft when its %s is replaced during preparation",
  async (replacement) => {
    const test = preparingRegionDraft();
    const replacementPrepare = vi.fn();
    try {
      await userEvent.click(
        screen.getByRole("button", { name: "Send message" }),
      );
      expect(test.prepareStart).toHaveBeenCalledOnce();
      const id = test.prepareStart.mock.calls[0]?.[1]?.channelId;
      assert(id);
      act(() =>
        regionNavigation.set({
          source:
            replacement === "source"
              ? { prepareStart: replacementPrepare }
              : test.source,
          binding:
            replacement === "binding"
              ? { ...regionBinding, incarnation: 2 }
              : regionBinding,
        }),
      );
      await act(async () => test.resolve());
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "This chat's plugin is unavailable. Your draft is saved.",
      );
      expect(test.channelWrites.start).not.toHaveBeenCalled();
      expect(test.channelWrites.create).not.toHaveBeenCalled();
      expect(test.messages.send).not.toHaveBeenCalled();
      expect(replacementPrepare).not.toHaveBeenCalled();
      expect(readView("test", regionStartKey(id), null)).toBeNull();
      expect(screen.getByRole("textbox")).toHaveTextContent("Plan the launch");
    } finally {
      test.resolve();
    }
  },
);

it("a region's New chat starts a labeled chat its source can find, without filing it", async () => {
  const test = await projectSetup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  regionNavigation.set({ source: {}, binding: regionBinding });
  const key = regionDraftKey(REGION, "work");
  writeView("test", `${key}:new-draft`, taggedDraft("Plan the launch"));
  render(
    <SoloDraft
      session={test.session}
      scope="test"
      projectId="work"
      region={REGION}
      onStarted={onStarted}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const id = test.channelWrites.create.mock.calls[0]?.[0] ?? "";
  // Unguarded, so the Outbox replays it after a restart like any New chat.
  expect(startOptions(test)).toEqual({
    admins: ["a".repeat(64)],
    labels: [REGION],
  });
  expect(readView("test", regionStartKey(id), null)).toEqual({
    region: REGION,
    workspace: "work",
  });
  expect(test.assign).not.toHaveBeenCalled();
  expect(test.messages.send).toHaveBeenCalledWith(
    id,
    taggedDraft("Plan the launch").text,
    ["a".repeat(64)],
  );
  expect(readView("test", `${key}:new-draft`, null)).toBe("");
  // An ordinary New chat keeps its own draft and its unlabeled start.
  expect(readView("test", "solo:project:work:new-draft", null)).toBeNull();
});
it("keeps keyed region drafts separate across remount, workspace edits and a refused start", async () => {
  const test = await projectSetup(),
    user = userEvent.setup();
  const onStarted = vi.fn(),
    onFailed = vi.fn();
  const modelAgents = soloModelAgents();
  Object.assign(test.session, {
    attachments: { uploadForNewChat: vi.fn(async () => notes) },
  });
  regionNavigation.set({ source: {}, binding: regionBinding });
  const draft = { key: "item:42", context: { item: "42" } };
  const key = regionDraftKey(REGION, "work", draft.key);
  const otherKey = regionDraftKey(REGION, "work", "item:43");
  const picks = {
    ["a".repeat(64)]: { model: "deep", effort: "high", type: "test/agent" },
  };
  writeView("test", `${key}:new-draft`, taggedDraft("First intent"));
  writeView("test", `${key}:settings`, { name: "First title", named: true });
  writeView("test", `solo:model-picks:${key}:new-draft`, picks);
  writeView("test", `${otherKey}:new-draft`, taggedDraft("Other intent"));
  const view = (data = draft) => (
    <AgentsContext.Provider value={modelAgents}>
      <SoloDraft
        session={test.session}
        scope="test"
        projectId="work"
        region={REGION}
        draft={data}
        onStarted={onStarted}
        onFailed={onFailed}
      />
    </AgentsContext.Provider>
  );
  const first = render(view());
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  await user.click(screen.getByRole("button", { name: "Workspace: Work" }));
  await user.click(await screen.findByRole("menuitemradio", { name: "Other" }));
  first.unmount();
  const second = render(view({ key: "item:43", context: { item: "43" } }));
  expect(screen.getByRole("textbox")).toHaveTextContent("Other intent");
  expect(screen.queryByRole("button", { name: "Remove notes.txt" })).toBeNull();
  second.unmount();
  render(view());
  expect(screen.getByRole("textbox")).toHaveTextContent("First intent");
  expect(
    screen.getByRole("button", { name: "Remove notes.txt" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Workspace: Other" }),
  ).toBeVisible();
  const refuse = refusedStart(test);
  const start = test.channelWrites.start.getMockImplementation();
  assert(start);
  test.channelWrites.start.mockImplementationOnce((...args) => {
    expect(readView("test", regionStartKey(args[0]), null)).toEqual({
      region: REGION,
      workspace: "other",
      draft,
    });
    expect(test.messages.send).not.toHaveBeenCalled();
    return start(...args);
  });
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  expect(test.channelWrites.create.mock.calls[0]?.[1]).toBe("First title");
  expect(test.messages.send.mock.calls[0]?.at(-1)).toEqual({
    ["a".repeat(64)]: { model: "deep", effort: "high" },
  });
  await refuse();
  await waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
  const id = test.channelWrites.create.mock.calls[0]?.[0] ?? "";
  expect(readView("test", regionStartKey(id), null)).toBeNull();
  expect(screen.getByRole("textbox")).toHaveTextContent("First intent");
  expect(
    screen.getByRole("button", { name: "Remove notes.txt" }),
  ).toBeVisible();
  expect(readView("test", `solo:model-picks:${key}:new-draft`, null)).toEqual(
    picks,
  );
  expect(readView("test", `${otherKey}:new-draft`, null)).toEqual(
    taggedDraft("Other intent"),
  );
  test.channelWrites.ready = Promise.resolve();
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(2));
  const retry = test.channelWrites.create.mock.calls[1]?.[0] ?? "";
  expect(readView("test", regionStartKey(retry), null)).toEqual({
    region: REGION,
    workspace: "other",
    draft,
  });
  expect(test.messages.send.mock.calls[1]?.at(-1)).toEqual({
    ["a".repeat(64)]: { model: "deep", effort: "high" },
  });
});

it("a region draft whose link can't be saved starts nothing and keeps its prompt and files", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  Object.assign(test.session, {
    attachments: { uploadForNewChat: vi.fn(async () => notes) },
  });
  regionNavigation.set({ source: {}, binding: regionBinding });
  const key = regionDraftKey(REGION);
  writeView("test", `${key}:new-draft`, taggedDraft("Plan the launch"));
  render(
    <SoloDraft
      session={test.session}
      scope="test"
      region={REGION}
      onStarted={onStarted}
    />,
  );
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  const setItem = Storage.prototype.setItem;
  const writes = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, name, value) {
      if (name.includes("solo-region-start:")) throw new Error("Storage full");
      setItem.call(this, name, value);
    });
  try {
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This chat couldn't be saved on this device. Your draft is kept.",
    );
  } finally {
    writes.mockRestore();
  }
  expect(test.channelWrites.start).not.toHaveBeenCalled();
  expect(test.messages.send).not.toHaveBeenCalled();
  expect(onStarted).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox")).toHaveTextContent("Plan the launch");
  expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeTruthy();
  // Sending again, once storage recovers, starts it.
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  expect(test.channelWrites.start).toHaveBeenCalledOnce();
});
it("a region draft can only address agents its source accepts", async () => {
  const test = setup(),
    user = userEvent.setup();
  const draftAgent = vi.fn(
    (_binding: unknown, pubkey: string) => pubkey !== "a".repeat(64),
  );
  regionNavigation.set({ source: { draftAgent }, binding: regionBinding });
  writeView(
    "test",
    `${regionDraftKey(REGION)}:new-draft`,
    taggedDraft("Plan the launch"),
  );
  render(
    <SoloDraft
      session={test.session}
      scope="test"
      region={REGION}
      onStarted={vi.fn()}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This chat's plugin can't use one of these agents. Choose another agent.",
  );
  expect(draftAgent).toHaveBeenCalledWith(regionBinding, "a".repeat(64));
  expect(test.channelWrites.start).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox")).toHaveTextContent("Plan the launch");
});
it("a region draft whose source stops while its files upload keeps the draft and can't send", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  let finish = (_value: typeof notes) => {};
  const uploadForNewChat = vi.fn(
    () =>
      new Promise<typeof notes>((resolve) => {
        finish = resolve;
      }),
  );
  Object.assign(test.session, { attachments: { uploadForNewChat } });
  regionNavigation.set({ source: {}, binding: regionBinding });
  writeView(
    "test",
    `${regionDraftKey(REGION)}:new-draft`,
    taggedDraft("Plan the launch"),
  );
  render(
    <SoloDraft
      session={test.session}
      scope="test"
      region={REGION}
      onStarted={onStarted}
    />,
  );
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  await waitFor(() => expect(uploadForNewChat).toHaveBeenCalledOnce());
  await user.click(screen.getByRole("button", { name: "Send message" }));
  // The source stops while Send waits for the upload.
  act(() => regionNavigation.set(undefined));
  await act(async () => finish(notes));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This chat's plugin is unavailable. Your draft is saved.",
  );
  expect(
    screen
      .getAllByRole("status")
      .some((status) =>
        status.textContent?.includes(
          "This chat's plugin is unavailable. Your draft is saved.",
        ),
      ),
  ).toBe(true);
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  expect(test.channelWrites.start).not.toHaveBeenCalled();
  expect(onStarted).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox")).toHaveTextContent("Plan the launch");
  expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeTruthy();
});
it("a refused region start forgets its link and gives its prompt and files back to the region's draft", async () => {
  const test = setup(),
    onStarted = vi.fn(),
    onFailed = vi.fn(),
    user = userEvent.setup();
  Object.assign(test.session, {
    attachments: { uploadForNewChat: vi.fn(async () => notes) },
  });
  const refuse = refusedStart(test);
  regionNavigation.set({ source: {}, binding: regionBinding });
  const key = regionDraftKey(REGION);
  writeView("test", `${key}:new-draft`, taggedDraft("Plan the launch"));
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      region={REGION}
      onStarted={onStarted}
      onFailed={onFailed}
    />
  );
  const first = render(view());
  await user.upload(
    screen.getByLabelText("Choose attachments"),
    new File(["notes"], "notes.txt", { type: "text/plain" }),
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const id = test.channelWrites.create.mock.calls[0]?.[0] ?? "";
  expect(readView("test", regionStartKey(id), null)).not.toBeNull();
  first.unmount();
  render(view());
  await refuse();
  await waitFor(() => expect(onFailed).toHaveBeenCalledOnce());
  expect(readView("test", regionStartKey(id), null)).toBeNull();
  expect(screen.getByRole("textbox")).toHaveTextContent("Plan the launch");
  expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeTruthy();
  expect(readView("test", "solo:new-draft", null)).toBeNull();
});
it("retains an old region route unchanged through Send and a workspace change", async () => {
  const test = await projectSetup(),
    onStarted = vi.fn(),
    user = userEvent.setup();
  regionNavigation.set({ source: {}, binding: regionBinding });
  const key = regionDraftKey(REGION, "work");
  const saved = {
    kind: "solo-draft",
    region: REGION,
    project: "work",
    mode: "example",
  };
  const draft = soloDraft(saved)?.draft;
  const view = () => (
    <SoloDraft
      session={test.session}
      scope="test"
      projectId="work"
      region={REGION}
      draft={draft}
      onStarted={onStarted}
    />
  );
  writeView("test", `${key}:new-draft`, taggedDraft("Plan the launch"));
  const first = render(view());
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
  const firstChat = test.channelWrites.create.mock.calls[0]?.[0] ?? "";
  expect(readView("test", regionStartKey(firstChat), null)).toEqual({
    region: REGION,
    workspace: "work",
    draft: { context: { saved } },
  });
  first.unmount();
  writeView("test", `${key}:new-draft`, taggedDraft("Just a task"));
  render(view());
  await user.click(screen.getByRole("button", { name: "Workspace: Work" }));
  await user.click(await screen.findByRole("menuitemradio", { name: "Other" }));
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(2));
  const task = test.channelWrites.create.mock.calls[1]?.[0] ?? "";
  expect(readView("test", regionStartKey(task), null)).toEqual({
    region: REGION,
    workspace: "other",
    draft: { context: { saved } },
  });
});
it("starts a New chat from a saved folder chip and signs the chip into its first message", async () => {
  const f = setup(),
    started = vi.fn();
  const chip = { kind: "folder", id: "/repo", label: "@repo" };
  // The relay writer reads the chips the draft is signing as it sends.
  let signed: string[][] = [];
  f.messages.send.mockImplementation((_to, content) => {
    signed = signedMessageTokenTags(content);
    return "e".repeat(64);
  });
  const own = projectComposerDocument(
    readComposerDocument(mentionDraft(taggedDraft("Fix ")), []),
  ).draft;
  const doc = own.document?.content as {
    content: { content: unknown[] }[];
  };
  const [paragraph] = doc.content;
  assert.exists(paragraph);
  writeView("test", "solo:new-draft", {
    ...own,
    document: {
      version: 1,
      content: {
        ...doc,
        content: [
          {
            ...paragraph,
            content: [
              ...paragraph.content,
              { type: "token", attrs: { source: "/repo", semantic: chip } },
            ],
          },
        ],
      },
    },
  });
  render(<SoloDraft session={f.session} scope="test" onStarted={started} />);
  expect(screen.getByRole("img", { name: "Folder @repo" })).toBeVisible();
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  expect(f.messages.send.mock.calls[0]?.[1]).toBe("@Member agent Fix /repo");
  expect(signed).toEqual([
    [MESSAGE_TOKENS_TAG, JSON.stringify([chip])],
    [
      MESSAGE_TOKENS_TEXT_TAG,
      tokensTextDigest(f.messages.send.mock.calls.at(-1)?.[1] ?? ""),
    ],
  ]);
});

it("shares the ordinary draft with an embedded editor and waits for confirmation", async () => {
  const t = setup(),
    user = userEvent.setup(),
    created = vi.fn();
  let confirm!: () => void;
  t.channelWrites.ready = new Promise<void>((resolve) => {
    confirm = resolve;
  });
  writeView("test", "solo:new-draft", taggedDraft("Saved prompt"));
  const native = render(
    <SoloDraft session={t.session} scope="test" onStarted={() => {}} />,
  );
  await user.type(screen.getByRole("textbox"), " continued");
  native.unmount();
  const controller = new AbortController();
  const visit = {
    entryId: "fixture",
    signal: controller.signal,
    focus: "preserve",
    passThrough: () => () => {},
    forSession: () => visit,
  } as unknown as import("../navigation/service").PageNavigation;
  const connection = {
    session: t.session,
    scope: "test",
    viewer: t.session.viewer,
    generation: 1,
    status: "ready",
  } as const;
  const relay = {
    snapshot: () => connection,
    subscribe: () => () => {},
  } as unknown as import("../relay/service").RelayData;
  const snapshot = {
    entry: { id: "fixture" },
  } as import("../navigation/controller").NavigationSnapshot;
  const navigation = {
    snapshot: () => snapshot,
    subscribe: () => () => {},
  } as unknown as import("../navigation/controller").Navigation;
  const { EmbeddedNewChat } = await import("./EmbeddedNewChat");
  render(
    <EmbeddedNewChat
      visit={visit}
      relay={relay}
      navigation={navigation}
      extensions={withPill}
      onCreated={created}
    />,
  );
  expect(screen.getByRole("textbox")).toHaveTextContent("Saved prompt");
  expect(screen.getByRole("textbox")).toHaveTextContent("continued");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(t.channelWrites.start).toHaveBeenCalledOnce());
  expect(t.messages.send).toHaveBeenCalledOnce();
  expect(created).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  await act(async () => confirm());
  await waitFor(() => expect(created).toHaveBeenCalledOnce());
  expect(created).toHaveBeenCalledWith({
    channelId: t.channelWrites.create.mock.calls[0]?.[0],
  });
});

function embeddedFixture(t: ReturnType<typeof setup>) {
  const controller = new AbortController();
  const visit = {
    entryId: "fixture",
    signal: controller.signal,
    focus: "preserve",
    passThrough: () => () => {},
    forSession: () => visit,
  } as unknown as import("../navigation/service").PageNavigation;
  const connection = {
    session: t.session,
    scope: "test",
    viewer: t.session.viewer,
    generation: 1,
    status: "ready",
  } as const;
  const relay = {
    snapshot: () => connection,
    subscribe: () => () => {},
  } as unknown as import("../relay/service").RelayData;
  const snapshot = {
    entry: { id: "fixture" },
  } as import("../navigation/controller").NavigationSnapshot;
  const navigation = {
    snapshot: () => snapshot,
    subscribe: () => () => {},
  } as unknown as import("../navigation/controller").Navigation;
  return { controller, visit, relay, navigation };
}

it("does not create when an embedded visit ends during preparation", async () => {
  const t = setup(),
    user = userEvent.setup(),
    fixture = embeddedFixture(t);
  let finish!: (value: Set<string>) => void;
  vi.mocked(ownedSoloAgents).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  writeView("test", "solo:new-draft", taggedDraft("Keep this"));
  const { EmbeddedNewChat } = await import("./EmbeddedNewChat");
  render(
    <EmbeddedNewChat {...fixture} extensions={withPill} onCreated={vi.fn()} />,
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(finish).toBeDefined());
  fixture.controller.abort();
  await act(async () => finish(new Set()));
  expect(t.channelWrites.start).not.toHaveBeenCalled();
  expect(readView("test", "solo:new-draft", null)).toMatchObject({
    text: expect.stringContaining("Keep this"),
  });
});

it("retries a refused embedded start with the selected agent and a fresh chat ID", async () => {
  const t = setup(),
    user = userEvent.setup(),
    fixture = embeddedFixture(t),
    created = vi.fn();
  const refuse = refusedStart(t);
  writeView("test", "solo:new-draft", "Try again");
  const { EmbeddedNewChat } = await import("./EmbeddedNewChat");
  render(
    <EmbeddedNewChat
      {...fixture}
      initialAgentPubkey={"a".repeat(64)}
      extensions={withPill}
      onCreated={created}
    />,
  );
  expect(sendingTo("Member agent")).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Send to Outside agent" }),
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(t.channelWrites.start).toHaveBeenCalledOnce());
  const first = t.channelWrites.create.mock.calls[0]?.[0];
  await refuse();
  await waitFor(() =>
    expect(screen.getByRole("textbox")).toHaveTextContent("Try again"),
  );
  t.channelWrites.ready = Promise.resolve();
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(created).toHaveBeenCalledOnce());
  expect(t.channelWrites.create).toHaveBeenCalledTimes(2);
  const retry = t.channelWrites.create.mock.calls[1]?.[0];
  expect(retry).not.toBe(first);
  expect(t.messages.send).toHaveBeenCalledTimes(2);
  expect(t.messages.send).toHaveBeenLastCalledWith(retry, "Try again", [
    "b".repeat(64),
  ]);
});

it("only mounts one ordinary editor for a slot and transfers its saved draft", async () => {
  const t = setup(),
    user = userEvent.setup();
  const first = render(
    <SoloDraft session={t.session} scope="test" onStarted={() => {}} />,
  );
  await user.type(screen.getByRole("textbox"), "Shared work");
  render(<SoloDraft session={t.session} scope="test" onStarted={() => {}} />);
  expect(screen.getAllByRole("textbox")).toHaveLength(1);
  expect(
    screen.getByText("Waiting for the other New chat editor to close."),
  ).toBeInTheDocument();
  first.unmount();
  await waitFor(() =>
    expect(screen.getByRole("textbox")).toHaveTextContent("Shared work"),
  );
});

it("does not deliver a covered confirmation into a different relay session", async () => {
  const t = setup(),
    user = userEvent.setup(),
    created = vi.fn();
  let confirm!: () => void;
  t.channelWrites.ready = new Promise<void>((resolve) => {
    confirm = resolve;
  });
  writeView("test", "solo:new-draft", taggedDraft("Old community"));
  const controller = new AbortController();
  const visit = {
    entryId: "fixture",
    signal: controller.signal,
    focus: "preserve",
    passThrough: () => () => {},
    forSession: () => visit,
  } as unknown as import("../navigation/service").PageNavigation;
  let connection = {
    session: t.session,
    scope: "test",
    viewer: t.session.viewer,
    generation: 1,
    status: "ready",
  } as import("../relay/service").RelaySnapshot;
  let navState = {
    entry: { id: "fixture" },
  } as import("../navigation/controller").NavigationSnapshot;
  const relayListeners = new Set<() => void>(),
    navigationListeners = new Set<() => void>();
  const relay = {
    snapshot: () => connection,
    subscribe: (f: () => void) => {
      relayListeners.add(f);
      return () => relayListeners.delete(f);
    },
  } as unknown as import("../relay/service").RelayData;
  const navigation = {
    snapshot: () => navState,
    subscribe: (f: () => void) => {
      navigationListeners.add(f);
      return () => navigationListeners.delete(f);
    },
  } as unknown as import("../navigation/controller").Navigation;
  const { EmbeddedNewChat } = await import("./EmbeddedNewChat");
  render(
    <EmbeddedNewChat
      visit={visit}
      relay={relay}
      navigation={navigation}
      extensions={withPill}
      onCreated={created}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(t.channelWrites.start).toHaveBeenCalledOnce());
  await act(async () => {
    navState = {
      entry: { id: "settings" },
    } as import("../navigation/controller").NavigationSnapshot;
    for (const f of navigationListeners) f();
    confirm();
  });
  expect(created).not.toHaveBeenCalled();
  await act(async () => {
    connection = { ...connection, generation: 2, scope: "other" };
    for (const f of relayListeners) f();
    navState = {
      entry: { id: "fixture" },
    } as import("../navigation/controller").NavigationSnapshot;
    for (const f of navigationListeners) f();
  });
  expect(created).not.toHaveBeenCalled();
});

function embeddedVisits(t: ReturnType<typeof setup>) {
  const connection = {
    session: t.session,
    scope: "test",
    viewer: t.session.viewer,
    generation: 1,
    status: "ready",
  } as const;
  const relay = {
    snapshot: () => connection,
    subscribe: () => () => {},
  } as unknown as import("../relay/service").RelayData;
  let state = {
    entry: { id: "one" },
  } as import("../navigation/controller").NavigationSnapshot;
  const listeners = new Set<() => void>();
  const navigation = {
    snapshot: () => state,
    subscribe: (f: () => void) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
  } as unknown as import("../navigation/controller").Navigation;
  const makeVisit = (entryId: string) => {
    const controller = new AbortController();
    const visit = {
      entryId,
      signal: controller.signal,
      focus: "preserve",
      passThrough: () => () => {},
      forSession: () => visit,
    } as unknown as import("../navigation/service").PageNavigation;
    return { visit, controller };
  };
  return {
    relay,
    navigation,
    makeVisit,
    show(id: string) {
      state = {
        entry: { id },
      } as import("../navigation/controller").NavigationSnapshot;
      for (const f of listeners) f();
    },
  };
}

it("opens a fresh editor on a new visit while the previous create is pending", async () => {
  const t = setup(),
    user = userEvent.setup(),
    h = embeddedVisits(t),
    first = h.makeVisit("one"),
    second = h.makeVisit("two"),
    created = vi.fn();
  let confirm!: () => void;
  t.channelWrites.ready = new Promise<void>((resolve) => {
    confirm = resolve;
  });
  writeView("test", "solo:new-draft", taggedDraft("First"));
  const { EmbeddedNewChat } = await import("./EmbeddedNewChat");
  const view = (visit: typeof first.visit) => (
    <EmbeddedNewChat
      visit={visit}
      relay={h.relay}
      navigation={h.navigation}
      extensions={withPill}
      onCreated={created}
    />
  );
  const rendered = render(view(first.visit));
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() =>
    expect(screen.getByText("Starting chat…")).toBeInTheDocument(),
  );
  await act(async () => {
    first.controller.abort();
    h.show("two");
    rendered.rerender(view(second.visit));
  });
  expect(screen.queryByText("Starting chat…")).toBeNull();
  await user.type(screen.getByRole("textbox"), "Second draft");
  await act(async () => confirm());
  expect(screen.getByRole("textbox")).toHaveTextContent("Second draft");
  expect(created).not.toHaveBeenCalled();
  expect(t.channelWrites.start).toHaveBeenCalledOnce();
});

it("delivers a confirmation after Settings only to its originating visit", async () => {
  const t = setup(),
    user = userEvent.setup(),
    h = embeddedVisits(t),
    first = h.makeVisit("one"),
    created = vi.fn();
  let confirm!: () => void;
  t.channelWrites.ready = new Promise<void>((resolve) => {
    confirm = resolve;
  });
  writeView("test", "solo:new-draft", taggedDraft("First"));
  const { EmbeddedNewChat } = await import("./EmbeddedNewChat");
  render(
    <EmbeddedNewChat
      visit={first.visit}
      relay={h.relay}
      navigation={h.navigation}
      extensions={withPill}
      onCreated={created}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() =>
    expect(screen.getByText("Starting chat…")).toBeInTheDocument(),
  );
  await act(async () => {
    h.show("settings");
    confirm();
  });
  expect(created).not.toHaveBeenCalled();
  await act(async () => h.show("one"));
  await waitFor(() => expect(created).toHaveBeenCalledOnce());
  expect(created).toHaveBeenCalledWith({
    channelId: t.channelWrites.create.mock.calls[0]?.[0],
  });
});

it("drops a confirmation held behind Settings when a different visit opens", async () => {
  const t = setup(),
    user = userEvent.setup(),
    h = embeddedVisits(t),
    first = h.makeVisit("one"),
    second = h.makeVisit("two"),
    created = vi.fn();
  let confirm!: () => void;
  t.channelWrites.ready = new Promise<void>((resolve) => {
    confirm = resolve;
  });
  writeView("test", "solo:new-draft", taggedDraft("First"));
  const { EmbeddedNewChat } = await import("./EmbeddedNewChat");
  const view = (visit: typeof first.visit) => (
    <EmbeddedNewChat
      visit={visit}
      relay={h.relay}
      navigation={h.navigation}
      extensions={withPill}
      onCreated={created}
    />
  );
  const rendered = render(view(first.visit));
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() =>
    expect(screen.getByText("Starting chat…")).toBeInTheDocument(),
  );
  await act(async () => {
    h.show("settings");
    confirm();
  });
  await act(async () => {
    first.controller.abort();
    h.show("two");
    rendered.rerender(view(second.visit));
  });
  expect(created).not.toHaveBeenCalled();
  expect(screen.queryByText("Starting chat…")).toBeNull();
});
