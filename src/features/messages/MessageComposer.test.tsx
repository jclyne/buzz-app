// @vitest-environment jsdom
import { createNavigationController } from "../navigation/controller";
import { createMemoryHistory } from "../navigation/history";
import { createShortcutBindings } from "../shortcuts/preferences";
import { ShortcutsService } from "../shortcuts/service";
import { registerNavigationShortcuts } from "../../app/shortcuts";
import {
  MESSAGE_TOKENS_TAG,
  MESSAGE_TOKENS_TEXT_TAG,
  messageTokenTags,
  signedMessageTokenTags,
  tokensTextDigest,
} from "./message-tokens";
import { Context } from "@deepseek-ai/cordis";
import { PluginRuntime } from "../../plugins/runtime";
import { ConversationService } from "../conversation/service";
import * as emojiPlugin from "../../bundled/emoji";
import { File as NodeFile } from "node:buffer";
import { createMemberAdditions } from "../channel-members/operations";
import { addChannelMember } from "../channel-members/members";
import "@testing-library/jest-dom/vitest";
import { mentionHistory } from "./mention-history";
import {
  composerDOMFixture,
  longMentionDraft,
  longRichDraft,
  pasteRichDraft,
  placeholderPeople,
  typedDraft,
} from "./composer-testing";
import { bindNames } from "../identity-names/service";
import { createAgentDirectory } from "../identity-names/testing";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  type ComponentType,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { createRecovery, RECOVERY_NOTICE_DELAY_MS } from "../relay/recovery";
import type { Contribution } from "../../plugins/contributions";
import type {
  ComposerAccessory,
  ComposerAccessoryProps,
  ComposerCompletion,
  ComposerCompletionProps,
  ComposerTool,
  ComposerToolProps,
  CompletionPending,
  CompletionResolution,
  CompletionResult,
  ComposerAnnotator,
  ComposerAnnotatorProps,
  ComposerDefault,
  InlineRenderer,
  LinkPreviewRenderer,
} from "../conversation/contracts";
import { MENTION_RESOLVE_TIMEOUT_MS } from "../conversation/completion";
import { bundledContribution } from "../../plugins/provenance";
import { mentionQuery } from "../../bundled/mentions/mention-query";
import { MentionCompletion } from "../../bundled/mentions/MentionCompletion";
import { MentionPicker } from "../../bundled/mentions/MentionPicker";
import type { MentionRecipient } from "./mention-draft";
import type { AgentLibrarySnapshot } from "../agents/library";
import { createAgentChoices } from "../agents/choices";
import type { LocalAgents } from "../agents/local";
import { localAgentsFixture } from "../agents/local-testing";
import { UploadError, UPLOAD_FAILURES } from "../relay/attachments";
import { requestScheduledEdit } from "./ScheduleSend";
import { ToastProvider } from "../../shared/design-system/ui/Toast";
import type { Outbox, OutgoingEvent } from "../relay/outbox";
import { createMessages } from "../relay/messages";
import { ClaudeProcess } from "../../bundled/claude-code/claude";
import { fakeSpawn } from "../../bundled/claude-code/claude-testing";
import { ConversationPresentation } from "../conversation/ConversationPresentation";
import { AgentsContext } from "../agents/react";
import type { Agents, Models } from "../agents/service";
import { ONLY_AGENTS_JOIN } from "../relay/direct-message-policy";
import { SETTLE_MS } from "./ComposerLinkPreviews";
import { MessageComposer, type MessageComposerProps } from "./MessageComposer";
import { unsavedEditsHeld } from "./unsaved-edits";
import { FixedDirectMessage } from "./mention-admission";
import { ThreadPanel } from "./ThreadPanel";
import {
  ClaimMainDraft,
  HeldReplies,
  MainComposer,
  ReplyHold,
  StillHeld,
  useReplyHold,
} from "./reply-hold";
import { publishOutgoing, type OutgoingMessage } from "./outgoing-message";
import { attachmentDraft } from "./attachment-draft";
import { MessageMarkdown } from "./MessageMarkdown";
import { InlineChip } from "../../shared/design-system/ui/InlineChip";
import { MessageEditScope, useMessageEditScope } from "./MessageEditScope";
import { registerMessageList } from "./message-selection";
import { setEditWithUpArrowPreference } from "./edit-key-preference";
import { createRelaySession, type RelaySession } from "../relay/session";
import {
  cachedRoster,
  keypair,
  metadata,
  roster,
  signed,
  threadWindowQuery,
} from "../relay/testing";
import type { EventTemplate } from "nostr-tools";
import { npubEncode } from "nostr-tools/nip19";
import type { RelayEvent } from "../relay/events";
import type {
  ChannelMessage,
  ChannelSummary,
  Profile,
} from "../relay/contracts";
import {
  clearViewScope,
  conflictDraftKey,
  readView,
  subscribeView,
  viewRevision,
  writeView,
} from "../../shared/view-state";
import { clearDraft } from "../drafts-sent/drafts";
import { followupDraft, withHumanMentionSelection } from "./mention-draft";
import { emojiMatches, type CustomEmoji } from "../relay/emoji";
import { CustomEmoji as CustomEmojiImage } from "../../bundled/emoji/CustomEmoji";
import { EmojiCompletion } from "../../bundled/emoji/EmojiCompletion";
import * as emojiSearch from "../../bundled/emoji/emoji-search";
import type { EmojiSnapshot } from "../relay/emoji-directory";
import { emojiQuery } from "../../bundled/emoji/emoji-query";
import type { ComposerInputElement } from "./composer-dom";
import { profileTarget } from "../profiles/target";
import { fromMarkdown } from "mdast-util-from-markdown";
import { setRememberAgentsPreference } from "./mention-preferences";
import * as composerForward from "./ComposerForward";
import * as modelStorage from "./solo-model-picks-storage";
import { forgetSoloModelPicks } from "./solo-model-picks";
import { setSendWithModEnterPreference } from "./send-key-preference";
import { setMarkdownAsTypedPreference } from "./markdown-input-preference";
import { rememberStartedAgent, setDefaultAgent } from "../solo/default-agent";
import { ResourcePicker } from "../../bundled/repos/ResourcePicker";
import { entityHref } from "../repos/routes";
import type { Entity, RepositoryHome } from "../repos/destinations";
import { HELPFUL_HINT_REST_MS } from "../../shared/design-system/ui/hoverIntent";
import { MENTION_END_KEYS } from "./mention-draft";

// Pass-through spies: the real renderers run; tests count chip redraws.
vi.mock("./MessageMarkdown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./MessageMarkdown")>();
  return { ...actual, MessageMarkdown: vi.fn(actual.MessageMarkdown) };
});
vi.mock("../../shared/design-system/ui/InlineChip", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../shared/design-system/ui/InlineChip")
    >();
  return { ...actual, InlineChip: vi.fn(actual.InlineChip) };
});

vi.mock(
  "./solo-model-picks-storage",
  () => import("./solo-model-picks-storage-testing"),
);

composerDOMFixture();

const owners: ReturnType<typeof createRelaySession>[] = [];

const first = { pubkey: "a".repeat(64), name: "Honey" };
const noArchives = Object.freeze({ status: "ready" as const, archived: [] });
const firstArchived = Object.freeze({
  status: "ready" as const,
  archived: [first.pubkey],
});
const second = { pubkey: "b".repeat(64), name: "Honey" };
/** The mounted channel listed as a Solo chat. */
const soloList = {
  status: "ready" as const,
  channels: [
    {
      id: "channel",
      channelType: "solo" as const,
      members: [first.pubkey, second.pubkey],
    },
  ],
};
/** What every send saves for its key; remembered agents are not a draft. */
const emptied = { text: "", recipients: [] };
/** The message the fixture send ("channel-id") started, as ThreadPanel supplies
 * the viewer's latest message in that thread. */
const startedSeed = (mentions: readonly string[]) =>
  editableMessage({ id: "channel-id", mentions });
const resourceOwner = "c".repeat(64);
const resourceRoute = {
  type: "issue",
  owner: resourceOwner,
  dtag: "game",
  id: "d".repeat(64),
} as const;
const resource = { uri: entityHref(resourceRoute), label: "Fix login" };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  forgetSoloModelPicks();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (
        _name: string,
        options: unknown,
        callback?: (lock: unknown) => unknown,
      ) => (callback ? callback({}) : (options as () => unknown)()),
    },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  for (const owner of owners.splice(0)) owner.dispose();
  Reflect.deleteProperty(navigator, "locks");
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

const localAgent = {
  pubkey: "ab".repeat(32),
  name: "Fixture agent",
  relayUrl: "wss://relay.example.test",
  owner: "d".repeat(64),
};

async function choicesLoaded() {
  await waitFor(() =>
    expect(
      screen
        .getByRole("form")
        .querySelector('.buzz-loading-region[aria-busy="true"]'),
    ).toBeNull(),
  );
}

function fillComposer(field: ComposerInputElement, text: string) {
  act(() => {
    field.focus();
    field.value = text;
    field.setSelectionRange(text.length, text.length);
  });
  fireEvent.input(field);
  fireEvent(document, new Event("selectionchange"));
}

/** Saves a typed draft, as a pause in typing does, with focus in the editor. */
function saveInFocus(field: HTMLElement) {
  act(() => {
    field.blur();
    field.focus();
  });
}

// Runs in the layout effect of the composer's next sibling: in the commit
// that mounts the composer, before its passive effects.
let onComposerCommit: (() => void) | undefined;
function ComposerCommit() {
  useLayoutEffect(() => onComposerCommit?.());
  return null;
}
// StrictMode's simulated effect remount aborts a send made in that commit.
let composerStrictMode = true;

function mount(
  options: Partial<MessageComposerProps> = {},
  control?: LocalAgents,
  viewer?: string,
  agents?: Agents,
  task?: ChannelMessage,
) {
  let commands: ComposerToolProps;
  const completionRequests: ComposerCompletionProps["publish"][] = [];
  function Completion({ publish }: ComposerCompletionProps) {
    useLayoutEffect(() => {
      completionRequests.push(publish);
    }, [publish]);
    return null;
  }
  const completionListeners = new Set<() => void>();
  const completion = (revision: string): Contribution<ComposerCompletion> => ({
    id: "delayed",
    key: "test/delayed",
    pluginId: "test",
    revision,
    title: "Delayed",
    match: ({ text, start }) =>
      text.startsWith("!") && start > 0
        ? { start: 0, end: start, query: text.slice(1, start) }
        : null,
    component: Completion,
  });
  let completions: readonly Contribution<ComposerCompletion>[] = [
    completion("1"),
  ];
  function Tool(props: ComposerToolProps) {
    useLayoutEffect(() => {
      commands = props;
    });
    // What a nested composer the tool opens would read.
    const hold = useReplyHold();
    return (
      <>
        <span
          hidden
          data-testid="tool-hold"
          data-held={hold.held}
          data-draft={hold.draftKey}
          data-release={hold.release}
        />
        <button type="button" onClick={() => props.insertMention(first)}>
          First Honey
        </button>
        <button type="button" onClick={() => props.insertMention(second)}>
          Second Honey
        </button>
        {props.audience && (
          // Stands in for the picker's pill: same name, same audience contract.
          <output
            aria-label={`Sending to ${props.audience.recipients
              .map((person) => person.name)
              .join(", ")}. Change agents`}
          />
        )}
      </>
    );
  }
  const tools: readonly Contribution<ComposerTool>[] = [
    {
      id: "fixture",
      key: "test/fixture",
      pluginId: "test",
      revision: "1",
      title: "Fixture tools",
      component: Tool,
    },
  ];
  const emojiListeners = new Set<() => void>();
  let emoji: Pick<EmojiSnapshot, "status" | "entries"> = {
    status: "ready",
    entries: [],
  };
  const outboxListeners = new Set<() => void>();
  let pending: readonly OutgoingEvent[] = [];
  let rows: readonly ChannelMessage[] = [];
  let history: "idle" | "loading" | "ready" = "ready";
  const rowListeners = new Set<() => void>();
  const setPending = (next: readonly OutgoingEvent[]) => {
    pending = next;
    for (const listener of outboxListeners) listener();
  };
  const messages = {
    edit: vi.fn<RelaySession["messages"]["edit"]>((id, content) => {
      setPending([
        {
          event: {
            id: "edit-id",
            kind: 40003,
            pubkey: first.pubkey,
            created_at: 100,
            content,
            tags: [
              ["h", "channel"],
              ["e", id],
            ],
          },
          delivery: "sending",
        },
      ]);
      return "edit-id";
    }),
    unconfirmedReactions: () => [],
    send: vi.fn<RelaySession["messages"]["send"]>(() => "channel-id"),
    reply: vi.fn<RelaySession["messages"]["reply"]>(() => "reply-id"),
  };
  const typing: ReturnType<RelaySession["typing"]["snapshot"]> = [];
  let profiles: ReadonlyMap<string, Profile> = new Map();
  const profileListeners = new Set<() => void>();
  const libraryListeners = new Set<() => void>();
  let library: AgentLibrarySnapshot = {
    status: "ready",
    identities: [],
    definitions: [],
  };
  const channelList = {
    status: "ready" as const,
    channels: [{ id: "channel", members: [first.pubkey, second.pubkey] }],
  };
  const rawSession = {
    // Full-session fixture; the detached editor intentionally omits this capability.
    unread: undefined,
    viewer,
    messages,
    // No DM additions unless a test grants them.
    directMessages: {},
    typing: { snapshot: () => typing, subscribe: () => () => {} },
    profiles: {
      verifiedAuthority: () => undefined,
      verifiedEvidence: () => ({
        authority: undefined,
        checked: new Set<string>(),
      }),
      snapshot: () => profiles,
      subscribe(listener: () => void) {
        profileListeners.add(listener);
        return () => {
          profileListeners.delete(listener);
        };
      },
      ensure: vi.fn(async () => {}),
    },
    agentLibrary: {
      snapshot: () => library,
      subscribe(listener: () => void) {
        libraryListeners.add(listener);
        return () => libraryListeners.delete(listener);
      },
      refresh: vi.fn(async () => {}),
      retain: () => () => {},
    },
    emoji: {
      snapshot: () => emoji,
      subscribe(listener: () => void) {
        emojiListeners.add(listener);
        return () => {
          emojiListeners.delete(listener);
        };
      },
      ensure: vi.fn(() => Promise.resolve()),
      refresh: vi.fn(() => Promise.resolve()),
    },
    media: (url: string) => url,
    outbox: {
      observeSend: () => () => {},
      ready: async () => {},
      recovery: async (key: string) =>
        pending.find((item) => item.recovery?.key === key),
      recover: async (
        _id: string,
        _recovery: unknown,
        consume?: () => void,
      ) => {
        consume?.();
      },
      acknowledge: async () => {},
      observeDismiss: () => () => {},
      supports: () => true,
      snapshot: () => pending,
      subscribe(listener: () => void) {
        outboxListeners.add(listener);
        return () => outboxListeners.delete(listener);
      },
      retry: vi.fn((id: string) =>
        setPending(
          pending.map((item) =>
            item.event.id === id
              ? { ...item, delivery: "sending", error: undefined }
              : item,
          ),
        ),
      ),
    },
    channels: {
      window: () => ({ rows, status: history }),
      subscribeWindow(_id: string, listener: () => void) {
        rowListeners.add(listener);
        return () => rowListeners.delete(listener);
      },
      list: () => channelList,
      subscribeList: () => () => {},
    },
  } as unknown as RelaySession;
  const session = {
    ...rawSession,
    names: bindNames(rawSession, {
      snapshot: () => [createAgentDirectory()],
      subscribe: () => () => {},
    }),
  };
  const onSend = vi.fn();
  const inline: readonly Contribution<InlineRenderer>[] = [
    {
      id: "emoji",
      key: "test/emoji",
      pluginId: "test",
      revision: "1",
      title: "Emoji",
      matches: ({ text, message }) => [
        ...emojiMatches(text, message.emoji ?? []),
      ],
      component: ({ text, content, media }) => {
        const entry = content.message.emoji?.find(
          (entry) => `:${entry.shortcode}:` === text.toLowerCase(),
        );
        return entry ? <CustomEmojiImage emoji={entry} media={media} /> : text;
      },
    },
  ];
  let props: Omit<MessageComposerProps, "session"> & { session: RelaySession } =
    {
      session,
      onSend,
      scope: "scope",
      channelId: "channel",
      channelName: "General",
      extensions: {
        tools: { snapshot: () => tools, subscribe: () => () => {} },
        inline: { snapshot: () => inline, subscribe: () => () => {} },
        completions: {
          snapshot: () => completions,
          subscribe(listener) {
            completionListeners.add(listener);
            return () => completionListeners.delete(listener);
          },
        },
      },
      ...options,
    } as Omit<MessageComposerProps, "session"> & { session: RelaySession };
  const bindChoices = () => {
    const library = props.session.agentLibrary;
    props = {
      ...props,
      session: {
        ...props.session,
        scope: props.scope,
        agentChoices: createAgentChoices({
          scope: props.scope,
          library: { ...library, retain: () => () => {} },
          native: control,
          signal: new AbortController().signal,
        }),
      },
    };
  };
  bindChoices();
  let presented = true;
  let fixed: string | undefined;
  // A page workspace that holds replies, once a test sets it.
  let held: boolean | undefined;
  // Whether the reader has shown this composer is the target's.
  let known = true;
  // A page workspace's composerDefault, once a test sets it.
  let workspaceDefault: string | undefined;
  const holding = (node: ReactNode) =>
    held === undefined && workspaceDefault === undefined ? (
      node
    ) : (
      <ReplyHold
        id="page-task"
        held={!!held}
        target={`${props.channelId}:${props.threadRootId ?? ""}`}
        session={props.session}
        channelId={props.channelId}
        composerDefault={workspaceDefault}
      >
        <HeldReplies>
          <ClaimMainDraft>
            <MainComposer known={known}>{node}</MainComposer>
          </ClaimMainDraft>
        </HeldReplies>
      </ReplyHold>
    );
  const tree = () => (
    <AgentsContext.Provider value={agents}>
      <FixedDirectMessage value={fixed}>
        <ConversationPresentation value={presented}>
          <div hidden={!presented} inert={!presented}>
            {task ? (
              <ThreadPanel
                session={{
                  ...props.session,
                  unread: {
                    subscribe: () => () => {},
                    snapshot: () => undefined,
                    attention: () => ({ unread: false }),
                    threadReadThrough: () => 0,
                  } as unknown as RelaySession["unread"],
                  thread: () => {
                    const snapshot = {
                      status: "ready" as const,
                      root: { ...task, id: props.threadRootId ?? task.id },
                      replies: [],
                      canLoadMore: false,
                      limited: false,
                    };
                    return {
                      snapshot: () => snapshot,
                      subscribe: () => () => {},
                      refresh: async () => {},
                      loadMore: async () => {},
                      dispose: () => {},
                    } as unknown as ReturnType<RelaySession["thread"]>;
                  },
                }}
                scope={props.scope}
                channelId={props.channelId}
                channelName={props.channelName}
                messageId={props.threadRootId ?? task.id}
                subthreadId={props.threadRootId ?? task.id}
                extensions={props.extensions}
                onOpenLink={() => false}
                active
              />
            ) : (
              <>
                {holding(<MessageComposer {...props} />)}
                <ComposerCommit />
              </>
            )}
          </div>
        </ConversationPresentation>
      </FixedDirectMessage>
    </AgentsContext.Provider>
  );
  const view = render(tree(), {
    reactStrictMode: composerStrictMode,
  });
  const input = () =>
    within(view.container).getByRole<ComposerInputElement>("textbox");
  return {
    ...view,
    input,
    messages,
    present(active: boolean) {
      presented = active;
      view.rerender(tree());
    },
    /** Show the DM `id` as Bestie does, with its members fixed. */
    fixDirectMessage(id: string) {
      fixed = id;
      view.rerender(tree());
    },
    /** Holds or releases replies, moving the target in the same render. */
    holdReplies(
      next: boolean,
      target: Partial<Pick<MessageComposerProps, "threadRootId">> = {},
    ) {
      held = next;
      props = { ...props, ...target };
      view.rerender(tree());
    },
    /** Shows the composer as a page workspace's main composer whose
     * `composerDefault` is `pubkey`. */
    setWorkspaceDefault(pubkey: string | undefined) {
      workspaceDefault = pubkey;
      view.rerender(tree());
    },
    /** A fresh composer for the same chat, as after navigating away and back.
     * `seeking` mounts it while the reader still looks for the target. */
    remount(seeking = false) {
      known = !seeking;
      view.rerender(<></>);
      view.rerender(tree());
    },
    setRows(next: readonly ChannelMessage[]) {
      act(() => {
        rows = next;
        for (const listener of rowListeners) listener();
      });
    },
    setHistory(next: typeof history) {
      act(() => {
        history = next;
        for (const listener of rowListeners) listener();
      });
    },
    setDelivery(delivery: OutgoingEvent["delivery"]) {
      act(() =>
        setPending(
          pending.map((item) => ({
            ...item,
            delivery,
            error:
              delivery === "failed" ? "Relay rejected this edit" : undefined,
          })),
        ),
      );
    },
    onSend,
    session: props.session,
    emojiListeners,
    user: userEvent.setup(),
    commands: () => commands,
    extensions: () =>
      props.extensions as NonNullable<MessageComposerProps["extensions"]>,
    completionRequests,
    publish(index: number, text = "chosen") {
      const request = completionRequests[index];
      if (!request) throw new Error("No observed completion request");
      const result: CompletionResult = {
        items: [{ id: text, label: text, edit: { text } }],
      };
      let published: ReturnType<ComposerCompletionProps["publish"]> = false;
      act(() => {
        published = request(result);
      });
      return published;
    },
    replaceCompletionProvider(pluginId = "test") {
      act(() => {
        completions = [{ ...completion("2"), pluginId }];
        for (const listener of completionListeners) listener();
      });
    },
    retarget(
      next: Partial<
        Omit<MessageComposerProps, "session"> & { session: RelaySession }
      >,
    ) {
      const changedSession =
        (next.session !== undefined && next.session !== props.session) ||
        (next.scope !== undefined && next.scope !== props.scope);
      props = { ...props, ...next };
      if (changedSession) bindChoices();
      view.rerender(tree());
    },
    setProfiles(next: ReadonlyMap<string, Profile>) {
      act(() => {
        profiles = next;
        for (const listener of profileListeners) listener();
      });
    },
    setLibrary(
      identities: AgentLibrarySnapshot["identities"],
      status: AgentLibrarySnapshot["status"] = "ready",
      error?: string,
    ) {
      act(() => {
        const { error: _previous, ...rest } = library;
        library = { ...rest, identities, status, ...(error ? { error } : {}) };
        for (const listener of libraryListeners) listener();
      });
    },
    setEmoji(
      entries: readonly CustomEmoji[],
      status: EmojiSnapshot["status"] = "ready",
    ) {
      act(() => {
        emoji = { status, entries };
        for (const listener of emojiListeners) listener();
      });
    },
    fill: (text: string) => fillComposer(input(), text),
    submit() {
      fireEvent.submit(within(view.container).getByRole("form"));
    },
  };
}

it.each([undefined, "thread-root"])(
  "shows only human typing above the composer in scope %s",
  (threadRootId) => {
    const scope = threadRootId ? { threadRootId } : {};
    const h = mount(scope);
    const human = "c".repeat(64);
    h.setProfiles(
      new Map([
        [human, { name: "Sam" }],
        [first.pubkey, { name: "Assistant", isAgent: true }],
      ]),
    );
    const entries = [
      { pubkey: human, channelId: "channel", ...scope },
      { pubkey: first.pubkey, channelId: "channel", ...scope },
      {
        pubkey: second.pubkey,
        channelId: "channel",
        threadRootId: "another-thread",
      },
    ];
    h.retarget({
      session: {
        ...h.session,
        typing: { ...h.session.typing, snapshot: () => entries },
      },
    });
    const status = within(h.container).getByRole("status", {
      name: "Conversation activity",
    });
    expect(status).toHaveTextContent(/^Assistant is working\. Sam is typing$/);
    expect(
      within(h.container).getByText("Sam is typing", {
        selector: "span[aria-hidden] span",
      }),
    ).toBeVisible();
    expect(
      within(h.container).queryByRole("button", { name: /Activity:/ }),
    ).toBeNull();
  },
);

/** Picks `person` as a trusted click on a chooser does; jsdom's events are
 * never trusted, so a plain test click is a plugin's insertion. */
const pick = (
  h: { commands(): { insertMention(person: MentionRecipient): unknown } },
  person: MentionRecipient,
) =>
  act(() => {
    withHumanMentionSelection({ isTrusted: true } as Event, () =>
      h.commands().insertMention(person),
    );
  });
/** The strip above the composer naming the draft's outside recipients. */
const outsideNotice = () =>
  screen.getByRole("group", { name: "People outside this channel" });
const addSwitch = (name: string) =>
  screen.getByRole("switch", { name: `Add ${name} when I send` });

it("consumes a handled slash command without publishing it", async () => {
  const onCommand = vi.fn((command: string) =>
    command === "/leave" ? Promise.resolve(true) : false,
  );
  const h = mount({ onCommand });
  h.fill("  /leave  ");
  h.submit();
  await waitFor(() => expect(h.input()).toHaveValue(""));
  expect(onCommand).toHaveBeenCalledExactlyOnceWith(
    "/leave",
    expect.any(AbortSignal),
  );
  expect(h.messages.send).not.toHaveBeenCalled();

  h.fill("/shrug");
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send).toHaveBeenCalledWith("channel", "/shrug", [], []);
});

it("keeps a slash command draft when its handler refuses", async () => {
  const h = mount({
    onCommand: async () => {
      throw new Error("Transfer ownership before leaving the channel.");
    },
  });
  h.fill("/leave");
  h.submit();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Transfer ownership before leaving the channel.",
  );
  expect(h.input()).toHaveValue("/leave");
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("carries a held edit not yet saved to the target confirmed in the same render", () => {
  const c = mount();
  c.holdReplies(true);
  fillComposer(c.input(), "Quick words");
  // A tool inside the composer, and any composer it opens, sees only the hold.
  const tool = () => screen.getByTestId("tool-hold");
  expect(tool()).toHaveAttribute("data-held", "true");
  expect(tool()).not.toHaveAttribute("data-draft");
  c.holdReplies(false, { threadRootId: "root" });
  expect(c.input()).toHaveAccessibleName("Reply to thread");
  expect(c.input()).toHaveProperty("value", "Quick words");
  // Typing continues after the carried text, also once effects replay.
  expect(c.input()).toHaveFocus();
  expect(c.input()).toHaveProperty("selectionStart", "Quick words".length);
  expect(tool()).toHaveAttribute("data-held", "false");
  expect(tool()).not.toHaveAttribute("data-draft");
  expect(tool()).not.toHaveAttribute("data-release");
  // A later visit shows the draft while the reader looks for the target.
  c.remount(true);
  expect(c.input()).toHaveProperty("value", "Quick words");
  expect(tool()).toHaveAttribute("data-held", "false");
});

it("keeps held text in its editor until the release can move it", () => {
  const c = mount();
  c.holdReplies(true);
  fillComposer(c.input(), "Quick words");
  const setItem = Storage.prototype.setItem;
  const full = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, key, value) {
      if (
        key.startsWith('buzz-view.v1:["scope"') &&
        !key.includes("reply-hold:")
      )
        throw new DOMException("Storage is full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
  const tool = () => screen.getByTestId("tool-hold");
  c.holdReplies(false, { threadRootId: "root" });
  expect(c.input()).toHaveProperty("value", "Quick words");
  expect(tool()).toHaveAttribute("data-held", "true");
  full.mockRestore();
  fillComposer(c.input(), "Quick words, more");
  saveInFocus(c.input());
  expect(c.input()).toHaveProperty("value", "Quick words, more");
  expect(tool()).toHaveAttribute("data-held", "false");
});

it("holds an automatic restart while its edits could not be saved on this device", () => {
  const c = mount();
  const setItem = Storage.prototype.setItem;
  const full = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, key, value) {
      if (key.startsWith('buzz-view.v1:["scope"'))
        throw new DOMException("Storage is full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
  fillComposer(c.input(), "Only here");
  saveInFocus(c.input());
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Could not save this draft on this device. Your edits are kept here.",
  );
  expect(unsavedEditsHeld()).toBe(true);
  full.mockRestore();
  fillComposer(c.input(), "Only here, saved");
  saveInFocus(c.input());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(unsavedEditsHeld()).toBe(false);
});

it("saves typed text before an automatic restart and holds it when that save fails", () => {
  const c = mount();
  const setItem = Storage.prototype.setItem;
  const full = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, key, value) {
      if (key.startsWith('buzz-view.v1:["scope"'))
        throw new DOMException("Storage is full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
  fillComposer(c.input(), "Typed just now");
  let held = false;
  act(() => {
    held = unsavedEditsHeld();
  });
  expect(held).toBe(true);
  full.mockRestore();
  fillComposer(c.input(), "Typed just now, saved");
  // The flush saves the text; the cleared failure releases the hold.
  act(() => {
    unsavedEditsHeld();
  });
  expect(unsavedEditsHeld()).toBe(false);
  expect(readView("scope", "draft:channel", null)).toMatchObject({
    text: "Typed just now, saved",
  });
});

it("publishes typing for text edits but not caret-driven token expansion", () => {
  const text = `[Honey](${profileTarget(first.pubkey)})`;
  writeView("scope", "draft:channel", text);
  const h = mount();
  const send = vi.fn(async () => {});
  h.retarget({
    session: { ...h.session, typing: { ...h.session.typing, send } },
  });
  expect(h.input().querySelector("[data-source]")).not.toBeNull();
  act(() => h.input().setSelectionRange(text.length, text.length));
  fireEvent.keyDown(h.input(), { key: "ArrowLeft" });
  expect(h.input().querySelector("[data-source]")).toBeNull();
  expect(h.input()).toHaveValue(text);
  expect(send).not.toHaveBeenCalled();
  h.fill(`${text}x`);
  expect(send).toHaveBeenCalledTimes(1);
});

it("hides the formatting toggle while this device keeps Markdown as typed, live", () => {
  try {
    mount();
    const toggle = () =>
      screen.queryByRole("button", { name: "Toggle formatting" });
    expect(toggle()).toBeVisible();
    act(() => setMarkdownAsTypedPreference(true));
    expect(toggle()).toBeNull();
    act(() => setMarkdownAsTypedPreference(false));
    expect(toggle()).toBeVisible();
  } finally {
    act(() => setMarkdownAsTypedPreference(false));
    localStorage.removeItem("buzz-message-markdown-as-typed.v1");
  }
});

it("types into a long chip-heavy draft without redrawing its link chips", async () => {
  const h = mount();
  const renders = vi.mocked(MessageMarkdown);
  renders.mockClear();
  pasteRichDraft(h.input(), longRichDraft());
  expect(h.input().querySelectorAll("[data-source]")).toHaveLength(45);
  // The paste drew the chips, each as its link label.
  expect(renders).toHaveBeenCalled();
  const chip = h.input().querySelector<HTMLElement>("[data-source]");
  expect(chip?.textContent).toBe(
    chip?.dataset.source?.match(/^\[(.*)\]\(/)?.[1],
  );
  const text = h.input().value;
  const middle = text.indexOf(" bravo", text.length / 2) + 1;
  act(() => h.input().setSelectionRange(middle, middle));
  renders.mockClear();
  await h.user.keyboard("xyz");
  // The composer re-renders per keystroke to save the draft; the chips'
  // props (emoji, extensions, directory, members) must hold across it.
  expect(renders).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue(
    `${text.slice(0, middle)}xyz${text.slice(middle)}`,
  );
  expect(h.input().querySelectorAll("[data-source]")).toHaveLength(45);
});

it("types into a mention-heavy draft without redrawing its recipient chips", async () => {
  const people = placeholderPeople(20);
  writeView("scope", "draft:channel", longMentionDraft(people));
  const h = mount();
  const chips = () =>
    [...h.input().querySelectorAll("[data-source] .inline-chip")].map(
      (chip) => chip.getAttribute("aria-label")?.split(",")[0],
    );
  expect(chips()).toEqual(people.map((person) => `Person ${person.name}`));
  const text = h.input().value;
  act(() => {
    h.input().focus();
    h.input().setSelectionRange(text.length, text.length);
  });
  const renders = vi.mocked(InlineChip);
  renders.mockClear();
  await h.user.keyboard("xyz");
  // Members, roster and archives feed the chip names; typing must not
  // rebuild them.
  expect(renders).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue(`${text}xyz`);
  expect(chips()).toHaveLength(20);
});

it("retires reply controls immediately and preserves the draft when replying again", () => {
  const h = mount({
    replyContext: <button type="button">Cancel reply to Honey</button>,
  });
  fireEvent.change(h.input(), { target: { value: "Draft in progress" } });
  const previous = screen.getByRole("button", {
    name: "Cancel reply to Honey",
  });

  h.retarget({ replyContext: undefined });
  expect(previous.closest("[inert]")).not.toBeNull();
  expect(
    screen.queryByRole("button", { name: "Cancel reply to Honey" }),
  ).toBeNull();
  expect(h.input()).toHaveValue("Draft in progress");

  h.retarget({
    replyContext: <button type="button">Cancel reply to Wes</button>,
  });
  const current = screen.getByRole("button", { name: "Cancel reply to Wes" });
  expect(current.closest("[inert]")).toBeNull();
  expect(screen.queryByText("Cancel reply to Honey")).toBeNull();
  expect(h.input()).toHaveValue("Draft in progress");
});

it("shows a local draft in the cached composer without completion, typing or transport reads", async () => {
  const viewer = keypair(),
    relay = keypair();
  const query = vi.fn(async () => []);
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: relay.pubkey,
      query,
      media: () => undefined,
    },
    {
      cachedOnly: true,
      prepared: true,
      persistence: {
        roster: cachedRoster(relay.pubkey, [
          roster(relay, "channel", [viewer.pubkey]),
          metadata(relay, "channel", "General"),
        ]),
        read: async () => [],
        write: async () => {},
        remove: async () => {},
        retain: async () => {},
        clear: async () => {},
        close() {},
      },
    },
  );
  await owner.restore();
  writeView("cached-composer", "draft:channel", "!Saved draft");
  const typing = vi.fn(owner.session.typing.subscribe);
  const h = mount({
    session: {
      ...owner.session,
      typing: { ...owner.session.typing, subscribe: typing },
    },
    scope: "cached-composer",
  });
  try {
    expect(h.input()).toHaveValue("!Saved draft");
    expect(h.input()).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.queryByText(/does not support sending/),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.focus(h.input());
    fireEvent(document, new Event("selectionchange"));
    h.submit();
    await act(async () => {}); // Flush mounted effects before the negative assertions.
    expect(h.completionRequests).toEqual([]);
    expect(typing).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    expect(h.input()).toHaveValue("!Saved draft");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  } finally {
    h.unmount();
    owner.dispose();
  }
});

it.each([true, false])(
  "reports focused form removal only while it owns focus (focused=%s)",
  (focused) => {
    const initial = vi.fn();
    const latest = vi.fn();
    const h = mount({ autoFocus: false, onFocusedRemoval: initial });
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      if (focused) h.input().focus();
      else outside.focus();
      h.retarget({ channelName: "Renamed", onFocusedRemoval: latest });
      expect(initial).not.toHaveBeenCalled();
      expect(latest).not.toHaveBeenCalled();
      h.unmount();
      expect(initial).not.toHaveBeenCalled();
      expect(latest).toHaveBeenCalledTimes(focused ? 1 : 0);
      if (!focused) expect(outside).toHaveFocus();
    } finally {
      h.unmount();
      outside.remove();
    }
  },
);

function archiveToastFixture() {
  const base = mount({}, undefined, first.pubkey);
  base.unmount();
  const summary = (archived = false): ChannelSummary => ({
    id: "channel",
    name: "General",
    channelType: "stream",
    members: [first.pubkey, second.pubkey],
    ...(archived ? { archived: true } : {}),
  });
  let channel = summary();
  let list = { status: "ready" as const, channels: [channel] };
  const session = {
    ...base.session,
    channels: {
      ...base.session.channels,
      get: () => channel,
      list: () => list,
    },
  };
  const row = editableMessage();
  let editScope: ReturnType<typeof useMessageEditScope>;
  function Probe() {
    editScope = useMessageEditScope();
    return null;
  }
  const tree = (shown = true) => (
    <ToastProvider>
      <MessageEditScope>
        <Probe />
        <button type="button">Outside composer</button>
        {shown && (
          <MessageComposer
            session={session}
            scope="archive-toast"
            channelId="channel"
            channelName="General"
            editMessages={[row]}
          />
        )}
      </MessageEditScope>
    </ToastProvider>
  );
  userEvent.setup();
  const view = render(tree(), { reactStrictMode: true });
  const input = () => screen.getByRole("textbox") as ComposerInputElement;
  return {
    input,
    edit() {
      act(() => editScope?.current?.(row));
    },
    fill(text: string) {
      act(() => {
        input().focus();
        input().value = text;
      });
      fireEvent.input(input());
    },
    remove(archived = true) {
      channel = summary(archived);
      list = { ...list, channels: [channel] };
      view.rerender(tree(false));
    },
    restore() {
      channel = summary();
      list = { ...list, channels: [channel] };
      view.rerender(tree());
    },
  };
}

it.each(["draft", "edit"])(
  "offers the focused archived %s text for copying and restores the saved draft",
  async (mode) => {
    const h = archiveToastFixture();
    const write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue(undefined);
    onTestFinished(() => write.mockRestore());
    h.fill("Saved draft");
    if (mode === "edit") {
      h.edit();
      expect(h.input()).toHaveAccessibleName("Edit message");
      h.fill("Unsent **edit**");
    }
    const text = h.input().value;
    h.remove();
    fireEvent.click(await screen.findByRole("button", { name: "Copy text" }));
    await waitFor(() => expect(write).toHaveBeenCalledWith(text));
    expect(
      await screen.findByText("Text copied", { exact: true }),
    ).toBeVisible();
    h.restore();
    expect(h.input()).toHaveValue("Saved draft");
  },
);

it.each([
  { text: "  \n ", focused: true, archived: true },
  { text: "Saved draft", focused: false, archived: true },
  { text: "Saved draft", focused: true, archived: false },
])(
  "does not offer text for unrelated or empty removal: %j",
  async ({ text, focused, archived }) => {
    const h = archiveToastFixture();
    h.fill(text);
    if (!focused)
      screen.getByRole("button", { name: "Outside composer" }).focus();
    h.remove(archived);
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Copy text" })).toBeNull();
  },
);

it("keeps the captured text retryable when clipboard copying fails", async () => {
  const h = archiveToastFixture();
  const write = vi
    .spyOn(navigator.clipboard, "writeText")
    .mockRejectedValueOnce(new Error("Clipboard unavailable"))
    .mockResolvedValue(undefined);
  onTestFinished(() => write.mockRestore());
  h.fill("Keep this text");
  h.remove();
  fireEvent.click(await screen.findByRole("button", { name: "Copy text" }));
  expect(
    await screen.findByText("Couldn’t copy text", { exact: true }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(write).toHaveBeenLastCalledWith("Keep this text");
  expect(await screen.findByText("Text copied", { exact: true })).toBeVisible();
});

it("a first focus request starts after the retained mention and later requests preserve selection", () => {
  writeView("scope", "draft:channel", {
    text: "@Honey existing prose",
    recipients: [{ ...first, start: 0, end: 6 }],
  });
  const h = mount({ autoFocus: false });
  act(() => h.input().setSelectionRange(0, 0));
  h.retarget({ focusRequest: 1 });
  expect(h.input()).toHaveFocus();
  expect([h.input().selectionStart, h.input().selectionEnd]).toEqual([21, 21]);
  act(() => h.input().setSelectionRange(7, 7));
  h.retarget({ channelName: "Renamed" });
  expect(h.input().selectionStart).toBe(7);
  h.retarget({ focusRequest: 2 });
  expect(h.input().selectionStart).toBe(7);
  act(() => h.input().setSelectionRange(0, 6));
  h.retarget({ focusRequest: 3 });
  expect([h.input().selectionStart, h.input().selectionEnd]).toEqual([0, 6]);
});

it("autofocuses each selected conversation once without stealing focus on updates", () => {
  const h = mount({ autoFocus: true });
  expect(h.input()).toHaveFocus();
  const other = document.createElement("button");
  document.body.append(other);
  try {
    other.focus();
    h.retarget({ channelName: "Renamed", autoFocus: false });
    h.retarget({ autoFocus: true });
    expect(other).toHaveFocus();
    h.retarget({ channelId: "another-channel" });
    expect(h.input()).toHaveFocus();
    h.retarget({ channelId: "keyboard-navigation" });
    expect(h.input()).toHaveFocus();
  } finally {
    other.remove();
  }
});

it("defers initial focus until a loading conversation enables its composer", () => {
  const h = mount({ autoFocus: true, disabled: true });
  expect(h.input()).not.toHaveFocus();
  h.retarget({ disabled: false });
  expect(h.input()).toHaveFocus();
});

it("cancels a deferred draft handoff when another control takes focus and disappears", () => {
  const row = document.createElement("button");
  const later = document.createElement("button");
  document.body.append(row, later);
  try {
    row.focus();
    const h = mount({ autoFocus: { current: row }, disabled: true });
    later.focus();
    later.remove();
    h.retarget({ disabled: false });
    expect(document.activeElement).toBe(document.body);
    expect(h.input()).not.toHaveFocus();
  } finally {
    row.remove();
    later.remove();
  }
});

it("hands the live draft target to its editor through StrictMode replay", () => {
  const row = document.createElement("button");
  document.body.append(row);
  const origin: { current: HTMLElement | null } = { current: row };
  const moved = (event: FocusEvent) => {
    if (event.target !== origin.current) origin.current = null;
  };
  document.addEventListener("focusin", moved, true);
  try {
    row.focus();
    writeView("scope", "draft:channel", "Saved draft");
    const h = mount({ autoFocus: origin });
    expect(h.input()).toHaveFocus();
    expect(origin.current).toBe(h.input());
    expect(h.input().selectionEnd).toBe("Saved draft".length);
  } finally {
    document.removeEventListener("focusin", moved, true);
    row.remove();
  }
});

it("does not redo initial focus when a focused composer is disabled and enabled again", () => {
  writeView("scope", "draft:channel", "Saved draft");
  const h = mount({ autoFocus: true });
  act(() => h.input().setSelectionRange(1, 4));
  h.retarget({ disabled: true });
  h.retarget({ disabled: false });
  expect(h.input().selectionStart).toBe(1);
  expect(h.input().selectionEnd).toBe(4);
});

it("does not take focus when the composer is enabled after another control takes it", () => {
  const other = document.createElement("button");
  document.body.append(other);
  try {
    const h = mount({ autoFocus: true, disabled: true });
    other.focus();
    h.retarget({ disabled: false });
    expect(other).toHaveFocus();
  } finally {
    other.remove();
  }
});

it("defers initial focus until an inert startup ancestor is revealed", async () => {
  document.body.setAttribute("inert", "");
  try {
    const h = mount({ autoFocus: true });
    expect(h.input()).not.toHaveFocus();
    document.body.removeAttribute("inert");
    await waitFor(() => expect(h.input()).toHaveFocus());
  } finally {
    document.body.removeAttribute("inert");
  }
});

it("does not reclaim startup focus after a control that took focus unmounts", async () => {
  document.body.setAttribute("inert", "");
  try {
    const h = mount({ autoFocus: true });
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    other.remove();
    expect(document.activeElement).toBe(document.body);
    document.body.removeAttribute("inert");
    await act(async () => {}); // Observer callback runs as a microtask.
    expect(h.input()).not.toHaveFocus();
  } finally {
    document.body.removeAttribute("inert");
  }
});

it("does not take focus from a modal when the conversation mounts behind it", () => {
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  const search = document.createElement("input");
  dialog.append(search);
  document.body.append(dialog);
  try {
    search.focus();
    mount({ autoFocus: true });
    expect(search).toHaveFocus();
  } finally {
    dialog.remove();
  }
});

it.each([
  ["an open popup trigger", { "data-popup-open": "" }],
  ["a menu", { role: "menu" }],
])("does not take focus from %s when the conversation mounts", (_, attrs) => {
  const owner = document.createElement("button");
  for (const [name, value] of Object.entries(attrs))
    owner.setAttribute(name, value);
  document.body.append(owner);
  try {
    owner.focus();
    mount({ autoFocus: true });
    expect(owner).toHaveFocus();
  } finally {
    owner.remove();
  }
});

it("takes focus from a row whose hover preview is open when the conversation mounts", () => {
  const row = document.createElement("button");
  row.setAttribute("data-popup-open", "");
  row.setAttribute("data-popup-preview", "");
  document.body.append(row);
  try {
    row.focus();
    const h = mount({ autoFocus: true });
    expect(h.input()).toHaveFocus();
  } finally {
    row.remove();
  }
});

it("restores the draft end through StrictMode replay without resetting a deliberate selection on updates", () => {
  writeView("scope", "draft:channel", "Saved draft");
  const h = mount({ autoFocus: true });
  expect(h.input()).toHaveFocus();
  expect(h.input().selectionStart).toBe("Saved draft".length);
  expect(h.input().selectionEnd).toBe("Saved draft".length);
  act(() => h.input().setSelectionRange(1, 4));
  h.retarget({ channelName: "Renamed" });
  expect(h.input().selectionStart).toBe(1);
  expect(h.input().selectionEnd).toBe(4);
  h.retarget({ channelId: "other" });
  h.retarget({ channelId: "channel" });
  expect(h.input()).toHaveFocus();
  expect(h.input().selectionStart).toBe("Saved draft".length);
});

it("lets an explicit focus restoration in the mount commit win", () => {
  const h = mount();
  h.unmount();
  const target = document.createElement("button");
  document.body.append(target);
  function RestoreFocus() {
    useLayoutEffect(() => target.focus(), []);
    return null;
  }
  try {
    render(
      <>
        <MessageComposer
          session={h.session}
          scope="scope"
          channelId="channel"
          channelName="General"
          autoFocus
        />
        <RestoreFocus />
      </>,
      { reactStrictMode: true },
    );
    expect(target).toHaveFocus();
  } finally {
    target.remove();
  }
});

it("leaves focus alone unless an enabled composer opts into mount focus", () => {
  const h = mount();
  expect(h.input()).not.toHaveFocus();
  h.retarget({
    channelId: "disabled-channel",
    disabled: true,
    autoFocus: true,
  });
  expect(h.input()).not.toHaveFocus();
});

it("keeps unpublished completions invisible but lets Escape revoke pending work", () => {
  const h = mount();
  const input = h.input();
  input.focus();
  h.fill("!pending");
  const pending = h.completionRequests.length - 1;
  expect(pending).toBeGreaterThanOrEqual(0);
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("status", { name: "" })).not.toBeInTheDocument();
  expect(input).not.toHaveAttribute("aria-controls");
  expect(input).not.toHaveAttribute("aria-haspopup");
  fireEvent.keyDown(input, { key: "Escape" });
  expect(h.publish(pending, "late result")).toBe(false);
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(input).toHaveValue("!pending");

  h.fill("!fresh");
  expect(h.publish(h.completionRequests.length - 1)).not.toBe(false);
  expect(screen.getByRole("option", { name: "chosen" })).toBeVisible();
  expect(input).toHaveAttribute("aria-controls");
});

it("shows provider-owned pending and retry states and hides an empty publication", () => {
  const h = mount();
  const input = h.input();
  input.focus();
  h.fill("!search");
  const publish = h.completionRequests.at(-1);
  if (!publish) throw new Error("No observed completion request");
  act(() => {
    publish({ items: [], status: "Searching fixture…" });
  });
  expect(screen.getByRole("status", { name: "" })).toHaveTextContent(
    "Searching fixture…",
  );
  const retry = vi.fn(() =>
    publish({
      items: [
        { id: "recovered", label: "Recovered", edit: { text: "recovered" } },
      ],
    }),
  );
  act(() => {
    publish({ items: [], status: "Unavailable", retry });
  });
  expect(
    screen.getByRole("option", { name: "Retry suggestions" }),
  ).toBeVisible();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(retry).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("option", { name: "Recovered" })).toBeVisible();
  expect(h.messages.send).not.toHaveBeenCalled();
  act(() => {
    publish({ items: [] });
  });
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(input).not.toHaveAttribute("aria-controls");
});

it.each(["click", "Enter", "Tab", " "])(
  "accepts the displayed completion by stable ID during a publication refresh via %s",
  (key) => {
    const h = mount();
    const input = h.input();
    input.focus();
    h.fill("!search");
    const publish = h.completionRequests.at(-1);
    if (!publish) throw new Error("No observed completion request");
    const other = { id: "other", label: "Other", edit: { text: "other" } };
    const chosen = { id: "chosen", label: "Chosen", edit: { text: "old" } };
    act(() => {
      publish({ items: [other, chosen], spaceId: chosen.id });
    });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const option = screen.getByRole("option", { name: "Chosen" });
    expect(option).toHaveAttribute("aria-selected", "true");

    act(() => {
      publish({
        items: [
          { ...chosen, label: "Refreshed", edit: { text: "fresh" } },
          other,
        ],
        spaceId: chosen.id,
      });
      // Hold React's commit until after the event, as when a provider's
      // passive effect publishes just before an input event is dispatched.
      expect(option).toHaveTextContent("Chosen");
      if (key === "click") fireEvent.click(option);
      else fireEvent.keyDown(input, { key });
    });
    expect(input).toHaveValue("fresh ");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it("selects the exact match on Space from a publication React has not rendered yet", () => {
  const h = mount();
  const input = h.input();
  input.focus();
  h.fill("!search");
  const publish = h.completionRequests.at(-1);
  if (!publish) throw new Error("No observed completion request");
  const chosen = { id: "chosen", label: "Chosen", edit: { text: "chosen" } };
  act(() => {
    publish({ items: [chosen] });
  });
  expect(screen.getByRole("option", { name: "Chosen" })).toBeVisible();
  act(() => {
    // The provider decides Space on the keystroke that completed the name,
    // and a fast Space arrives before React commits that publication.
    publish({ items: [chosen], spaceId: chosen.id });
    expect(fireEvent.keyDown(input, { key: " " })).toBe(false);
  });
  expect(input).toHaveValue("chosen ");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(h.messages.send).not.toHaveBeenCalled();
});

/** The real `@` syntax with a provider that answers each query from its mount
 * effect, as the bundled providers do: one row named by the query, the exact
 * name decided on Space, and a settled empty result once a Space is typed.
 * `mounted` runs in that effect before the publication, after the host has
 * committed what it shows for the query on its own. */
function mountTypeahead(mounted?: (query: string) => void, viewer?: string) {
  function Completion({ query, publish }: ComposerCompletionProps) {
    useEffect(() => {
      mounted?.(query.query);
      const withdraw = publish(
        query.query.includes(" ")
          ? { items: [] }
          : {
              items: [
                {
                  id: first.pubkey,
                  label: `Honey ${query.query}`,
                  edit: { mention: first },
                },
              ],
              ...(query.query === "honey" ? { spaceId: first.pubkey } : {}),
            },
      );
      return () => {
        if (withdraw) withdraw();
      };
    }, [query.query, publish]);
    return null;
  }
  const completions: readonly Contribution<ComposerCompletion>[] = [
    {
      id: "mentions",
      key: "buzz.mentions/mentions",
      pluginId: "buzz.mentions",
      endKeys: MENTION_END_KEYS,
      style: "mention",
      revision: "1",
      title: "Mention",
      match: ({ text, start }) => mentionQuery(text, start),
      component: Completion,
    },
  ];
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const h = mount(
    {
      extensions: {
        tools: none,
        inline: none,
        completions: { snapshot: () => completions, subscribe: () => () => {} },
      },
    },
    undefined,
    viewer,
  );
  return {
    ...h,
    /** The popup's row labels, or null while the popup is not in the document. */
    rows() {
      const popup = document.querySelector(
        'section[aria-label="Mention suggestions"]',
      );
      return popup
        ? [...popup.querySelectorAll('[role="option"]')].map(
            (row) => row.textContent,
          )
        : null;
    },
  };
}

it("keeps the popup up through each keystroke that continues an open @ query", async () => {
  const h = mountTypeahead();
  const input = h.input();
  input.focus();
  h.fill("@h");
  expect(h.rows()).toEqual(["Honey h"]);
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
  const previous = env.IS_REACT_ACT_ENVIRONMENT;
  // Each delivery of DOM changes is a point at which the browser may paint.
  // The per-query owner remounts on every keystroke, so its popup section is
  // a new node each time; a delivery whose records removed a section without
  // adding its replacement left the popup absent at a paint opportunity.
  const popup = 'section[aria-label$=" suggestions"]';
  const holds = (nodes: NodeList) =>
    [...nodes].some(
      (node) =>
        node instanceof Element &&
        (node.matches(popup) || !!node.querySelector(popup)),
    );
  const deliveries: { removed: boolean; added: boolean }[] = [];
  const observer = new MutationObserver((records) =>
    deliveries.push({
      removed: records.some((record) => holds(record.removedNodes)),
      added: records.some((record) => holds(record.addedNodes)),
    }),
  );
  observer.observe(document.body, { childList: true, subtree: true });
  try {
    env.IS_REACT_ACT_ENVIRONMENT = false;
    for (const text of ["@ho", "@hon", "@hone", "@honey"]) {
      // The draft changes during a discrete event, as under a keystroke, so
      // React commits the new observation in a microtask rather than under
      // act; the provider's rows for it must be in the document by the end
      // of that task, with no delivery in between showing no popup.
      input.addEventListener(
        "select",
        () => {
          input.value = text;
          input.setSelectionRange(text.length, text.length);
        },
        { once: true },
      );
      input.dispatchEvent(new Event("select"));
      await Promise.resolve();
      expect(h.rows()).toEqual([`Honey ${text.slice(1)}`]);
      // The observer's own microtask was queued during React's.
      await Promise.resolve();
    }
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = previous;
    observer.disconnect();
    await act(async () => {});
  }
  expect(deliveries.filter(({ removed, added }) => removed && !added)).toEqual(
    [],
  );
  expect(deliveries.filter(({ removed }) => removed)).toHaveLength(4);
  expect(h.rows()).toEqual(["Honey honey"]);
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("reopens a query at the same offset after Escape with no carried rows", () => {
  // What the host showed for each query before its provider published, once
  // per query: StrictMode runs the provider's mount effect twice.
  const shown: [string, string[] | null][] = [];
  const h = mountTypeahead((query) => {
    if (shown.at(-1)?.[0] !== query) shown.push([query, h.rows()]);
  });
  const input = h.input();
  input.focus();
  h.fill("@hon");
  h.fill("@hone");
  expect(h.rows()).toEqual(["Honey hone"]);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(h.rows()).toBeNull();
  h.fill("@honey");
  expect(h.rows()).toEqual(["Honey honey"]);
  expect(shown).toEqual([
    ["hon", null],
    // A continuing keystroke carries the previous query's rows.
    ["hone", ["Honey hon"]],
    // A query reopened after the popup closed starts empty, as a first one.
    ["honey", null],
  ]);
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("still closes the popup when the query closes, on Escape, and on a Space that selects", () => {
  const h = mountTypeahead();
  const input = h.input();
  input.focus();
  h.fill("@hon");
  expect(h.rows()).toEqual(["Honey hon"]);
  // A settled empty result for the continued query: `@hon ` is prose.
  h.fill("@hon ");
  expect(h.rows()).toBeNull();
  h.fill("@hone");
  expect(h.rows()).toEqual(["Honey hone"]);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(h.rows()).toBeNull();
  h.fill("@honey");
  expect(h.rows()).toEqual(["Honey honey"]);
  expect(fireEvent.keyDown(input, { key: " " })).toBe(false);
  expect(input).toHaveValue("@Honey ");
  expect(h.rows()).toBeNull();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it.each([
  { key: "," },
  { key: "." },
  { key: ";" },
  { key: "'" },
  { key: "!", shiftKey: true },
  { key: "?", shiftKey: true },
  { key: ":", shiftKey: true },
  { key: ")", shiftKey: true },
  { key: '"', shiftKey: true },
  // A Mac types curly quotes with Option and Shift held.
  { key: "’", altKey: true, shiftKey: true },
  { key: "”", altKey: true, shiftKey: true },
])(
  "selects the exact match on closing punctuation and keeps it after the mention: %j",
  (keys) => {
    const h = mountTypeahead();
    const input = h.input();
    input.focus();
    h.fill("@honey");
    expect(fireEvent.keyDown(input, keys)).toBe(false);
    expect(input).toHaveValue(`@Honey${keys.key}`);
    expect(input.selectionStart).toBe(7);
    expect(h.rows()).toBeNull();
    h.submit();
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      `@Honey${keys.key}`,
      [first.pubkey],
      [],
    );
  },
);

it.each([
  { key: "-" },
  { key: " ", shiftKey: true },
  { key: ",", ctrlKey: true },
  { key: ",", metaKey: true },
])(
  "leaves other keys and shortcuts to the editor after an exact match: %j",
  (keys) => {
    const h = mountTypeahead();
    const input = h.input();
    input.focus();
    h.fill("@honey");
    expect(fireEvent.keyDown(input, keys)).toBe(true);
    expect(input).toHaveValue("@honey");
    expect(h.rows()).toEqual(["Honey honey"]);
  },
);

it("keeps closing punctuation literal in code", async () => {
  const h = mountTypeahead();
  h.input().focus();
  act(() => h.input().toggleFormat("code"));
  await h.user.keyboard("@honey");
  expect(h.rows()).toEqual(["Honey honey"]);
  await h.user.keyboard(",");
  expect(h.input()).toHaveValue("@honey,");
  expect(
    screen.queryByRole("region", { name: "Explicit mentions" }),
  ).toBeNull();
});

it("keeps closing punctuation after the link a typed name becomes while editing", async () => {
  // Edits add references, never recipients.
  const h = mountTypeahead(undefined, first.pubkey);
  h.setRows([editableMessage()]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(screen.getByText("Editing message")).toBeVisible();
  h.fill("@honey");
  expect(fireEvent.keyDown(h.input(), { key: "," })).toBe(false);
  const link = `[@Honey](${profileTarget(first.pubkey)}),`;
  expect(h.input().value).toBe(link);
  await h.user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(h.messages.edit).toHaveBeenCalledOnce();
  expect(h.messages.edit.mock.calls[0]?.[1]).toBe(link);
});

it.each(["click", "Enter", "Tab"])(
  "rejects withdrawn or ineligible refreshed completions via %s without sending",
  (key) => {
    const h = mount();
    const input = h.input();
    input.focus();
    h.fill("!search");
    const publish = h.completionRequests.at(-1);
    if (!publish) throw new Error("No observed completion request");
    const chosen = { id: "chosen", label: "Chosen", edit: { text: "old" } };
    const canSelect = vi.fn(() => false);
    const replacements: (CompletionResult | undefined)[] = [
      undefined,
      { items: [{ id: "other", label: "Other", edit: { text: "other" } }] },
      { items: [{ ...chosen, disabled: "No longer eligible" }] },
      { items: [{ ...chosen, canSelect }] },
    ];
    for (const replacement of replacements) {
      let withdraw: ReturnType<typeof publish> = false;
      act(() => {
        withdraw = publish({ items: [chosen] });
      });
      const option = screen.getByRole("option", { name: "Chosen" });
      act(() => {
        if (replacement) publish(replacement);
        else if (withdraw) withdraw();
        if (key === "click") fireEvent.click(option);
        else expect(fireEvent.keyDown(input, { key })).toBe(false);
      });
      expect(input).toHaveValue("!search");
      expect(h.messages.send).not.toHaveBeenCalled();
    }
    expect(canSelect).toHaveBeenCalledExactlyOnceWith(key);
  },
);

it.each([
  [" ", "test", undefined],
  [" ", "test", "other"],
])(
  "leaves %s alone for %s if the latest publication's exact match is %s",
  (key, pluginId, spaceId) => {
    const h = mount();
    h.replaceCompletionProvider(pluginId);
    const input = h.input();
    input.focus();
    h.fill("!search");
    const publish = h.completionRequests.at(-1);
    if (!publish) throw new Error("No observed completion request");
    const items = [
      { id: "chosen", label: "Chosen", edit: { text: "chosen" } },
      { id: "other", label: "Other", edit: { text: "other" } },
    ];
    act(() => {
      publish({ items, spaceId: "chosen" });
    });
    act(() => {
      publish({ items, spaceId });
      expect(fireEvent.keyDown(input, { key })).toBe(true);
    });
    expect(input).toHaveValue("!search");
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it.each(["click", "Enter", "Tab"])(
  "uses only the current retry action during a publication refresh via %s",
  (key) => {
    const h = mount();
    const input = h.input();
    input.focus();
    h.fill("!search");
    const publish = h.completionRequests.at(-1);
    if (!publish) throw new Error("No observed completion request");
    const oldRetry = vi.fn();
    const retry = vi.fn();
    for (const currentRetry of [retry, undefined]) {
      act(() => {
        publish({ items: [], retry: oldRetry });
      });
      const option = screen.getByRole("option", { name: "Retry suggestions" });
      act(() => {
        // A new item at the displayed retry's index is not the user's choice.
        publish({
          items: [{ id: "other", label: "Other", edit: { text: "other" } }],
          ...(currentRetry ? { retry: currentRetry } : {}),
        });
        if (key === "click") fireEvent.click(option);
        else expect(fireEvent.keyDown(input, { key })).toBe(false);
      });
      expect(input).toHaveValue("!search");
      expect(oldRetry).not.toHaveBeenCalled();
      expect(h.messages.send).not.toHaveBeenCalled();
    }
    expect(retry).toHaveBeenCalledTimes(1);
  },
);

it("revokes stale completion publications across editor and ownership lifecycles and recovers freshly", () => {
  const h = mount();
  const input = h.input();
  input.focus();
  h.fill("!a");
  const edit = h.completionRequests.length - 1;
  h.fill("!b");
  h.fill("!a");
  expect(h.publish(edit, "stale ABA")).toBe(false);
  const afterAba = h.completionRequests.length - 1;
  expect(h.publish(afterAba)).not.toBe(false);
  expect(screen.getByRole("option", { name: "chosen" })).toBeVisible();

  fireEvent.keyDown(input, { key: "Escape" });
  expect(h.publish(afterAba, "stale dismissal")).toBe(false);
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

  h.fill("!provider");
  const oldProvider = h.completionRequests.length - 1;
  h.replaceCompletionProvider();
  expect(h.publish(oldProvider, "stale provider")).toBe(false);
  const replacement = h.completionRequests.length - 1;
  expect(h.publish(replacement, "replacement fresh")).not.toBe(false);
  expect(
    screen.getByRole("option", { name: "replacement fresh" }),
  ).toBeVisible();

  h.fill("!destination");
  const oldDestination = h.completionRequests.length - 1;
  h.retarget({ threadRootId: "root" });
  expect(h.input()).toHaveValue("");
  expect(h.publish(oldDestination, "stale destination")).toBe(false);
  h.input().focus();
  h.fill("!fresh");
  const fresh = h.completionRequests.length - 1;
  expect(h.publish(fresh, "fresh recovery")).not.toBe(false);
  expect(screen.getByRole("option", { name: "fresh recovery" })).toBeVisible();

  h.unmount();
  expect(h.publish(fresh, "stale unmount")).toBe(false);
});

it.each(["disabled", "readOnly"] as const)(
  "rejects late and displayed completion results when the editor becomes %s",
  (state) => {
    const h = mount();
    const input = h.input();
    input.focus();
    h.fill("!late");
    const late = h.completionRequests.length - 1;
    if (state === "disabled") {
      h.retarget({ disabled: true });
      expect(input).toHaveAttribute("aria-disabled", "true");
      expect(input).toHaveAttribute("contenteditable", "false");
    } else input.readOnly = true;
    expect(h.publish(late, "late result")).toBe(false);

    if (state === "disabled") h.retarget({ disabled: false });
    else input.readOnly = false;
    expect(h.input().disabled).toBe(false);
    expect(h.input().readOnly).toBe(false);
    h.input().focus();
    h.fill("!displayed");
    const displayed = h.completionRequests.length - 1;
    expect(h.publish(displayed, "displayed choice")).not.toBe(false);
    expect(
      screen.getByRole("option", { name: "displayed choice" }),
    ).toBeVisible();
    if (state === "disabled") h.retarget({ disabled: true });
    else h.input().readOnly = true;
    fireEvent.keyDown(h.input(), { key: "Enter" });
    expect(h.input()).toHaveValue("!displayed");
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

function uploadDescriptor(name = "notes.txt") {
  return {
    name,
    url: `https://relay.example.test/media/${"a".repeat(64)}.txt`,
    type: "text/plain",
    size: 5,
    sha256: "a".repeat(64),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function attachmentFile(name = "notes.txt", bytes = "notes") {
  return new File([bytes], name, { type: "text/plain" });
}
function attachByPaste(target: HTMLElement, file = attachmentFile()) {
  fireEvent.paste(target, {
    clipboardData: {
      items: [{ kind: "file", getAsFile: () => file }],
      getData: () => "",
    },
  });
}
function attachByDrop(target: HTMLElement, file = attachmentFile()) {
  dropFiles(target, [file]);
}
/** `folders` are the dropped files whose entries are directories. */
function dropFiles(
  target: HTMLElement,
  files: readonly File[],
  folders: readonly File[] = [],
) {
  const transfer = {
    types: ["Files"],
    files,
    items: files.map((file) => ({
      kind: "file",
      webkitGetAsEntry: () => ({ isDirectory: folders.includes(file) }),
    })),
    dropEffect: "uninitialized",
  };
  const over = new Event("dragover", { bubbles: true, cancelable: true });
  Object.defineProperty(over, "dataTransfer", { value: transfer });
  fireEvent(target, over);
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", { value: transfer });
  fireEvent(target, drop);
}

async function mountUploadComposer(
  options: {
    threadRootId?: string;
    allowChannelBroadcast?: boolean;
    sourceRootId?: string;
    sourceMessages?: boolean;
    sourcePrivacy?: "private" | "dm" | "solo" | "public";
    destination?: string;
    mediaTimeSeconds?: number;
    mediaTargetUrl?: string;
    replyParentId?: string;
    onSend?: MessageComposerProps["onSend"];
    publish?: (event: RelayEvent, signal?: AbortSignal) => Promise<void>;
    emojiRead?: () => Promise<RelayEvent[]>;
    profiles?: readonly RelayEvent[];
    editable?: boolean;
    media?: (url: string) => string | undefined;
    extensions?: MessageComposerProps["extensions"];
    agents?: Agents;
    /** Channel members besides the viewer; only members can be mentioned. */
    members?: readonly string[];
    defaultMention?: MessageComposerProps["defaultMention"];
    requireMention?: boolean;
    /** The channel is a generated huddle room, as a legacy room's metadata shows. */
    huddle?: boolean;
  } = {},
) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const viewer = keypair(),
    relay = keypair();
  const uploadCalls: {
    file: File;
    signal: AbortSignal;
    progress: ((sent: number, total: number) => void) | undefined;
    result: ReturnType<typeof deferred<ReturnType<typeof uploadDescriptor>>>;
  }[] = [];
  const sign = vi.fn(async (template: EventTemplate) =>
    signed(viewer, template),
  );
  const publish = vi.fn(
    options.publish ??
      (async (_event: RelayEvent, _signal?: AbortSignal) => {}),
  );
  const owner = createRelaySession(
    {
      viewer: viewer.pubkey,
      relayAuthor: relay.pubkey,
      scope: "https://relay.example.test",
      media: options.media ?? ((url) => url),
      uploadAttachment(file, signal, progress) {
        const result = deferred<ReturnType<typeof uploadDescriptor>>();
        uploadCalls.push({ file, signal, progress, result });
        return result.promise;
      },
      async query(filters) {
        const window = threadWindowQuery(
          {
            relay,
            scope: "https://relay.example.test",
            viewer: viewer.pubkey,
          },
          filters,
          publish.mock.calls.map(([event]) => event),
        );
        if (window) return window;
        if (
          options.sourceMessages &&
          filters.some((filter) => filter.ids?.length)
        )
          return publish.mock.calls
            .map(([event]) => event)
            .filter((event) =>
              filters.some((filter) => filter.ids?.includes(event.id)),
            );
        if (filters.some((filter) => filter.kinds?.includes(0)))
          return [...(options.profiles ?? [])];
        if (
          filters.some((filter) => filter.kinds?.includes(30030)) &&
          options.emojiRead
        )
          return options.emojiRead();
        return filters.flatMap((filter) =>
          filter["#d"]?.includes("other")
            ? filter.kinds?.includes(39002)
              ? [roster(relay, "other", other.members, other.time)]
              : [metadata(relay, "other", "Random", other.time)]
            : filter.kinds?.includes(39002)
              ? [
                  roster(
                    relay,
                    "channel",
                    [viewer.pubkey, ...(options.members ?? [])],
                    1700000000,
                  ),
                ]
              : filter.kinds?.includes(39000)
                ? [
                    options.huddle
                      ? metadata(
                          relay,
                          "channel",
                          "huddle-channel",
                          1700000000,
                          [["private"], ["t", "stream"], ["ttl", "3600"]],
                        )
                      : metadata(
                          relay,
                          "channel",
                          "General",
                          1700000000,
                          options.sourcePrivacy === "private"
                            ? [["private"]]
                            : options.sourcePrivacy === "dm"
                              ? [["t", "dm"]]
                              : options.sourcePrivacy === "solo"
                                ? [
                                    ["t", "stream"],
                                    ["t", "buzz.solo"],
                                  ]
                                : [],
                        ),
                  ]
                : [],
        );
      },
      writer: { kinds: options.editable ? [9, 40003, 5] : [9], sign, publish },
    },
    { outboxStorage: { load: () => [], save() {} } },
  );
  const other = { members: [] as string[], time: 1700000000 };
  /** Changes membership of an unrelated channel; losing it revokes access. */
  const otherMembership = (joined: boolean) => {
    other.members = joined ? [viewer.pubkey] : [];
    other.time++;
    return act(() =>
      owner.session.read([
        { kinds: [39002], "#d": ["other"], limit: 1 },
        { kinds: [39000], "#d": ["other"], limit: 1 },
      ]),
    );
  };
  await act(() =>
    owner.session.read([
      { kinds: [39002], "#d": ["channel"], limit: 1 },
      { kinds: [39000], "#d": ["channel"], limit: 1 },
    ]),
  );
  if (options.destination === "other") await otherMembership(true);
  let destination = options.destination ?? "channel";
  const scope = `https://relay.example.test:${viewer.pubkey}`;
  // A workspace hold around a composer that keeps its own draft.
  let held = false;
  // Another view's composer for the same draft, and whether its workspace holds.
  let twin: boolean | undefined;
  // Work that runs in the commit that holds the composer.
  let onHeld: (() => (() => void) | undefined) | undefined;
  const one = (active: boolean, shown: boolean, probe = false) => (
    <StillHeld active={active}>
      <MessageComposer
        shown={shown}
        session={owner.session}
        scope={scope}
        channelId={destination}
        channelName={destination === "channel" ? "General" : "Random"}
        {...(options.mediaTimeSeconds !== undefined
          ? { mediaTimeSeconds: options.mediaTimeSeconds }
          : {})}
        mediaTargetUrl={options.mediaTargetUrl}
        defaultMention={options.defaultMention}
        requireMention={options.requireMention}
        {...(options.extensions ? { extensions: options.extensions } : {})}
        {...(options.threadRootId
          ? { threadRootId: options.threadRootId }
          : {})}
        allowChannelBroadcast={options.allowChannelBroadcast ?? false}
        sourceRootId={options.sourceRootId}
        {...(options.replyParentId
          ? { replyParentId: options.replyParentId }
          : {})}
        {...(options.onSend ? { onSend: options.onSend } : {})}
      />
      {probe && <InHeldCommit run={onHeld} />}
    </StillHeld>
  );
  const composer = (presented = true, shown = true) => (
    <AgentsContext.Provider value={options.agents}>
      <ConversationPresentation value={presented}>
        {one(held, shown, true)}
        {twin !== undefined && one(twin, shown)}
      </ConversationPresentation>
    </AgentsContext.Provider>
  );
  const view = render(composer(), {
    reactStrictMode: true,
    wrapper: ToastProvider,
  });
  const input = () =>
    within(view.container).getByRole<ComposerInputElement>("textbox");
  const form = () => within(view.container).getByRole("form");
  const send = () =>
    within(view.container).getByRole("button", { name: "Send message" });
  owners.push(owner);
  return {
    ...view,
    owner,
    input,
    fill: (text: string) => fillComposer(input(), text),
    form,
    send,
    scope,
    uploadCalls,
    sign,
    publish,
    otherMembership,
    retargetChannel: (id: string) => {
      destination = id;
      view.rerender(composer());
    },
    present: (presented: boolean, shown = true) =>
      view.rerender(composer(presented, shown)),
    hold: (next: boolean, during?: () => (() => void) | undefined) => {
      held = next;
      onHeld = during;
      view.rerender(composer());
    },
    /** The composer's file queue. */
    files: () =>
      attachmentDraft(
        owner.session,
        `${scope}:draft:${destination}`,
        destination,
      ),
    /** Mounts, holds or (undefined) unmounts the other view's composer. */
    twin: (next: boolean | undefined) => {
      twin = next;
      view.rerender(composer());
    },
  };
}

const firstMentionTools: readonly Contribution<ComposerTool>[] = [
  {
    id: "fixture",
    key: "test/fixture",
    pluginId: "test",
    revision: "1",
    title: "Fixture tools",
    component: (props: ComposerToolProps) => (
      <button type="button" onClick={() => props.insertMention(first)}>
        First Honey
      </button>
    ),
  },
];
const firstMentionTool = {
  snapshot: () => firstMentionTools,
  subscribe: () => () => {},
};

/** Runs work in the commit that holds the composer, and its cleanup in the
 * commit that closes it, after the composer's own layout cleanup. */
function InHeldCommit({
  run,
}: {
  run: (() => (() => void) | undefined) | undefined;
}) {
  const { held } = useReplyHold();
  useLayoutEffect(() => {
    if (held) return run?.();
  }, [held, run]);
  return null;
}

function pickAttachments(container: HTMLElement, files: readonly File[]) {
  const picker =
    container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!picker) throw new Error("Missing attachment picker");
  fireEvent.change(picker, { target: { files } });
}

it("focuses the composer only after the whole picker batch succeeds", async () => {
  const h = await mountUploadComposer();
  const trigger = screen.getByRole("button", { name: "Attach files" });
  trigger.focus();
  pickAttachments(h.container, [
    attachmentFile("one.txt"),
    attachmentFile("two.txt"),
  ]);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  expect(trigger).toHaveFocus();
  await act(() =>
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("one.txt")),
  );
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  expect(trigger).toHaveFocus();
  await act(() =>
    h.uploadCalls[1]?.result.resolve(uploadDescriptor("two.txt")),
  );
  expect(h.input()).toHaveFocus();
});

it.each(["before", "after"])(
  "keeps the picker handoff when focus returns to Attach %s change",
  async (order) => {
    const h = await mountUploadComposer();
    const trigger = screen.getByRole("button", { name: "Attach files" });
    trigger.focus();
    if (order === "before") fireEvent.focusIn(trigger);
    pickAttachments(h.container, [attachmentFile()]);
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    if (order === "after") fireEvent.focusIn(trigger);
    await act(() => h.uploadCalls[0]?.result.resolve(uploadDescriptor()));
    expect(h.input()).toHaveFocus();
  },
);

it("leaves focus alone on picker cancellation or rejected files", async () => {
  const h = await mountUploadComposer();
  const trigger = screen.getByRole("button", { name: "Attach files" });
  trigger.focus();
  pickAttachments(h.container, []);
  pickAttachments(h.container, [attachmentFile("empty.txt", "")]);
  expect(
    await screen.findByText("Could not attach file", { exact: true }),
  ).toBeVisible();
  expect(screen.getByText("empty.txt is empty.")).toBeVisible();
  expect(h.uploadCalls).toHaveLength(0);
  expect(trigger).toHaveFocus();
});

it("attaches the picked files that fit and names an empty one", async () => {
  const h = await mountUploadComposer();
  const names = ["one.txt", "two.txt", "three.txt", "four.txt"];
  pickAttachments(h.container, [
    ...names.slice(0, 2).map((name) => attachmentFile(name)),
    attachmentFile("cloud-placeholder.png", ""),
    ...names.slice(2).map((name) => attachmentFile(name)),
  ]);
  // The title counts what was left out, so it reads true beside the rest.
  const notice = await screen.findByRole("dialog", {
    name: "Could not attach 1 of 5 files",
  });
  expect(notice).toHaveAccessibleDescription("cloud-placeholder.png is empty.");
  // The chips fade in.
  for (const name of names)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: `Remove ${name}` }),
      ).toBeVisible(),
    );
  expect(
    screen.queryByRole("button", { name: "Remove cloud-placeholder.png" }),
  ).toBeNull();
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
});

it("counts every picked file when none of several can be attached", async () => {
  const h = await mountUploadComposer();
  pickAttachments(h.container, [
    attachmentFile("a.png", ""),
    attachmentFile("b.png", ""),
  ]);
  const notice = await screen.findByRole("dialog", {
    name: "Could not attach 2 files",
  });
  expect(notice).toHaveAccessibleDescription("a.png, b.png are empty.");
  expect(h.uploadCalls).toHaveLength(0);
});

it.each([
  {
    folders: ["top-recipes"],
    empty: [],
    title: "Could not attach folder",
    description: "top-recipes is a folder. Folders can’t be attached.",
  },
  {
    folders: ["photos", "drafts"],
    empty: [],
    title: "Could not attach 2 folders",
    description: "photos, drafts are folders. Folders can’t be attached.",
  },
  {
    folders: ["top-recipes"],
    empty: ["empty.txt"],
    title: "Could not attach 2 items",
    description:
      "top-recipes is a folder. Folders can’t be attached. empty.txt is empty.",
  },
  // An empty file is still an empty file, however it arrives.
  {
    folders: [],
    empty: ["empty.txt"],
    title: "Could not attach file",
    description: "empty.txt is empty.",
  },
])(
  "reports dropped folders $folders and empty files $empty as $title",
  async ({ folders, empty, title, description }) => {
    const h = await mountUploadComposer();
    const dropped = folders.map((name) => attachmentFile(name, ""));
    dropFiles(
      h.form(),
      [...dropped, ...empty.map((name) => attachmentFile(name, ""))],
      dropped,
    );
    const notice = await screen.findByRole("dialog", { name: title });
    expect(notice).toHaveAccessibleDescription(description);
    expect(h.uploadCalls).toHaveLength(0);
  },
);

it("attaches the files dropped beside a folder and names the folder in one notice", async () => {
  const h = await mountUploadComposer();
  const folder = attachmentFile("top-recipes", "");
  dropFiles(
    h.form(),
    [attachmentFile("one.txt"), folder, attachmentFile("two.txt")],
    [folder],
  );
  const notice = await screen.findByRole("dialog", {
    name: "Could not attach 1 of 3 items",
  });
  expect(notice).toHaveAccessibleDescription(
    "top-recipes is a folder. Folders can’t be attached.",
  );
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  // The chips fade in.
  for (const name of ["one.txt", "two.txt"])
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: `Remove ${name}` }),
      ).toBeVisible(),
    );
  expect(
    screen.queryByRole("button", { name: "Remove top-recipes" }),
  ).toBeNull();
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
});

const executable = (name: string) =>
  new File(["MZ"], name, { type: "application/x-msdownload" });
const chipErrors = () =>
  screen.getAllByRole("alert").map((node) => node.textContent);

it.each(["drop", "picker", "paste"])(
  "admits a file of any type by %s and, when the relay refuses its type, says so in a notice and on its chip",
  async (intake) => {
    // No file type is refused on the way in; only the relay knows what it takes.
    const h = await mountUploadComposer();
    const file = executable("setup.exe");
    if (intake === "drop") dropFiles(h.form(), [file]);
    else if (intake === "picker") pickAttachments(h.container, [file]);
    else attachByPaste(h.input(), file);
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      h.uploadCalls[0]?.result.reject(new UploadError("type"));
    });
    expect(
      await screen.findByRole("dialog", { name: "Could not attach file" }),
    ).toHaveAccessibleDescription("setup.exe isn’t a supported file type.");
    expect(chipErrors()).toEqual([
      `setup.exe: ${UPLOAD_FAILURES.type} Remove it to send.`,
    ]);
    // The same bytes would be refused again, so the chip offers only Remove.
    expect(
      screen.queryByRole("button", { name: "Retry setup.exe" }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Remove setup.exe" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
);

it("names every file of a drop the relay refuses for its type in one notice, apart from the drop's folder notice", async () => {
  const h = await mountUploadComposer();
  const folder = attachmentFile("top-recipes", "");
  dropFiles(
    h.form(),
    [folder, executable("a.exe"), executable("b.exe"), attachmentFile()],
    [folder],
  );
  const folderNotice = await screen.findByRole("dialog", {
    name: "Could not attach 1 of 4 items",
  });
  // Files upload one at a time, so the refusals arrive one at a time.
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(async () => {
    h.uploadCalls[0]?.result.reject(new UploadError("type"));
  });
  expect(
    await screen.findByRole("dialog", { name: "Could not attach file" }),
  ).toHaveAccessibleDescription("a.exe isn’t a supported file type.");
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  await act(async () => {
    h.uploadCalls[1]?.result.reject(new UploadError("type"));
  });
  const notice = await screen.findByRole("dialog", {
    name: "Could not attach 2 files",
  });
  expect(notice).toHaveAccessibleDescription(
    "a.exe, b.exe aren’t supported file types.",
  );
  expect(screen.getAllByRole("dialog")).toHaveLength(2);
  expect(folderNotice).toHaveAccessibleDescription(
    "top-recipes is a folder. Folders can’t be attached.",
  );
  // The file the relay takes still attaches.
  await waitFor(() => expect(h.uploadCalls).toHaveLength(3));
  await act(async () => h.uploadCalls[2]?.result.resolve(uploadDescriptor()));
  expect(chipErrors()).toEqual([
    `a.exe: ${UPLOAD_FAILURES.type} Remove it to send.`,
    `b.exe: ${UPLOAD_FAILURES.type} Remove it to send.`,
  ]);
  // Dismissing the notice leaves the chips, and does not bring it back.
  // A click event: jsdom has no pointer capture for the stack's swipe handler.
  fireEvent.click(
    within(notice).getByRole("button", { name: "Dismiss notification" }),
  );
  await waitFor(() =>
    expect(screen.getAllByRole("dialog")).toEqual([folderNotice]),
  );
  expect(chipErrors()).toHaveLength(2);
});

it.each([new UploadError("size"), new TypeError("Failed to fetch")])(
  "keeps an upload that fails for another reason on its chip with Retry, without the type notice: $message",
  async (failure) => {
    const h = await mountUploadComposer();
    dropFiles(h.form(), [executable("setup.exe")]);
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    await act(async () => {
      h.uploadCalls[0]?.result.reject(failure);
    });
    // The chip's error and the notice come from the same draft update.
    await waitFor(() =>
      expect(chipErrors()).toEqual([`setup.exe: ${failure.message}`]),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    // The chips fade in.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Retry setup.exe" }),
      ).toBeVisible(),
    );
  },
);

it("names only the newly refused file once the type notice was dismissed", async () => {
  const h = await mountUploadComposer();
  dropFiles(h.form(), [executable("a.exe"), executable("b.exe")]);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(async () => {
    h.uploadCalls[0]?.result.reject(new UploadError("type"));
  });
  // A click event: jsdom has no pointer capture for the stack's swipe handler.
  fireEvent.click(
    within(
      await screen.findByRole("dialog", { name: "Could not attach file" }),
    ).getByRole("button", { name: "Dismiss notification" }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  await act(async () => {
    h.uploadCalls[1]?.result.reject(new UploadError("type"));
  });
  expect(
    await screen.findByRole("dialog", { name: "Could not attach file" }),
  ).toHaveAccessibleDescription("b.exe isn’t a supported file type.");
  expect(chipErrors()).toHaveLength(2);
});

it.each([
  ["another tab is selected", true, false],
  ["its conversation is not presented", false, true],
])(
  "holds the type notice of a composer that stays mounted while %s, until it is shown",
  async (_, presented, shown) => {
    const h = await mountUploadComposer();
    dropFiles(h.form(), [executable("setup.exe")]);
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    // The upload continues there, and the shared notice stack would show its
    // refusal over whichever conversation is on screen.
    h.present(presented, shown);
    await act(async () => {
      h.uploadCalls[0]?.result.reject(new UploadError("type"));
    });
    await waitFor(() =>
      expect(chipErrors()).toEqual([
        `setup.exe: ${UPLOAD_FAILURES.type} Remove it to send.`,
      ]),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    h.present(true);
    expect(
      await screen.findByRole("dialog", { name: "Could not attach file" }),
    ).toHaveAccessibleDescription("setup.exe isn’t a supported file type.");
    // Covered again before it is dismissed, it returns once more.
    h.present(presented, shown);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    h.present(true);
    expect(
      await screen.findByRole("dialog", { name: "Could not attach file" }),
    ).toBeVisible();
  },
);

it("does not raise the type notice again for a draft that returns with a refused file", async () => {
  const h = await mountUploadComposer();
  dropFiles(h.form(), [executable("setup.exe")]);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(async () => {
    h.uploadCalls[0]?.result.reject(new UploadError("type"));
  });
  await screen.findByRole("dialog", { name: "Could not attach file" });
  h.unmount();
  expect(screen.queryByRole("dialog")).toBeNull();
  render(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
    />,
    { reactStrictMode: true, wrapper: ToastProvider },
  );
  // The chip still says why the draft cannot send.
  await waitFor(() =>
    expect(chipErrors()).toEqual([
      `setup.exe: ${UPLOAD_FAILURES.type} Remove it to send.`,
    ]),
  );
  // A notice would be mounted by the render that shows the chip.
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry setup.exe" })).toBeNull();
});

it.each(["mounted", "returned to after the failure"])(
  "leaves a type refused during a background send to that send's notice (composer %s)",
  async (composer) => {
    const h = await mountUploadComposer();
    attachByPaste(h.input(), executable("setup.exe"));
    await waitFor(() => expect(h.send()).toBeEnabled());
    fireEvent.click(h.send());
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    const away = composer !== "mounted";
    if (away) h.unmount();
    await act(async () => {
      h.uploadCalls[0]?.result.reject(new UploadError("type"));
    });
    if (away)
      render(
        <MessageComposer
          session={h.owner.session}
          scope={h.scope}
          channelId="channel"
          channelName="General"
        />,
        { reactStrictMode: true, wrapper: ToastProvider },
      );
    // The restored file's chip says why, without Retry.
    await waitFor(() =>
      expect(chipErrors()).toEqual([
        `setup.exe: ${UPLOAD_FAILURES.type} Remove it to send.`,
      ]),
    );
    expect(
      screen.queryByRole("button", { name: "Retry setup.exe" }),
    ).toBeNull();
    // One notice for the one failure: the send's, which names the conversation.
    const notice = await screen.findByRole("dialog", {
      name: "Upload to #General failed",
    });
    // It is the only notice, so it names the file as the composer's would.
    expect(notice).toHaveAccessibleDescription(
      "setup.exe isn’t a supported file type.",
    );
    await act(async () => {});
    expect(screen.getAllByRole("dialog")).toEqual([notice]);
  },
);

it("does not focus after a picker upload fails or is later retried", async () => {
  const h = await mountUploadComposer();
  const trigger = screen.getByRole("button", { name: "Attach files" });
  trigger.focus();
  pickAttachments(h.container, [attachmentFile()]);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(() => h.uploadCalls[0]?.result.reject(new Error("offline")));
  expect(trigger).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Retry notes.txt" }));
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  await act(() => h.uploadCalls[1]?.result.resolve(uploadDescriptor()));
  expect(trigger).toHaveFocus();
});

it("starts no queued upload while its workspace is held", async () => {
  const h = await mountUploadComposer();
  pickAttachments(h.container, [
    attachmentFile("one.txt"),
    attachmentFile("two.txt"),
  ]);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  h.hold(true);
  await act(() => h.uploadCalls[0]?.result.resolve(uploadDescriptor()));
  expect(h.uploadCalls).toHaveLength(1);
  h.hold(false);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
});

it("holds queued uploads from the commit that holds Send", async () => {
  const h = await mountUploadComposer();
  pickAttachments(h.container, [
    attachmentFile("one.txt"),
    attachmentFile("two.txt"),
  ]);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  // The queue moves on in the commit that holds Send, before passive effects.
  let next: string | undefined;
  h.hold(true, () => {
    h.files().remove(h.files().snapshot()[0]?.id ?? "");
    next = h.files().snapshot()[0]?.status;
  });
  expect(next).toBe("queued");
  await act(async () => {});
  expect(h.uploadCalls).toHaveLength(1);
  h.hold(false);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  expect(h.uploadCalls[1]?.file.name).toBe("two.txt");
});

it("starts no queued upload when the only held composer closes", async () => {
  const h = await mountUploadComposer();
  pickAttachments(h.container, [attachmentFile("one.txt")]);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  let closing: string | undefined;
  // The file's state as the composer closes, before its passive cleanup.
  h.hold(true, () => () => {
    closing = h.files().snapshot()[0]?.status;
  });
  expect(h.uploadCalls[0]?.signal.aborted).toBe(true);
  h.unmount();
  expect(closing).toBe("queued");
  await act(async () => {});
  expect(h.uploadCalls).toHaveLength(1);
});

it.each([
  ["a held composer, then a confirmed one", true],
  ["a confirmed composer, then a held one", false],
])(
  "uploads a shared draft's files only once no composer holds them: %s",
  async (_, heldFirst) => {
    const h = await mountUploadComposer();
    pickAttachments(h.container, [attachmentFile("one.txt")]);
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    if (heldFirst) {
      h.hold(true);
      h.twin(false);
    } else h.twin(true);
    await act(async () => {});
    expect(h.uploadCalls[0]?.signal.aborted).toBe(true);
    expect(h.uploadCalls).toHaveLength(1);
    if (heldFirst) h.hold(false);
    else h.twin(undefined);
    await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
    expect(h.uploadCalls[1]?.file.name).toBe("one.txt");
  },
);

it("retries no upload while its workspace is held", async () => {
  const h = await mountUploadComposer();
  pickAttachments(h.container, [attachmentFile()]);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(() => h.uploadCalls[0]?.result.reject(new Error("offline")));
  h.hold(true);
  fireEvent.click(screen.getByRole("button", { name: "Retry notes.txt" }));
  h.hold(false);
  expect(h.uploadCalls).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Retry notes.txt" }));
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
});

it.each(["inactive", "hidden"])(
  "cancels picker focus when the conversation becomes %s, including a warm return",
  async (state) => {
    const h = await mountUploadComposer();
    const trigger = screen.getByRole("button", { name: "Attach files" });
    trigger.focus();
    pickAttachments(h.container, [attachmentFile()]);
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    h.present(state !== "inactive", state !== "hidden");
    h.present(true);
    screen.getByRole("button", { name: "Attach files" }).focus();
    await act(() => h.uploadCalls[0]?.result.resolve(uploadDescriptor()));
    expect(screen.getByRole("button", { name: "Attach files" })).toHaveFocus();
  },
);

it("preserves deliberate focus changes even when focus returns to the picker trigger", async () => {
  const h = await mountUploadComposer();
  const trigger = screen.getByRole("button", { name: "Attach files" });
  trigger.focus();
  pickAttachments(h.container, [attachmentFile()]);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  h.input().focus();
  trigger.focus();
  await act(() => h.uploadCalls[0]?.result.resolve(uploadDescriptor()));
  expect(trigger).toHaveFocus();
});

it("does not focus a replacement composer after a late picker completion", async () => {
  const h = await mountUploadComposer();
  screen.getByRole("button", { name: "Attach files" }).focus();
  pickAttachments(h.container, [attachmentFile()]);
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  h.unmount();
  const next = await mountUploadComposer();
  const trigger = within(next.container).getByRole("button", {
    name: "Attach files",
  });
  trigger.focus();
  await act(() => h.uploadCalls[0]?.result.resolve(uploadDescriptor()));
  expect(trigger).toHaveFocus();
});

it.each([attachByPaste, attachByDrop])(
  "keeps existing focus behavior for %s uploads",
  async (attach) => {
    const h = await mountUploadComposer();
    const trigger = screen.getByRole("button", { name: "Attach files" });
    trigger.focus();
    attach(h.form());
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    await act(() => h.uploadCalls[0]?.result.resolve(uploadDescriptor()));
    expect(trigger).toHaveFocus();
  },
);

it("pauses while disabled and resumes attachment Send without Retry when re-enabled", async () => {
  const h = await mountUploadComposer();
  fireEvent.change(h.input(), { target: { value: "Keep my files" } });
  attachByPaste(h.input(), attachmentFile("paused.txt"));
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  const tree = (disabled: boolean) => (
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
      disabled={disabled}
    />
  );
  h.rerender(tree(true));
  expect(h.uploadCalls[0]?.signal.aborted).toBe(true);
  expect(screen.queryByRole("button", { name: "Retry paused.txt" })).toBeNull();
  expect(h.send()).toBeDisabled();
  h.rerender(tree(false));
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  expect(h.send()).toBeEnabled();
  fireEvent.click(h.send());
  await act(async () =>
    h.uploadCalls[1]?.result.resolve(uploadDescriptor("paused.txt")),
  );
  await waitFor(() => expect(h.publish).toHaveBeenCalledOnce());
  expect(h.uploadCalls).toHaveLength(2);
});

it("starts picker, paste and drop uploads eagerly and publishes only after Send", async () => {
  const h = await mountUploadComposer();
  const picker =
    h.container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!picker) throw new Error("Missing attachment picker");
  const picked = attachmentFile("picker.txt");
  Object.defineProperty(picker, "files", {
    value: [picked],
    configurable: true,
  });
  fireEvent.change(picker);
  attachByPaste(h.input(), attachmentFile("pasted.txt"));
  attachByDrop(h.form(), attachmentFile("dropped.txt"));
  await waitFor(() =>
    expect(within(h.form()).getAllByText(/\.txt$/)).toHaveLength(3),
  );
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  expect(h.sign).not.toHaveBeenCalled();
  expect(h.publish).not.toHaveBeenCalled();

  fireEvent.click(h.send());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  expect(h.uploadCalls[0]?.file.name).toBe("picker.txt");
  expect(screen.queryByText("Adding agent to this channel…")).toBeNull();
  // Send hands the files to the background upload and frees the composer.
  await waitFor(() =>
    expect(within(h.form()).queryAllByText(/\.txt$/)).toHaveLength(0),
  );
  expect(screen.getByText("Uploading to #General")).toHaveAttribute(
    "role",
    "status",
  );
  const bar = screen.getByRole("progressbar", {
    name: "Uploading to #General",
  });
  expect(h.input()).toBeEnabled();
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("picker.txt"));
  });
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  // Without byte reports, a finished file does not step the bar to 33%.
  expect(bar).not.toHaveAttribute("aria-valuenow");
  act(() => h.uploadCalls[1]?.progress?.(4, 5));
  // The third file is not prepared yet; its transfer total is unknown.
  expect(bar).not.toHaveAttribute("aria-valuenow");
  expect(screen.queryByText(/%|\d/)).toBeNull();
  await act(async () => {
    h.uploadCalls[1]?.result.resolve(uploadDescriptor("pasted.txt"));
  });
  await waitFor(() => expect(h.uploadCalls).toHaveLength(3));
  await act(async () => {
    h.uploadCalls[2]?.result.resolve(uploadDescriptor("dropped.txt"));
  });
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
  expect(h.sign).toHaveBeenCalledTimes(1);
  expect(h.publish.mock.calls[0]?.[0].content).toContain(
    "[picker.txt](<https://relay.example.test/media/",
  );
  expect(h.publish.mock.calls[0]?.[0].content).toContain("[pasted.txt](<");
  expect(h.publish.mock.calls[0]?.[0].content).toContain("[dropped.txt](<");
  expect(screen.queryByText(/^Uploading/)).toBeNull();
});

it.each([false, true])(
  "restores failed background upload before inserting any next-draft default (default=%s)",
  async (tagged) => {
    const agent = { pubkey: "b".repeat(64), name: "Honey" };
    const h = await mountUploadComposer(
      tagged
        ? {
            members: [agent.pubkey],
            defaultMention: agent,
            requireMention: true,
          }
        : {},
    );
    if (tagged) await waitFor(() => expect(h.input()).toHaveValue("@Honey "));
    attachByPaste(h.input(), attachmentFile("metadata.txt"));
    await waitFor(() =>
      expect(within(h.form()).getByText("metadata.txt")).toBeVisible(),
    );
    // jsdom cannot place a pointer caret around the inserted chip. Exercise
    // keyboard continuation at the editor's own end without a synthetic click.
    const editor = screen.getByRole<ComposerInputElement>("textbox");
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
    await userEvent.type(h.input(), "caption", { skipClick: true });

    fireEvent.click(h.send());
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    await act(async () => {
      h.uploadCalls[0]?.result.reject(new UploadError("metadata"));
    });
    await waitFor(() =>
      expect(
        screen.getAllByRole("alert").map((node) => node.textContent),
      ).toEqual([`metadata.txt: ${UPLOAD_FAILURES.metadata}`]),
    );
    expect(
      screen.getByRole("dialog", { name: "Upload to #General failed" }),
    ).toHaveAccessibleDescription(UPLOAD_FAILURES.metadata);
    expect(h.input()).toHaveValue(tagged ? "@Honey caption" : "caption");
    expect(h.publish).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("button", { name: "Remove metadata.txt" }),
    );
    expect(h.input()).toHaveFocus();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(h.form()).queryByText("metadata.txt"),
      ).not.toBeInTheDocument(),
    );
  },
);

// Remounting after the failure covers the usual leave-and-return case: the
// recovery lands with no mounted listener and must wait for the composer.
it.each(["never", "before the failure", "after the failure"])(
  "restores the model and effort picks of a failed background upload (remounted: %s)",
  async (remounted) => {
    // Snapshots are stable, as the service's are.
    const snapshot = {
      status: "ready",
      agents: [
        {
          key: first.pubkey,
          pubkey: first.pubkey,
          name: "Honey",
          type: "test/agent",
        },
      ],
    };
    const models = {
      current: "fast",
      models: [
        {
          id: "fast",
          label: "Fast",
          efforts: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
        },
      ],
    };
    const types = [{ key: "test/agent", models: () => models }];
    const agents = {
      find: (pubkey: string) =>
        snapshot.agents.find((agent) => agent.pubkey === pubkey),
      joinable: () => [],
      sessionState: () => "unavailable" as const,
      subscribe: () => () => {},
      snapshot: () => snapshot,
      types: () => types,
    } as unknown as Agents;
    const extensions = {
      tools: firstMentionTool,
      inline: { snapshot: () => [], subscribe: () => () => {} },
    };
    const h = await mountUploadComposer({
      agents,
      members: [first.pubkey],
      extensions,
    });
    const picker = () =>
      screen.findByRole("button", {
        name: /Model.*effort/,
      });
    attachByPaste(h.input(), attachmentFile("tuned.txt"));
    await userEvent.type(h.input(), "think hard");
    await userEvent.click(screen.getByRole("button", { name: "First Honey" }));
    await userEvent.click(await picker());
    const slider = await screen.findByLabelText("Effort for Honey's next run");
    slider.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(slider).toHaveAttribute("aria-valuetext", "High");
    await userEvent.keyboard("{Escape}");
    fireEvent.click(h.send());
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));

    let container = h.container;
    if (remounted !== "never") h.unmount();
    const remount = () => {
      container = render(
        <AgentsContext.Provider value={agents}>
          <MessageComposer
            session={h.owner.session}
            scope={h.scope}
            channelId="channel"
            channelName="General"
            extensions={extensions}
          />
        </AgentsContext.Provider>,
        { wrapper: ToastProvider },
      ).container;
    };
    if (remounted === "before the failure") remount();
    await act(async () => {
      h.uploadCalls[0]?.result.reject(new Error("offline"));
    });
    if (remounted === "after the failure") remount();
    const input = () => within(container).getByRole("textbox");
    await waitFor(() => expect(input()).toHaveValue("think hard@Honey "));
    await waitFor(() =>
      expect(within(container).getByText("tuned.txt")).toBeVisible(),
    );
    // The restored draft brings its pick back with it, not the default run.
    const button = await picker();
    expect(button).toHaveAttribute("data-selected");
    await userEvent.hover(button);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "next run: High",
    );
    await userEvent.unhover(button);
    expect(h.publish).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("button", { name: "Retry tuned.txt" }),
    );
    fireEvent.click(
      within(container).getByRole("button", { name: "Send message" }),
    );
    await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
    await act(async () => {
      h.uploadCalls[1]?.result.resolve(uploadDescriptor("tuned.txt"));
    });
    await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
    expect(h.publish.mock.calls[0]?.[0].tags).toEqual(
      expect.arrayContaining([
        ["p", first.pubkey],
        ["effort", first.pubkey, "high"],
      ]),
    );
  },
);

it.each(["cleanup", "restore"] as const)(
  "retains a failed attachment send until %s storage recovers",
  async (phase) => {
    const h = await mountUploadComposer();
    attachByPaste(h.input(), attachmentFile("retained.txt"));
    await userEvent.type(h.input(), "recover this caption");
    act(() => h.input().blur());
    const key = `buzz-view.v1:${JSON.stringify([h.scope, "draft:channel"])}`;
    const original = Storage.prototype.setItem;
    let failWrites = phase === "cleanup";
    const write = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, name, value) {
        if (name === key && failWrites) throw Error("storage full");
        return original.call(this, name, value);
      });
    try {
      fireEvent.click(h.send());
      await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
      if (phase === "cleanup") {
        expect(h.input()).toHaveAttribute("contenteditable", "false");
        expect(readView(h.scope, "draft:channel", null)).toMatchObject({
          text: "recover this caption",
        });
      }
      if (phase === "restore") {
        expect(readView(h.scope, "draft:channel", null)).toMatchObject({
          text: "",
        });
        failWrites = true;
      }
      await act(async () =>
        h.uploadCalls[0]?.result.reject(new Error("upload unavailable")),
      );
      if (phase === "restore") {
        await screen.findByRole("button", {
          name: "Retry failed send recovery",
        });
        expect(
          screen.getByText(/^Could not restore the failed send to #General\./),
        ).toBeVisible();
        expect(h.input()).toHaveValue("");
        failWrites = false;
        await userEvent.click(
          screen.getByRole("button", { name: "Retry failed send recovery" }),
        );
      } else {
        await waitFor(() =>
          expect(h.input()).toHaveValue("recover this caption"),
        );
      }
      await waitFor(() =>
        expect(h.input()).toHaveValue("recover this caption"),
      );
      await waitFor(() =>
        expect(within(h.form()).getByText("retained.txt")).toBeVisible(),
      );
      expect(
        screen.queryByRole("button", { name: "Retry draft cleanup" }),
      ).toBeNull();
      expect(h.publish).not.toHaveBeenCalled();
    } finally {
      write.mockRestore();
    }
  },
);

it("offers emoji catalog refresh after an attachment publication fails preparation", async () => {
  let available = false;
  const h = await mountUploadComposer({
    emojiRead: async () => {
      if (!available) throw Error("catalog offline");
      return [];
    },
  });
  await waitFor(() =>
    expect(h.owner.session.emoji.snapshot().status).toBe("error"),
  );
  attachByPaste(h.input(), attachmentFile("emoji.txt"));
  await userEvent.type(h.input(), "caption :party:");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(async () =>
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("emoji.txt")),
  );
  await waitFor(() => expect(h.input()).toHaveValue("caption :party:"));
  expect(within(h.form()).getByRole("alert")).toHaveTextContent(
    "Community emoji isn't ready",
  );
  // The refused send retried the catalog; recovery is offered once that fails.
  expect(
    await screen.findByRole("button", { name: "Retry message preparation" }),
  ).toBeVisible();
  // The retained refusal stays accurate once that retry has failed.
  expect(h.owner.session.emoji.snapshot().status).toBe("error");
  expect(within(h.form()).getByRole("alert")).toHaveTextContent(
    "Community emoji isn't ready. Your draft is kept; try sending again shortly.",
  );
  available = true;
  fireEvent.click(
    screen.getByRole("button", { name: "Retry message preparation" }),
  );
  await waitFor(() =>
    expect(h.owner.session.emoji.snapshot().status).toBe("ready"),
  );
  expect(h.input()).toHaveValue("caption :party:");
  await waitFor(() =>
    expect(within(h.form()).getByText("emoji.txt")).toBeVisible(),
  );
  expect(h.publish).not.toHaveBeenCalled();
});

it("sends once the catalog retry started by a refused emoji send loads", async () => {
  let available = false;
  const h = await mountUploadComposer({
    emojiRead: async () => {
      if (!available) throw Error("catalog offline");
      return [];
    },
  });
  await waitFor(() =>
    expect(h.owner.session.emoji.snapshot().status).toBe("error"),
  );
  available = true;
  await userEvent.type(h.input(), ":party:");
  fireEvent.click(h.send());
  expect(within(h.form()).getByRole("alert")).toHaveTextContent(
    "Community emoji isn't ready. Your draft is kept; try sending again shortly.",
  );
  await waitFor(() =>
    expect(h.owner.session.emoji.snapshot().status).toBe("ready"),
  );
  expect(
    screen.queryByRole("button", { name: "Retry message preparation" }),
  ).toBeNull();
  expect(h.input()).toHaveValue(":party:");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
  expect(within(h.form()).queryByRole("alert")).toBeNull();
});

it("does not overwrite a later local edit when a background upload fails", async () => {
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile("original.txt"));
  await userEvent.type(h.input(), "original caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await userEvent.type(h.input(), "later work");
  await act(async () => h.uploadCalls[0]?.result.reject(new Error("offline")));
  expect(h.input()).toHaveValue("later work");
  expect(readView(h.scope, "draft:channel", null)).toMatchObject({
    text: "later work",
  });
  expect(
    await screen.findByText(
      /^Failed send to #General was kept because its draft changed\./,
    ),
  ).toBeVisible();
  const retry = await screen.findByRole("button", {
    name: "Retry failed send recovery",
  });
  await userEvent.click(retry);
  expect(h.input()).toHaveValue("later work");
  await userEvent.clear(h.input());
  await userEvent.click(retry);
  await waitFor(() => expect(h.input()).toHaveValue("original caption"));
  await waitFor(() =>
    expect(within(h.form()).getByText("original.txt")).toBeVisible(),
  );
  expect(
    screen.queryByRole("button", { name: "Retry failed send recovery" }),
  ).toBeNull();
  expect(h.publish).not.toHaveBeenCalled();
});

it("reconciles failed-cleanup recovery after remount before stale cleanup can overwrite the caption", async () => {
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile("retained.txt"));
  await userEvent.type(h.input(), "recover this caption");
  act(() => h.input().blur());
  const key = `buzz-view.v1:${JSON.stringify([h.scope, "draft:channel"])}`;
  const original = Storage.prototype.setItem;
  let failCleanup = true;
  const write = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, name, value) {
      if (name === key && failCleanup) throw Error("storage full");
      return original.call(this, name, value);
    });
  try {
    fireEvent.click(h.send());
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    expect(h.input()).toHaveAttribute("contenteditable", "false");
    h.unmount();
    const again = render(
      <MessageComposer
        session={h.owner.session}
        scope={h.scope}
        channelId="channel"
        channelName="General"
      />,
      { wrapper: ToastProvider },
    );
    const replacement = within(again.container).getByRole("textbox");
    expect(replacement).toHaveAttribute("contenteditable", "false");
    failCleanup = false;
    await act(async () =>
      h.uploadCalls[0]?.result.reject(new Error("offline")),
    );
    await waitFor(() =>
      expect(replacement).toHaveValue("recover this caption"),
    );
    expect(replacement).toHaveAttribute("contenteditable", "true");
    await waitFor(() =>
      expect(within(again.container).getByText("retained.txt")).toBeVisible(),
    );
    expect(
      within(again.container).queryByRole("button", {
        name: "Retry draft cleanup",
      }),
    ).toBeNull();
    await userEvent.type(replacement, " again");
    expect(replacement).toHaveValue(" againrecover this caption");
    act(() => replacement.blur());
    expect(readView(h.scope, "draft:channel", null)).toMatchObject({
      text: " againrecover this caption",
    });
    expect(h.publish).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
  }
});

it("retains a remounted later edit conflict until clearing it and explicitly retrying recovery", async () => {
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile("original.txt"));
  await userEvent.type(h.input(), "original caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  h.unmount();
  const again = render(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
    />,
    { wrapper: ToastProvider },
  );
  const replacement = within(again.container).getByRole("textbox");
  await userEvent.type(replacement, "later edit");
  await act(async () => h.uploadCalls[0]?.result.reject(new Error("offline")));
  const retry = await screen.findByRole("button", {
    name: "Retry failed send recovery",
  });
  expect(replacement).toHaveValue("later edit");
  await userEvent.click(retry);
  expect(replacement).toHaveValue("later edit");
  expect(within(again.container).queryByText("original.txt")).toBeNull();
  await userEvent.clear(replacement);
  // Retrying must respect the clear even if its save is still pending.
  await userEvent.click(retry);
  await waitFor(() => expect(replacement).toHaveValue("original caption"));
  expect(replacement).toHaveAttribute("contenteditable", "true");
  await waitFor(() =>
    expect(within(again.container).getByText("original.txt")).toBeVisible(),
  );
  expect(
    screen.queryByRole("button", { name: "Retry failed send recovery" }),
  ).toBeNull();
  expect(h.publish).not.toHaveBeenCalled();
});

it("does not replace an active message edit when a remounted upload recovers", async () => {
  const h = await mountUploadComposer({ editable: true });
  attachByPaste(h.input(), attachmentFile("original.txt"));
  await userEvent.type(h.input(), "original caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  h.unmount();
  const viewer = h.owner.session.viewer;
  if (!viewer) throw new Error("Expected upload viewer");
  const row = editableMessage({ authorId: viewer });
  const again = render(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
      editMessages={[row]}
    />,
    { wrapper: ToastProvider },
  );
  const replacement = within(again.container).getByRole("textbox");
  fireEvent.keyDown(replacement, { key: "ArrowUp" });
  expect(replacement).toHaveAccessibleName("Edit message");
  expect(replacement).toHaveValue("Original message");
  await act(async () => h.uploadCalls[0]?.result.reject(new Error("offline")));
  expect(replacement).toHaveAccessibleName("Edit message");
  expect(replacement).toHaveValue("Original message");
  expect(readView(h.scope, "draft:channel", null)).toMatchObject({
    text: "original caption",
  });
  fireEvent.click(
    within(again.container).getByRole("button", { name: "Cancel edit" }),
  );
  await waitFor(() => expect(replacement).toHaveValue("original caption"));
  await waitFor(() =>
    expect(within(again.container).getByText("original.txt")).toBeVisible(),
  );
  expect(h.publish).not.toHaveBeenCalled();
});

it("defers a failed upload recovery until an empty active message edit ends", async () => {
  const h = await mountUploadComposer({ editable: true });
  attachByPaste(h.input(), attachmentFile("original.txt"));
  await userEvent.type(h.input(), "original caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  const viewer = h.owner.session.viewer;
  if (!viewer) throw new Error("Expected upload viewer");
  const row = editableMessage({ authorId: viewer });
  h.rerender(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
      editMessages={[row]}
    />,
  );
  const editor = h.input();
  fireEvent.keyDown(editor, { key: "ArrowUp" });
  expect(editor).toHaveAccessibleName("Edit message");
  await userEvent.clear(editor);
  expect(editor).toHaveValue("");
  await act(async () => h.uploadCalls[0]?.result.reject(new Error("offline")));
  expect(editor).toHaveAccessibleName("Edit message");
  expect(editor).toHaveValue("");
  expect(within(h.form()).queryByText("original.txt")).toBeNull();
  expect(readView(h.scope, "draft:channel", null)).toMatchObject({
    text: "original caption",
  });
  fireEvent.click(
    within(h.form()).getByRole("button", { name: "Save changes" }),
  );
  expect(h.publish).not.toHaveBeenCalled();
  fireEvent.click(
    within(h.form()).getByRole("button", { name: "Cancel edit" }),
  );
  await waitFor(() => expect(editor).toHaveValue("original caption"));
  await waitFor(() =>
    expect(within(h.form()).getByText("original.txt")).toBeVisible(),
  );
});

it("retains preparation retry when recovery is deferred by an edit then unmounted", async () => {
  const h = await mountUploadComposer({
    editable: true,
    emojiRead: async () => {
      throw Error("catalog offline");
    },
  });
  await waitFor(() =>
    expect(h.owner.session.emoji.snapshot().status).toBe("error"),
  );
  attachByPaste(h.input(), attachmentFile("edit-remount.txt"));
  await userEvent.type(h.input(), "caption :party:");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  const viewer = h.owner.session.viewer;
  if (!viewer) throw new Error("Expected upload viewer");
  const row = editableMessage({ authorId: viewer });
  h.rerender(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
      editMessages={[row]}
    />,
  );
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  await userEvent.clear(h.input());
  await act(async () =>
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("edit-remount.txt")),
  );
  expect(h.input()).toHaveAccessibleName("Edit message");
  await waitFor(() =>
    expect(h.owner.session.emoji.snapshot().status).toBe("error"),
  );
  expect(
    within(h.form()).queryByRole("button", {
      name: "Retry message preparation",
    }),
  ).toBeNull();
  h.unmount();
  const returned = render(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
      editMessages={[row]}
    />,
    { wrapper: ToastProvider },
  );
  const composer = within(returned.container);
  expect(composer.getByRole("textbox")).toHaveValue("caption :party:");
  await waitFor(() =>
    expect(composer.getByText("edit-remount.txt")).toBeVisible(),
  );
  expect(composer.getByRole("alert")).toHaveTextContent(
    "Community emoji isn't ready",
  );
  // The refused send retried the catalog; recovery is offered once that fails.
  expect(
    await composer.findByRole("button", { name: "Retry message preparation" }),
  ).toBeVisible();
});

it("offers message preparation retry after a failed attachment send remounts", async () => {
  let available = false;
  const h = await mountUploadComposer({
    emojiRead: async () => {
      if (!available) throw Error("catalog offline");
      return [];
    },
  });
  await waitFor(() =>
    expect(h.owner.session.emoji.snapshot().status).toBe("error"),
  );
  attachByPaste(h.input(), attachmentFile("emoji-remount.txt"));
  await userEvent.type(h.input(), "caption :party:");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  h.unmount();
  await act(async () =>
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("emoji-remount.txt")),
  );
  const again = render(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
    />,
    { wrapper: ToastProvider },
  );
  const composer = within(again.container);
  await waitFor(() =>
    expect(composer.getByRole("textbox")).toHaveValue("caption :party:"),
  );
  await waitFor(() =>
    expect(composer.getByText("emoji-remount.txt")).toBeVisible(),
  );
  expect(composer.getByRole("alert")).toHaveTextContent(
    "Community emoji isn't ready",
  );
  // The refused send retried the catalog; recovery is offered once that fails.
  const retry = await composer.findByRole("button", {
    name: "Retry message preparation",
  });
  available = true;
  fireEvent.click(retry);
  await waitFor(() =>
    expect(h.owner.session.emoji.snapshot().status).toBe("ready"),
  );
  expect(composer.getByRole("textbox")).toHaveValue("caption :party:");
  await waitFor(() =>
    expect(composer.getByText("emoji-remount.txt")).toBeVisible(),
  );
  expect(h.publish).not.toHaveBeenCalled();
  again.unmount();
  const returned = render(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
    />,
    { wrapper: ToastProvider },
  );
  expect(
    within(returned.container).queryByRole("button", {
      name: "Retry message preparation",
    }),
  ).toBeNull();
  expect(within(returned.container).getByRole("textbox")).toHaveValue(
    "caption :party:",
  );
});

it("identifies failed filenames through retry and removal when service errors match", async () => {
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile("one.txt"));
  attachByPaste(h.input(), attachmentFile("two.txt"));
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(async () => {
    h.uploadCalls[0]?.result.reject(new Error("HTTP 503"));
  });
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  await act(async () => {
    h.uploadCalls[1]?.result.reject(new Error("HTTP 503"));
  });
  await waitFor(() =>
    expect(
      screen.getAllByRole("alert").map((node) => node.textContent),
    ).toEqual(["one.txt: HTTP 503", "two.txt: HTTP 503"]),
  );
  await userEvent.click(screen.getByRole("button", { name: "Retry one.txt" }));
  await waitFor(() => expect(h.uploadCalls).toHaveLength(3));
  await act(async () => {
    h.uploadCalls[2]?.result.reject(new Error("first failed again"));
  });
  await waitFor(() =>
    expect(
      screen.getAllByRole("alert").map((node) => node.textContent),
    ).toEqual(["one.txt: first failed again", "two.txt: HTTP 503"]),
  );
  await userEvent.click(screen.getByRole("button", { name: "Remove one.txt" }));
  expect(h.input()).toHaveFocus();
  expect(screen.getAllByRole("alert").map((node) => node.textContent)).toEqual([
    "two.txt: HTTP 503",
  ]);
  await waitFor(() =>
    expect(within(h.form()).queryByText("one.txt")).not.toBeInTheDocument(),
  );
  await waitFor(() =>
    expect(within(h.form()).getByText("two.txt")).toBeVisible(),
  );
  expect(h.publish).not.toHaveBeenCalled();
});

it("retains successful attachment uploads after a later file fails and retries only failed bytes", async () => {
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile("ready.txt"));
  attachByPaste(h.input(), attachmentFile("retry.txt"));
  await waitFor(() =>
    expect(within(h.form()).getAllByText(/\.txt$/)).toHaveLength(2),
  );
  await userEvent.type(h.input(), "caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("ready.txt"));
  });
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  await act(async () => {
    h.uploadCalls[1]?.result.reject(new Error("relay down"));
  });
  await screen.findAllByRole("alert");
  expect(screen.getAllByRole("alert").map((node) => node.textContent)).toEqual([
    "retry.txt: relay down",
  ]);
  expect(
    screen.getByRole("dialog", { name: "Upload to #General failed" }),
  ).toHaveAccessibleDescription("relay down");
  expect(h.input()).toHaveValue("caption");
  expect(h.publish).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole("button", { name: /Retry/ }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await waitFor(() => expect(h.uploadCalls).toHaveLength(3));
  await waitFor(() =>
    expect(within(h.form()).getByText(/Uploading/)).toBeVisible(),
  );
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(3));
  expect(h.uploadCalls[2]?.file.name).toBe("retry.txt");
  await act(async () => {
    h.uploadCalls[2]?.result.resolve(uploadDescriptor("retry.txt"));
  });
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
  expect(h.publish.mock.calls[0]?.[0].content).toContain("caption");
  expect(h.publish.mock.calls[0]?.[0].content).toContain("[ready.txt](<");
  expect(h.publish.mock.calls[0]?.[0].content).toContain("[retry.txt](<");
});

it("finishes a background send in its original channel after the composer unmounts", async () => {
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile("ready.txt"));
  attachByPaste(h.input(), attachmentFile("late.txt"));
  await waitFor(() =>
    expect(within(h.form()).getAllByText(/\.txt$/)).toHaveLength(2),
  );
  await userEvent.type(h.input(), "caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("ready.txt"));
  });
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));

  h.unmount();
  expect(h.uploadCalls[1]?.signal.aborted).toBe(false);
  await act(async () => {
    h.uploadCalls[1]?.result.resolve(uploadDescriptor("late.txt"));
  });
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
  const event = h.publish.mock.calls[0]?.[0];
  expect(event?.tags).toContainEqual(["h", "channel"]);
  expect(event?.content).toContain("caption");
  expect(event?.content).toContain("[ready.txt](<");
  expect(event?.content).toContain("[late.txt](<");
  expect(h.sign).toHaveBeenCalledTimes(1);
});

it("names a failed background send's channel in another conversation and opens it", async () => {
  const h = await mountUploadComposer();
  await h.otherMembership(true);
  attachByPaste(h.input(), attachmentFile("mockup.txt"));
  await userEvent.type(h.input(), "caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  const onOpenLink = vi.fn(() => true);
  const random = (
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="other"
      channelName="Random"
      onOpenLink={onOpenLink}
    />
  );
  h.rerender(random);
  expect(screen.getByText("Uploading to #General")).toHaveAttribute(
    "role",
    "status",
  );
  expect(
    screen.getByRole("button", { name: "Cancel upload to #General" }),
  ).toBeVisible();

  // A failure while no composer is mounted waits for the next one, named.
  h.rerender(null);
  await act(async () =>
    h.uploadCalls[0]?.result.reject(new Error("relay down")),
  );
  h.rerender(random);
  const notice = await screen.findByRole("dialog", {
    name: "Upload to #General failed",
  });
  expect(notice).toHaveAccessibleDescription("relay down");
  fireEvent.click(
    within(notice).getByRole("button", { name: "Open #General" }),
  );
  expect(onOpenLink).toHaveBeenCalledWith("buzz://channel/channel");
  await waitFor(() => expect(notice).not.toBeInTheDocument());

  h.rerender(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
    />,
  );
  await waitFor(() => expect(h.input()).toHaveValue("caption"));
  expect(within(h.form()).getByText("mockup.txt")).toBeVisible();
  expect(h.publish).not.toHaveBeenCalled();
});

it("keeps a background send on its original thread when the composer moves", async () => {
  const root = "b".repeat(64);
  const h = await mountUploadComposer({ threadRootId: root });
  attachByPaste(h.input(), attachmentFile());
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  h.rerender(
    <MessageComposer
      session={h.owner.session}
      scope={`https://relay.example.test:${h.owner.session.viewer}`}
      channelId="channel"
      channelName="General"
      threadRootId={"c".repeat(64)}
    />,
  );
  expect(h.uploadCalls[0]?.signal.aborted).toBe(false);
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor());
  });
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
  const tags = h.publish.mock.calls[0]?.[0].tags ?? [];
  expect(tags).toContainEqual(["e", root, "", "reply"]);
  expect(tags.flat()).not.toContain("c".repeat(64));
});

it("reports a background reply in the task that publishes it", async () => {
  const order: string[] = [];
  const h = await mountUploadComposer({
    threadRootId: "b".repeat(64),
    onSend: () => order.push("onSend"),
  });
  const outbox = h.owner.session.outbox;
  if (!outbox) throw new Error("Missing outbox");
  let queued = false;
  outbox.subscribe(() => {
    if (queued || !outbox.snapshot().length) return;
    queued = true;
    // React renders an external store's subscribers in a microtask.
    queueMicrotask(() => order.push("microtask"));
  });
  attachByPaste(h.input(), attachmentFile());
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor());
  });
  await waitFor(() => expect(order).toHaveLength(2));
  expect(order).toEqual(["onSend", "microtask"]);
});

it("names a failed background reply's thread and opens that thread", async () => {
  const root = "b".repeat(64);
  const h = await mountUploadComposer({ threadRootId: root });
  attachByPaste(h.input(), attachmentFile());
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  const onOpenLink = vi.fn(() => true);
  h.rerender(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
      onOpenLink={onOpenLink}
    />,
  );
  expect(screen.getByText("Uploading to thread in #General")).toHaveAttribute(
    "role",
    "status",
  );
  await act(async () =>
    h.uploadCalls[0]?.result.reject(new Error("relay down")),
  );
  const notice = await screen.findByRole("dialog", {
    name: "Upload to thread in #General failed",
  });
  fireEvent.click(
    within(notice).getByRole("button", { name: "Open thread in #General" }),
  );
  expect(onOpenLink).toHaveBeenCalledWith(
    `buzz://message?channel=channel&id=${root}&thread=${root}`,
  );
});

it.each([
  ["channel", undefined],
  ["thread", "b".repeat(64)],
])(
  "offers no Open for a failed send to the %s its composer shows",
  async (_case, threadRootId) => {
    const h = await mountUploadComposer(threadRootId ? { threadRootId } : {});
    attachByPaste(h.input(), attachmentFile());
    await waitFor(() => expect(h.send()).toBeEnabled());
    fireEvent.click(h.send());
    await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
    h.rerender(
      <MessageComposer
        session={h.owner.session}
        scope={h.scope}
        channelId="channel"
        channelName="General"
        {...(threadRootId ? { threadRootId } : {})}
        onOpenLink={() => true}
      />,
    );
    await act(async () =>
      h.uploadCalls[0]?.result.reject(new Error("relay down")),
    );
    const notice = await screen.findByRole("dialog", {
      name: `Upload to ${threadRootId ? "thread in " : ""}#General failed`,
    });
    // The restored chip is already in view; dismissing is all that is left.
    await waitFor(() =>
      expect(within(h.form()).getByText("notes.txt")).toBeVisible(),
    );
    expect(within(notice).queryByRole("button", { name: /^Open/ })).toBeNull();
    expect(
      within(notice).getByRole("button", { name: "Dismiss notification" }),
    ).toBeVisible();
  },
);

it("offers Open for a failed send to the conversation its covered tab hides", async () => {
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile());
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  const onOpenLink = vi.fn(() => true);
  // A retained tab keeps its composer mounted while another tab covers it.
  h.rerender(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="channel"
      channelName="General"
      shown={false}
      onOpenLink={onOpenLink}
    />,
  );
  await act(async () =>
    h.uploadCalls[0]?.result.reject(new Error("relay down")),
  );
  const notice = await screen.findByRole("dialog", {
    name: "Upload to #General failed",
  });
  fireEvent.click(
    within(notice).getByRole("button", { name: "Open #General" }),
  );
  expect(onOpenLink).toHaveBeenCalledWith("buzz://channel/channel");
  await waitFor(() => expect(notice).not.toBeInTheDocument());
});

it("offers no Open for a failed send to a huddle, which opens only from its entry point", async () => {
  const h = await mountUploadComposer({ huddle: true });
  await h.otherMembership(true);
  attachByPaste(h.input(), attachmentFile());
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  const onOpenLink = vi.fn(() => true);
  h.rerender(
    <MessageComposer
      session={h.owner.session}
      scope={h.scope}
      channelId="other"
      channelName="Random"
      onOpenLink={onOpenLink}
    />,
  );
  // A private room's name has no hash.
  expect(screen.getByText("Uploading to General")).toHaveAttribute(
    "role",
    "status",
  );
  await act(async () =>
    h.uploadCalls[0]?.result.reject(new Error("relay down")),
  );
  const notice = await screen.findByRole("dialog", {
    name: "Upload to General failed",
  });
  expect(within(notice).queryByRole("button", { name: /^Open/ })).toBeNull();
  expect(onOpenLink).not.toHaveBeenCalled();
});

it("keeps a background reply on the parent captured at Send", async () => {
  const root = "a".repeat(64);
  const child = "b".repeat(64);
  const h = await mountUploadComposer({
    threadRootId: root,
    replyParentId: child,
  });
  attachByPaste(h.input(), attachmentFile("reply.txt"));
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  h.rerender(
    <MessageComposer
      session={h.owner.session}
      scope={`https://relay.example.test:${h.owner.session.viewer}`}
      channelId="channel"
      channelName="General"
      threadRootId={root}
    />,
  );
  expect(h.uploadCalls[0]?.signal.aborted).toBe(false);
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("reply.txt"));
  });
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
  expect(h.publish.mock.calls[0]?.[0].tags).toContainEqual([
    "e",
    child,
    "",
    "reply",
  ]);
});

it("blocks Send in a conversation until its background send settles", async () => {
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile("one.txt"));
  await userEvent.type(h.input(), "look at this");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  expect(h.input()).toHaveValue("");

  // Composition stays open; only Send waits, so the text cannot overtake.
  await userEvent.type(h.input(), "thoughts?");
  expect(h.input()).toHaveValue("thoughts?");
  expect(h.send()).toBeDisabled();
  fireEvent.submit(h.form());
  await act(async () => {});
  expect(h.publish).not.toHaveBeenCalled();

  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("one.txt"));
  });
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(2));
  expect(h.publish.mock.calls[0]?.[0].content).toContain("look at this");
  expect(h.publish.mock.calls[1]?.[0].content).toBe("thoughts?");
});

it("cancels the newest background send, restores its draft and leaves older sends running", async () => {
  const root = "b".repeat(64);
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile("one.txt"));
  await userEvent.type(h.input(), "first");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));

  h.rerender(
    <MessageComposer
      session={h.owner.session}
      scope={`https://relay.example.test:${h.owner.session.viewer}`}
      channelId="channel"
      channelName="General"
      threadRootId={root}
    />,
  );
  attachByPaste(h.input(), attachmentFile("two.txt"));
  await userEvent.type(h.input(), "second");
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  expect(h.input()).toHaveValue("");

  // The pill and Cancel name the send Cancel stops.
  expect(
    screen.getByText("Uploading to thread in #General and 1 more"),
  ).toHaveAttribute("role", "status");
  await userEvent.click(
    screen.getByRole("button", { name: "Cancel upload to thread in #General" }),
  );
  expect(h.uploadCalls[1]?.signal.aborted).toBe(true);
  expect(h.uploadCalls[0]?.signal.aborted).toBe(false);
  await waitFor(() => expect(h.input()).toHaveValue("second"));
  await waitFor(() =>
    expect(within(h.form()).getByText("two.txt")).toBeVisible(),
  );
  expect(
    screen.getByRole("button", { name: "Cancel upload to #General" }),
  ).toBeVisible();
  expect(screen.queryByRole("dialog", { name: /failed/ })).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Upload paused. Retry to continue.",
  );

  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("one.txt"));
    h.uploadCalls[1]?.result.resolve(uploadDescriptor("two.txt"));
  });
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
  expect(h.publish.mock.calls[0]?.[0].content).toContain("first");
  expect(h.publish.mock.calls[0]?.[0].content).toContain("[one.txt](<");
  expect(h.publish.mock.calls[0]?.[0].tags).not.toContainEqual([
    "e",
    root,
    "",
    "root",
  ]);
  expect(screen.queryByText(/^Uploading/)).toBeNull();
});

it.each([
  ["an unrelated channel's access is revoked", "revoke"],
  ["the cache is cleared", "clear"],
] as const)("restores a background send when %s", async (_case, trigger) => {
  const h = await mountUploadComposer();
  if (trigger === "revoke") await h.otherMembership(true);
  attachByPaste(h.input(), attachmentFile());
  await userEvent.type(h.input(), "caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  expect(h.input()).toHaveValue("");

  if (trigger === "revoke") await h.otherMembership(false);
  else await act(() => h.owner.clearCache());
  expect(h.uploadCalls[0]?.signal.aborted).toBe(true);
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor());
  });
  await waitFor(() => expect(h.input()).toHaveValue("caption"));
  await waitFor(() =>
    expect(within(h.form()).getByText("notes.txt")).toBeVisible(),
  );
  expect(
    screen.getByRole("dialog", { name: "Upload to #General failed" }),
  ).toBeVisible();
  expect(screen.queryByText(/^Uploading/)).toBeNull();
  expect(h.publish).not.toHaveBeenCalled();
});

it("uses transferred sizes after image preparation and resets unknown totals on retry", async () => {
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:photo"),
      revokeObjectURL: vi.fn(),
    }),
  );
  const h = await mountUploadComposer();
  // A GIF comment is metadata: preparation strips it before transfer.
  const gif = new File(
    [
      new Uint8Array([
        ...new TextEncoder().encode("GIF89a"),
        1,
        0,
        1,
        0,
        0,
        0,
        0,
        0x21,
        0xfe,
        4,
        1,
        2,
        3,
        4,
        0,
        0x3b,
      ]),
    ],
    "photo.gif",
    { type: "image/gif" },
  );
  attachByPaste(h.input(), gif);
  attachByPaste(h.input(), attachmentFile("note.txt", "1234567890"));
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  const first = h.uploadCalls[0];
  expect(first?.file.size).toBeLessThan(gif.size);
  const bar = screen.getByRole("progressbar", {
    name: "Uploading to #General",
  });
  act(() => first?.progress?.(first.file.size, first.file.size));
  // The next file has not been prepared: its transfer size is still unknown.
  expect(bar).not.toHaveAttribute("aria-valuenow");
  await act(async () =>
    first?.result.resolve({
      ...uploadDescriptor("photo.gif"),
      size: first.file.size,
    }),
  );
  await waitFor(() => expect(h.uploadCalls).toHaveLength(2));
  act(() => h.uploadCalls[1]?.progress?.(5, 10));
  const expected = Math.round(
    (((first?.file.size ?? 0) + 5) / ((first?.file.size ?? 0) + 10)) * 100,
  );
  expect(bar).toHaveAttribute("aria-valuenow", String(expected));
  expect(h.publish).not.toHaveBeenCalled();
  await act(async () =>
    h.uploadCalls[1]?.result.reject(new Error("relay down")),
  );
  await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  await userEvent.click(screen.getByRole("button", { name: /Retry/ }));
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(3));
  const retryBar = screen.getByRole("progressbar", {
    name: "Uploading to #General",
  });
  expect(retryBar).not.toHaveAttribute("aria-valuenow");
  act(() => h.uploadCalls[2]?.progress?.(2, 20));
  expect(retryBar).toHaveAttribute(
    "aria-valuenow",
    String(
      Math.round(
        (((first?.file.size ?? 0) + 2) / ((first?.file.size ?? 0) + 20)) * 100,
      ),
    ),
  );
  await act(async () =>
    h.uploadCalls[2]?.result.resolve({
      ...uploadDescriptor("note.txt"),
      size: 10,
    }),
  );
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
});

it("fills the bar for a single-chunk upload while its response is held", async () => {
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  const bar = screen.getByRole("progressbar", {
    name: "Uploading to #General",
  });
  expect(bar).not.toHaveAttribute("aria-valuenow");
  // The host's only report for a body within one chunk is the whole body.
  act(() => h.uploadCalls[0]?.progress?.(5, 5));
  expect(bar).toHaveAttribute("aria-valuenow", "100");
  expect(screen.getByText("Uploading to #General")).toBeVisible();
  expect(h.publish).not.toHaveBeenCalled();
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor());
  });
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("progressbar")).toBeNull();
});

it("never publishes a background send after its session closes", async () => {
  const h = await mountUploadComposer();
  attachByPaste(h.input(), attachmentFile());
  await userEvent.type(h.input(), "caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  expect(screen.getByText("Uploading to #General")).toBeVisible();

  act(() => h.owner.dispose());
  expect(h.uploadCalls[0]?.signal.aborted).toBe(true);
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor());
  });
  await waitFor(() => expect(screen.queryByText(/^Uploading/)).toBeNull());
  expect(h.publish).not.toHaveBeenCalled();
  expect(h.sign).not.toHaveBeenCalled();
});

it("retries publish-unknown attachment sends with the same signed event and no re-upload", async () => {
  let attempts = 0;
  const h = await mountUploadComposer({
    publish: async () => {
      attempts++;
      if (attempts === 1) throw new Error("lost acknowledgement");
    },
  });
  attachByPaste(h.input(), attachmentFile());
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor());
  });
  await waitFor(() =>
    expect(h.owner.session.outbox?.snapshot()[0]?.delivery).toBe("unknown"),
  );
  const firstEvent = h.publish.mock.calls[0]?.[0];
  if (!firstEvent) throw new Error("Missing first publish");
  h.owner.session.messages.retry(firstEvent.id);
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(2));
  expect(h.publish.mock.calls[1]?.[0]).toEqual(firstEvent);
  expect(h.sign).toHaveBeenCalledTimes(1);
  expect(h.uploadCalls).toHaveLength(1);
});

it("opens the model picker while discovery is pending, then fills its controls", async () => {
  const models = {
    current: "fast",
    models: [
      {
        id: "fast",
        label: "Fast",
        efforts: [
          { id: "low", label: "Low" },
          { id: "high", label: "High" },
        ],
      },
    ],
  };
  const pending = deferred<typeof models>();
  const snapshot = {
    status: "ready",
    agents: [
      {
        key: first.pubkey,
        pubkey: first.pubkey,
        name: "Honey",
        type: "test/agent",
      },
    ],
  };
  const types = [{ key: "test/agent", models: () => pending.promise }];
  const agents = {
    find: (pubkey: string) =>
      snapshot.agents.find((agent) => agent.pubkey === pubkey),
    joinable: () => [],
    sessionState: () => "unavailable" as const,
    subscribe: () => () => {},
    snapshot: () => snapshot,
    types: () => types,
  } as unknown as Agents;
  const h = mount({}, undefined, undefined, agents);
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(screen.getByRole("button", { name: /Model.*effort/ }));
  expect(
    screen.getByText("Loading model and effort…").closest("[role=status]"),
  ).toHaveAttribute("aria-busy", "true");
  await act(async () => {
    pending.resolve(models);
  });
  expect(
    await screen.findByLabelText("Effort for Honey's next run"),
  ).toBeInTheDocument();
  expect(
    screen.queryByText("Loading model and effort…"),
  ).not.toBeInTheDocument();
});

/** Honey, whose type offers High effort, and a type it can be retyped to
 * whose discovery is pending or failed. */
function retypableHoney(other: "pending" | "failed") {
  const tunable = {
    current: "fast",
    models: [
      {
        id: "fast",
        label: "Fast",
        efforts: [
          { id: "low", label: "Low" },
          { id: "high", label: "High" },
        ],
      },
    ],
  };
  const agent = {
    key: first.pubkey,
    pubkey: first.pubkey,
    name: "Honey",
    type: "test/agent",
  };
  let snapshot = { status: "ready", agents: [agent] };
  const listeners = new Set<() => void>();
  const listing = { fails: false };
  const types = [
    {
      key: "test/agent",
      models: () =>
        listing.fails ? Promise.reject(new Error("offline")) : tunable,
    },
    {
      key: "test/other",
      models: () =>
        other === "pending"
          ? new Promise(() => {})
          : Promise.reject(new Error("offline")),
    },
  ];
  const agents = {
    find: (pubkey: string) =>
      snapshot.agents.find((agent) => agent.pubkey === pubkey),
    joinable: () => [],
    sessionState: () => "unavailable" as const,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => snapshot,
    types: () => types,
  } as unknown as Agents;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const h = mount({}, undefined, undefined, agents);
  /** A new snapshot of Honey, of `type`; discovery runs again. */
  const refresh = (type = agent.type) =>
    act(() => {
      snapshot = { status: "ready", agents: [{ ...agent, type }] };
      for (const listener of listeners) listener();
    });
  const pickHigh = async () => {
    await h.user.click(screen.getByRole("button", { name: "First Honey" }));
    await h.user.click(
      await screen.findByRole("button", { name: /Model.*effort/ }),
    );
    const slider = await screen.findByLabelText("Effort for Honey's next run");
    slider.focus();
    await h.user.keyboard("{ArrowRight}");
    expect(slider).toHaveAttribute("aria-valuetext", "High");
    await h.user.keyboard("{Escape}");
  };
  const sentPick = async () => {
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    expect(h.messages.send).toHaveBeenCalledOnce();
    return h.messages.send.mock.calls[0]?.[6]?.[first.pubkey];
  };
  return { h, listing, refresh, pickHigh, sentPick };
}

it.each(["pending", "failed"] as const)(
  "drops a pick made for the agent's previous type while the new type's discovery is %s",
  async (discovery) => {
    const honey = retypableHoney(discovery);
    await honey.pickHigh();
    // Retyped elsewhere: the new type's choices never show the old pick.
    honey.refresh("test/other");
    expect(await honey.sentPick()).toBeUndefined();
  },
);

it("drops a pick when its agent is retyped while the picker is unmounted", async () => {
  const honey = retypableHoney("pending");
  await honey.pickHigh();
  // Without a mention the picker unmounts; the draft keeps the pick.
  honey.h.fill("hi");
  honey.refresh("test/other");
  await honey.h.user.click(screen.getByRole("button", { name: "First Honey" }));
  expect(await honey.sentPick()).toBeUndefined();
});

it("keeps a pick through a failed discovery of the agent's same type", async () => {
  const honey = retypableHoney("pending");
  await honey.pickHigh();
  honey.listing.fails = true;
  honey.refresh();
  await honey.h.user.click(
    await screen.findByRole("button", { name: /Model.*effort/ }),
  );
  await screen.findByText("Model and effort could not be loaded.");
  honey.listing.fails = false;
  await honey.h.user.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByLabelText("Effort for Honey's next run");
  await honey.h.user.keyboard("{Escape}");
  expect(await honey.sentPick()).toEqual({ effort: "high" });
});

/** Agents with none here yet, where an earlier Buzz saved `first` and `second`. */
const oldBuzzAgents = () => {
  const port = vi.fn<Agents["port"]>(async () => ({
    agent: {} as never,
    notes: [],
  }));
  const snapshot = { status: "ready", agents: [] };
  const types = [{ key: "test/agent", title: "Test agent" }];
  const agents = {
    sessionState: () => "unavailable" as const,
    subscribe: () => () => {},
    snapshot: () => snapshot,
    types: () => types,
    find: () => undefined,
    joinable: () => [],
    portable: async () => ({
      agents: [first, second].map((agent) => ({
        ...agent,
        source: "installed",
        relay: "wss://relay.example.test",
      })),
      teams: [],
      warnings: [],
      here: [],
    }),
    port,
  } as unknown as Agents;
  return { agents, port };
};

it("Enter on import entry keeps the draft without importing or sending", async () => {
  const { agents, port } = oldBuzzAgents();
  const h = mount({}, undefined, undefined, agents);
  fireEvent.click(screen.getByRole("button", { name: "First Honey" }));
  h.submit();
  await screen.findByRole("dialog", { name: "Import Honey?" });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus(),
  );
  await userEvent.setup().keyboard("{Enter}");
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(h.input()).toHaveValue("@Honey ");
  expect(port).not.toHaveBeenCalled();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("imports a mentioned agent an earlier Buzz runs before sending to it", async () => {
  const { agents, port } = oldBuzzAgents();
  const h = mount({}, undefined, undefined, agents);
  fireEvent.click(screen.getByRole("button", { name: "First Honey" }));
  h.submit();
  const dialog = await screen.findByRole("dialog", { name: "Import Honey?" });
  expect(dialog).toHaveTextContent(
    "Honey is set up in the preview version of Buzz. Are you ready to import it to Buzz 1.0?",
  );
  expect(h.messages.send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Import and send" }));
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(port).toHaveBeenCalledExactlyOnceWith({
    source: "installed",
    pubkey: first.pubkey,
    type: "test/agent",
  });
  expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
    "channel",
    "@Honey ",
    [first.pubkey],
  ]);
});

it("sends without importing, and asks about that agent no more", async () => {
  const { agents, port } = oldBuzzAgents();
  const h = mount({}, undefined, undefined, agents);
  fireEvent.click(screen.getByRole("button", { name: "Second Honey" }));
  h.submit();
  await screen.findByRole("dialog", { name: "Import Honey?" });
  fireEvent.click(screen.getByRole("button", { name: "Just send" }));
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Second Honey" }));
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(port).not.toHaveBeenCalled();
});

it("shows what an import still needs before sending", async () => {
  const { agents, port } = oldBuzzAgents();
  port.mockResolvedValueOnce({
    agent: {} as never,
    notes: ["Honey's picture didn't come over."],
  });
  const h = mount({}, undefined, undefined, agents);
  fireEvent.click(screen.getByRole("button", { name: "First Honey" }));
  h.submit();
  await screen.findByRole("dialog", { name: "Import Honey?" });
  fireEvent.click(screen.getByRole("button", { name: "Import and send" }));
  const done = await screen.findByRole("dialog", {
    name: "Honey was imported",
  });
  expect(done).toHaveTextContent("Honey's picture didn't come over.");
  expect(h.messages.send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(port).toHaveBeenCalledOnce();
});

it.each([
  ["without notes", []],
  ["with notes", ["Honey's picture didn't come over."]],
])(
  "drops an import that finishes %s after its send stopped",
  async (_, notes) => {
    const { agents, port } = oldBuzzAgents();
    const late = deferred<Awaited<ReturnType<Agents["port"]>>>();
    port.mockReturnValueOnce(late.promise);
    const h = mount({}, undefined, undefined, agents);
    fireEvent.click(screen.getByRole("button", { name: "First Honey" }));
    h.submit();
    await screen.findByRole("dialog", { name: "Import Honey?" });
    fireEvent.click(screen.getByRole("button", { name: "Import and send" }));
    h.retarget({ disabled: true });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    h.retarget({ disabled: false });
    h.submit();
    await screen.findByRole("dialog", { name: "Import Honey?" });
    await act(async () => late.resolve({ agent: {} as never, notes }));
    expect(
      screen.getByRole("dialog", { name: "Import Honey?" }),
    ).toBeInTheDocument();
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it("keeps focus on the import action while it runs, fails and finishes", async () => {
  const { agents, port } = oldBuzzAgents();
  const failed = deferred<Awaited<ReturnType<Agents["port"]>>>();
  const done = deferred<Awaited<ReturnType<Agents["port"]>>>();
  port.mockReturnValueOnce(failed.promise).mockReturnValueOnce(done.promise);
  const h = mount({}, undefined, undefined, agents);
  fireEvent.click(screen.getByRole("button", { name: "First Honey" }));
  h.submit();
  await screen.findByRole("dialog", { name: "Import Honey?" });
  const action = screen.getByRole("button", { name: "Import and send" });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus(),
  );
  await userEvent.setup().click(action);
  expect(action).toHaveAttribute("aria-busy", "true");
  expect(action).toHaveFocus();
  await act(async () => failed.reject(new Error("No disk space.")));
  expect(await screen.findByRole("alert")).toHaveTextContent("No disk space.");
  expect(action).toHaveFocus();
  fireEvent.click(action);
  await act(async () =>
    done.resolve({ agent: {} as never, notes: ["Honey stays archived."] }),
  );
  await screen.findByRole("dialog", { name: "Honey was imported" });
  expect(action).toHaveTextContent("Send");
  expect(action).toHaveFocus();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("keeps the draft when the import dialog is closed", async () => {
  const { agents, port } = oldBuzzAgents();
  const h = mount({}, undefined, undefined, agents);
  fireEvent.click(screen.getByRole("button", { name: "First Honey" }));
  const draft = h.input().value;
  h.submit();
  await screen.findByRole("dialog", { name: "Import Honey?" });
  await userEvent.setup().keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(h.input()).toHaveValue(draft);
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(port).not.toHaveBeenCalled();
});

/** Agents of one type whose sessions have `scope`, with one model and no
 * efforts unless `models` are given. */
const sessionAgents = (
  scope: "thread" | "channel",
  models: readonly {
    id: string;
    label: string;
    efforts: readonly { id: string; label: string }[];
  }[] = [{ id: "fast", label: "Fast", efforts: [] }],
  pubkeys: readonly string[] = [first.pubkey],
  includeSessionControls = true,
) => {
  const snapshot = {
    status: "ready",
    agents: pubkeys.map((pubkey) => ({
      key: pubkey,
      pubkey,
      name: "Honey",
      type: "test/agent",
    })),
  };
  let state: "idle" | "active" | "compacting" | "unavailable" = "idle";
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const serviceListeners = new Set<() => void>();
  const types = [
    {
      key: "test/agent",
      models: () => ({ current: "fast", models }),
      ...(includeSessionControls
        ? {
            sessionControls: {
              scope: () => scope,
              state: () => state,
              run: async () => {},
              subscribe,
            },
          }
        : {}),
    },
  ];
  const session = vi.fn<Agents["session"]>(async () => {});
  return {
    subscribe: (listener: () => void) => {
      serviceListeners.add(listener);
      return () => {
        serviceListeners.delete(listener);
      };
    },
    snapshot: () => snapshot,
    types: () => types,
    find: (pubkey: string) =>
      snapshot.agents.find((agent) => agent.pubkey === pubkey),
    joinable: () => [],
    sessionState: () => state,
    session,
    setSessionState(
      next: typeof state,
      source: "harness" | "agents" = "harness",
    ) {
      state = next;
      for (const listener of source === "agents" ? serviceListeners : listeners)
        listener();
    },
  } as unknown as Agents & {
    session: typeof session;
    setSessionState(next: typeof state, source?: "harness" | "agents"): void;
  };
};

it("keeps task drafts and session controls separate while replying in their source thread", async () => {
  const agents = sessionAgents("channel");
  const source = "e".repeat(64);
  const task = editableMessage({
    id: "c".repeat(64),
    threadRootId: source,
    mentions: [],
  });
  const h = mount(
    { threadRootId: task.id },
    undefined,
    second.pubkey,
    agents,
    task,
  );
  await screen.findByRole("textbox");
  h.fill("Task A draft");
  h.retarget({ threadRootId: "d".repeat(64) });
  await waitFor(() => expect(h.input()).toHaveValue(""));
  h.fill("Task B draft");
  h.retarget({ threadRootId: task.id });
  await waitFor(() => expect(h.input()).toHaveValue("Task A draft"));
  act(() => h.commands().insertMention(first));
  await h.user.click(
    await screen.findByRole("button", { name: /Model.*effort/ }),
  );
  await h.user.click(
    await screen.findByRole("button", { name: "Compact session" }),
  );
  expect(agents.session).toHaveBeenCalledWith(
    first.pubkey,
    { channelId: "channel", root: task.id },
    "compact",
  );
  await h.user.click(
    screen.getByRole("button", { name: "Start a new session" }),
  );
  expect(agents.session).toHaveBeenCalledWith(
    first.pubkey,
    { channelId: "channel", root: task.id },
    "new",
  );
  await h.user.keyboard("{Escape}");
  h.submit();
  await waitFor(() => expect(h.messages.reply).toHaveBeenCalledOnce());
  expect(h.messages.reply.mock.calls[0]?.[1]).toBe(source);
  expect(h.messages.reply.mock.calls[0]?.[5]).toBe(task.id);
});

it("restores an attachment draft instead of publishing when compaction starts during upload", async () => {
  const agents = sessionAgents("channel");
  const h = await mountUploadComposer({
    agents,
    members: [first.pubkey],
    defaultMention: first,
  });
  attachByPaste(h.input(), attachmentFile("waiting.txt"));
  await userEvent.type(h.input(), "keep this caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await waitFor(() => expect(h.input()).toHaveValue(""));
  act(() => agents.setSessionState("compacting"));
  await act(async () => {
    h.uploadCalls[0]?.result.resolve(uploadDescriptor("waiting.txt"));
  });
  await waitFor(() =>
    expect(h.input()).toHaveValue("keep this caption@Honey "),
  );
  await waitFor(() => expect(screen.getByText("waiting.txt")).toBeVisible());
  expect(h.publish).not.toHaveBeenCalled();
  expect(h.send()).toHaveAttribute("aria-disabled", "true");
  act(() => agents.setSessionState("idle"));
  fireEvent.click(h.send());
  await waitFor(() => expect(h.publish).toHaveBeenCalledOnce());
  expect(h.publish.mock.calls[0]?.[0].content).toContain("keep this caption");
});

it("refreshes unavailable session buttons when runner ownership changes without changing the agent", async () => {
  const agents = sessionAgents("channel");
  agents.setSessionState("unavailable", "agents");
  const h = mount({}, undefined, undefined, agents);
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(
    await screen.findByRole("button", {
      name: /Model.*effort/,
    }),
  );
  const compact = await screen.findByRole("button", {
    name: "Compact session",
  });
  const fresh = screen.getByRole("button", { name: "Start a new session" });
  const interrupt = screen.getByRole("button", { name: "Interrupt" });
  expect(compact).toHaveAttribute("aria-disabled", "true");
  expect(fresh).toHaveAttribute("aria-disabled", "true");
  expect(interrupt).toHaveAttribute("aria-disabled", "true");
  act(() => agents.setSessionState("idle", "agents"));
  expect(compact).not.toHaveAttribute("aria-disabled", "true");
  expect(fresh).not.toHaveAttribute("aria-disabled", "true");
  expect(interrupt).toHaveAttribute("aria-disabled", "true");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => fireEvent.click(fresh));
    expect(agents.session).toHaveBeenCalledWith(
      first.pubkey,
      { channelId: "channel" },
      "new",
    );
    expect(
      within(screen.getByRole("group", { name: "Honey's session" })).getByRole(
        "status",
      ),
    ).toHaveTextContent("New session started");
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "New session started",
    );
    act(() => vi.advanceTimersByTime(2999));
    expect(
      within(screen.getByRole("group", { name: "Honey's session" })).getByRole(
        "status",
      ),
    ).toHaveTextContent("New session started");
    // A repeated attempt clears the live announcement, then announces its
    // own success and restarts the full feedback interval.
    const announcement = within(
      screen.getByRole("group", { name: "Honey's session" }),
    ).getByRole("status");
    const pending = deferred<void>();
    agents.session.mockImplementationOnce(() => pending.promise);
    try {
      await act(async () => fireEvent.click(fresh));
      expect(agents.session).toHaveBeenCalledTimes(2);
      expect(announcement).toBeInTheDocument();
      expect(announcement).toBeEmptyDOMElement();
    } finally {
      await act(async () => pending.resolve());
    }
    expect(announcement).toHaveTextContent("New session started");
    act(() => fresh.focus());
    await act(async () => fireEvent.keyDown(fresh, { key: "Escape" }));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(fresh).toHaveFocus();
    expect(announcement).toHaveTextContent("New session started");
    act(() => vi.advanceTimersByTime(2999));
    expect(
      within(screen.getByRole("group", { name: "Honey's session" })).getByRole(
        "status",
      ),
    ).toHaveTextContent("New session started");
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText("New session started")).not.toBeInTheDocument();
    expect(fresh).not.toHaveAttribute("aria-disabled", "true");

    // A failed retry inside the success interval must replace the prior
    // success feedback rather than show success alongside the error.
    await act(async () => fireEvent.click(fresh));
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "New session started",
    );
    const retry = deferred<void>();
    agents.session.mockImplementationOnce(() => retry.promise);
    try {
      await act(async () => fireEvent.click(fresh));
      expect(agents.session).toHaveBeenCalledTimes(4);
      expect(announcement).toBeEmptyDOMElement();
    } finally {
      await act(async () => retry.reject(new Error("Disk is full")));
    }
    expect(screen.getByText("Disk is full")).toBeInTheDocument();
    expect(announcement).toBeEmptyDOMElement();
    await act(async () => fireEvent.mouseLeave(fresh));
    await act(async () => fireEvent.mouseEnter(fresh));
    await act(async () => fireEvent.mouseMove(fresh));
    act(() => vi.advanceTimersByTime(HELPFUL_HINT_REST_MS));
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Start a new session",
    );
    expect(screen.queryByText("New session started")).not.toBeInTheDocument();
    expect(fresh).not.toHaveAttribute("aria-disabled", "true");
  } finally {
    vi.useRealTimers();
  }
});

it("acts on the idle session immediately and keeps Send independent while active", async () => {
  const agents = sessionAgents("channel");
  const h = mount({}, undefined, undefined, agents);
  await h.user.type(h.input(), "tidy up");
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(
    await screen.findByRole("button", {
      name: /Model.*effort/,
    }),
  );
  const compact = await screen.findByRole("button", {
    name: "Compact session",
  });
  const fresh = screen.getByRole("button", { name: "Start a new session" });
  const interrupt = screen.getByRole("button", {
    name: "Interrupt",
  });
  expect(compact).not.toHaveAttribute("aria-disabled", "true");
  expect(fresh).not.toHaveAttribute("aria-disabled", "true");
  expect(interrupt).toHaveAttribute("aria-disabled", "true");
  await h.user.click(compact);
  expect(agents.session).toHaveBeenCalledWith(
    first.pubkey,
    { channelId: "channel" },
    "compact",
  );
  expect(h.messages.send).not.toHaveBeenCalled();
  await h.user.click(fresh);
  expect(agents.session).toHaveBeenLastCalledWith(
    first.pubkey,
    { channelId: "channel" },
    "new",
  );
  act(() => agents.setSessionState("active"));
  expect(compact).toHaveAttribute("aria-disabled", "true");
  expect(fresh).toHaveAttribute("aria-disabled", "true");
  expect(interrupt).not.toHaveAttribute("aria-disabled", "true");
  await h.user.click(compact);
  expect(agents.session).toHaveBeenCalledTimes(2);
  await h.user.click(interrupt);
  expect(agents.session).toHaveBeenLastCalledWith(
    first.pubkey,
    { channelId: "channel" },
    "interrupt",
  );
  await h.user.keyboard("{Escape}");
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    expect.stringContaining("tidy up"),
    [first.pubkey],
    [],
  );
});

it.each(["success", "failure"] as const)(
  "blocks sending during compaction, preserves editing, and recovers after %s",
  async (outcome) => {
    const agents = sessionAgents("channel");
    const pending = deferred<void>();
    agents.session.mockImplementation(async (_pubkey, _place, action) => {
      if (action === "compact") await pending.promise;
    });
    const h = mount({}, undefined, undefined, agents);
    await h.user.type(h.input(), "saved draft ");
    await h.user.click(screen.getByRole("button", { name: "First Honey" }));
    await h.user.click(
      await screen.findByRole("button", {
        name: /Model.*effort/,
      }),
    );
    const compact = await screen.findByRole("button", {
      name: "Compact session",
    });
    await h.user.click(compact);
    expect(agents.session).toHaveBeenCalledWith(
      first.pubkey,
      { channelId: "channel" },
      "compact",
    );
    act(() => agents.setSessionState("compacting"));
    try {
      expect(compact).toHaveAttribute("aria-busy", "true");
      expect(compact).toHaveAttribute("aria-disabled", "true");
      expect(
        screen.getByRole("button", { name: "Start a new session" }),
      ).toHaveAttribute("aria-disabled", "true");
      const interrupt = screen.getByRole("button", { name: "Interrupt" });
      expect(interrupt).not.toHaveAttribute("aria-disabled", "true");
      expect(screen.getByText("Compacting session…")).toBeInTheDocument();
      await h.user.keyboard("{Escape}");
      const send = screen.getByRole("button", { name: "Send message" });
      expect(send).toHaveAttribute("aria-disabled", "true");
      await h.user.type(h.input(), "keep editing{Enter}");
      await h.user.click(send);
      fireEvent.submit(screen.getByRole("form"));
      expect(h.messages.send).not.toHaveBeenCalled();
      expect(h.input()).toHaveTextContent("saved draft");
      expect(h.input()).toHaveTextContent("keep editing");
    } finally {
      await act(async () => {
        if (outcome === "success") pending.resolve();
        else pending.reject(new Error("Compaction failed"));
        agents.setSessionState("idle");
      });
    }
    expect(screen.queryByText("Compacting session…")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Send message" }),
    ).not.toHaveAttribute("aria-disabled", "true");
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    expect(h.messages.send).toHaveBeenCalledOnce();
    expect(h.messages.send.mock.calls[0]?.[1]).toContain("keep editing");
  },
);

it("blocks plain-text DM sends during compaction even after removing the mention", async () => {
  const agents = sessionAgents("thread");
  const pending = deferred<void>();
  agents.session.mockReturnValueOnce(pending.promise);
  const h = mount({}, undefined, second.pubkey, agents);
  const dm = {
    status: "ready" as const,
    channels: [
      {
        id: "channel",
        name: "Honey DM",
        channelType: "dm" as const,
        members: [first.pubkey, second.pubkey],
      },
    ],
  };
  h.retarget({
    session: {
      ...h.session,
      channels: {
        ...h.session.channels,
        list: () => dm,
        get: () => dm.channels[0],
      },
    },
  });
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(
    await screen.findByRole("button", { name: /Model.*effort/ }),
  );
  await h.user.click(
    await screen.findByRole("button", { name: "Compact session" }),
  );
  expect(agents.session).toHaveBeenCalledWith(
    first.pubkey,
    { channelId: "channel" },
    "compact",
  );
  act(() => agents.setSessionState("compacting"));
  try {
    await h.user.keyboard("{Escape}");
    await h.user.clear(h.input());
    await h.user.type(h.input(), "plain text");
    const send = screen.getByRole("button", { name: "Send message" });
    expect(send).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Compacting session…")).toBeVisible();
    await h.user.keyboard("{Enter}");
    await h.user.click(send);
    fireEvent.submit(screen.getByRole("form"));
    expect(h.messages.send).not.toHaveBeenCalled();
  } finally {
    await act(async () => {
      pending.resolve();
      agents.setSessionState("idle");
    });
  }
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).toHaveBeenCalledWith("channel", "plain text", [], []);
});

it.each(["block.builderlab/builderlab", "codex-remote"])(
  "does not add a composer workspace button for %s without model controls",
  (runtime) => {
    const viewer = localAgent.owner;
    const control = localAgentsFixture();
    control.set(
      runtime === "codex-remote"
        ? { agents: [{ ...localAgent, ...first, execution: "remote" }] }
        : { hosted: [{ ...localAgent, ...first, runtime }] },
    );
    const h = mount(
      { scope: `https://relay.example.test:${viewer}` },
      control,
      viewer,
    );
    act(() => h.commands().insertMention(first));
    expect(
      screen.queryByRole("button", { name: /workspace|Model.*effort/i }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Send message" })).toBeVisible();
    expect(h.commands().recipients).toEqual([first]);
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it.each([
  ["remote", first.pubkey],
  ["local", second.pubkey],
])(
  "preserves existing model and session controls for the %s target beside a remote mention",
  async (_location, controlled) => {
    const viewer = localAgent.owner;
    const control = localAgentsFixture();
    control.set({
      hosted: [
        { ...localAgent, ...first, runtime: "block.builderlab/builderlab" },
      ],
    });
    const agents = sessionAgents(
      "channel",
      [
        {
          id: "fast",
          label: "Fast",
          efforts: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "deep",
          label: "Deep",
          efforts: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
        },
      ],
      [controlled],
    );
    const h = mount(
      { scope: `https://relay.example.test:${viewer}` },
      control,
      viewer,
      agents,
    );
    act(() => {
      h.commands().insertMention(first);
      h.commands().insertMention(second);
    });
    const draft = h.input().value;
    const trigger = await screen.findByRole("button", {
      name: "Model, effort, and session controls",
    });
    await h.user.click(trigger);
    const popup = await screen.findByRole("dialog", {
      name: "Model, effort, and session controls",
    });
    expect(popup).not.toHaveTextContent(
      "This agent works on another computer.",
    );
    const model = within(popup).getByRole("button", {
      name: "Model for Honey's next run",
    });
    await h.user.click(model);
    await h.user.click(
      await screen.findByRole("menuitemradio", { name: "Deep" }),
    );
    expect(model).toHaveTextContent("Deep");
    const slider = within(popup).getByLabelText("Effort for Honey's next run");
    act(() => slider.focus());
    await h.user.keyboard("{End}");
    expect(slider).toHaveAttribute("aria-valuetext", "High");
    await h.user.click(
      within(popup).getByRole("button", { name: "Compact session" }),
    );
    expect(agents.session).toHaveBeenCalledWith(
      controlled,
      { channelId: "channel" },
      "compact",
    );
    await h.user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    expect(h.input()).toHaveValue(draft);
    expect(h.commands().recipients).toEqual([first, second]);
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it("offers a one-to-one DM's agent its model and effort without a mention", async () => {
  const agents = sessionAgents("channel", [
    {
      id: "fast",
      label: "Fast",
      efforts: [
        { id: "low", label: "Low" },
        { id: "high", label: "High" },
      ],
    },
  ]);
  const h = mount({}, undefined, second.pubkey, agents);
  const dm = (members: string[]) => ({
    status: "ready" as const,
    channels: [
      { id: "channel", name: "Honey DM", channelType: "dm" as const, members },
    ],
  });
  const retarget = (members: string[]) => {
    const list = dm(members);
    h.retarget({
      session: {
        ...h.session,
        channels: {
          ...h.session.channels,
          list: () => list,
          get: () => list.channels[0],
        },
      },
    });
  };
  const picker = () => screen.queryByRole("button", { name: /Model.*effort/ });
  // A group DM still needs the mention.
  retarget([first.pubkey, second.pubkey, "c".repeat(64)]);
  await h.user.type(h.input(), "think hard");
  expect(picker()).toBeNull();
  retarget([first.pubkey, second.pubkey]);
  await h.user.click(
    await screen.findByRole("button", { name: /Model.*effort/ }),
  );
  expect(
    await screen.findByRole("button", { name: "Compact session" }),
  ).toBeVisible();
  const slider = await screen.findByLabelText("Effort for Honey's next run");
  slider.focus();
  await h.user.keyboard("{ArrowRight}");
  expect(slider).toHaveAttribute("aria-valuetext", "High");
  await h.user.keyboard("{Escape}");
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    "think hard",
    [],
    [],
    undefined,
    [],
    { [first.pubkey]: { effort: "high" } },
  );
});

it("keeps session controls available when model discovery fails", async () => {
  const agents = sessionAgents("channel");
  const type = agents.types()[0];
  if (!type) throw new Error("Missing fixture type");
  vi.spyOn(type, "models").mockImplementation(() => {
    throw new Error("Catalog unavailable");
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const h = mount({}, undefined, undefined, agents);
    await h.user.click(screen.getByRole("button", { name: "First Honey" }));
    await h.user.click(
      await screen.findByRole("button", { name: /Model.*effort/ }),
    );
    await h.user.click(
      await screen.findByRole("button", { name: "Start a new session" }),
    );
    expect(agents.session).toHaveBeenCalledWith(
      first.pubkey,
      { channelId: "channel" },
      "new",
    );
    expect(
      screen.getByRole("button", { name: /Model.*effort/ }),
    ).toHaveAccessibleName("Model, effort, and session controls");
  } finally {
    warn.mockRestore();
  }
});

it("shows action failures and lets an idle session retry", async () => {
  const agents = sessionAgents("channel");
  agents.session.mockRejectedValueOnce(new Error("Disk is full"));
  const h = mount({}, undefined, undefined, agents);
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(
    await screen.findByRole("button", {
      name: /Model.*effort/,
    }),
  );
  await h.user.click(
    await screen.findByRole("button", { name: "Start a new session" }),
  );
  expect(await screen.findByText("Disk is full")).toHaveTextContent(
    "Disk is full",
  );
  await h.user.click(
    screen.getByRole("button", { name: "Start a new session" }),
  );
  expect(
    await screen.findByRole("tooltip", { name: "New session started" }),
  ).toHaveTextContent("New session started");
});

it("offers a thread-scoped agent session actions in a thread, not on a message that starts one", async () => {
  const agents = sessionAgents("thread", [
    { id: "fast", label: "Fast", efforts: [] },
    { id: "deep", label: "Deep", efforts: [] },
  ]);
  const h = mount({}, undefined, undefined, agents);
  const open = async () => {
    await h.user.type(h.input(), "tidy up");
    await h.user.click(screen.getByRole("button", { name: "First Honey" }));
    await h.user.click(
      await screen.findByRole("button", {
        name: /Model.*effort/,
      }),
    );
    await screen.findByRole("button", { name: "Model for Honey's next run" });
  };
  await open();
  expect(screen.queryByRole("button", { name: "Compact session" })).toBeNull();
  await h.user.keyboard("{Escape}");
  h.retarget({ threadRootId: "root" });
  await open();
  await h.user.click(screen.getByRole("button", { name: "Compact session" }));
  expect(agents.session).toHaveBeenLastCalledWith(
    first.pubkey,
    { channelId: "channel", root: "root" },
    "compact",
  );
});

it.each(["claude-sonnet-4-5@20250929"])(
  "sends an untouched Claude cloud model without an override: %s",
  async (current) => {
    const snapshot = {
      status: "ready",
      agents: [
        {
          key: first.pubkey,
          pubkey: first.pubkey,
          name: "Honey",
          type: "claude",
        },
      ],
    };
    const types = [
      {
        key: "claude",
        models: () => ({
          current,
          models: [
            { id: current, label: "Configured Claude", efforts: [] },
            { id: "haiku", label: "Haiku", efforts: [] },
          ],
        }),
      },
    ];
    const agents = {
      find: (pubkey: string) =>
        snapshot.agents.find((agent) => agent.pubkey === pubkey),
      joinable: () => [],
      sessionState: () => "unavailable" as const,
      subscribe: () => () => {},
      snapshot: () => snapshot,
      types: () => types,
    } as unknown as Agents;
    const h = mount({}, undefined, undefined, agents);
    const publish = vi.fn<Outbox["send"]>(() => "sent");
    const messages = createMessages(
      { supports: () => true, send: publish } as unknown as Outbox,
      first.pubkey,
      () => undefined,
      () => [],
      () => {},
    );
    h.messages.send.mockImplementation(messages.send);
    await h.user.type(h.input(), "use the configured model");
    await h.user.click(screen.getByRole("button", { name: "First Honey" }));
    await h.user.click(
      await screen.findByRole("button", {
        name: /Model.*effort/,
      }),
    );
    expect(
      await screen.findByRole("button", { name: "Model for Honey's next run" }),
    ).toHaveTextContent("Configured Claude");
    await h.user.keyboard("{Escape}");
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.calls[0]?.[0]).toMatchObject({
      tags: [
        ["h", "channel"],
        ["p", first.pubkey],
      ],
    });
  },
);

it("keeps an active Claude model when a follow-up composer picker is untouched", async () => {
  const { spawn, processes } = fakeSpawn();
  const claude = await ClaudeProcess.start(spawn, {
    cwd: "~/.buzz",
    systemPrompt: "test",
    model: "opus",
    sessionId: "s1",
  });
  onTestFinished(() => claude.kill());
  await claude.send("plain");
  const fake = processes[0];
  if (!fake) throw new Error("Expected Claude process");
  fake.hold = true;
  const quick = claude.send("quick", { model: "haiku" });
  const snapshot = {
    status: "ready",
    agents: [
      {
        key: first.pubkey,
        pubkey: first.pubkey,
        name: "Honey",
        type: "claude",
      },
    ],
  };
  const types = [
    {
      key: "claude",
      models: () => ({
        current: "opus",
        models: [
          { id: "opus", label: "Opus", efforts: [] },
          { id: "haiku", label: "Haiku", efforts: [] },
        ],
      }),
    },
  ];
  const agents = {
    find: (pubkey: string) =>
      snapshot.agents.find((agent) => agent.pubkey === pubkey),
    joinable: () => [],
    sessionState: () => "unavailable" as const,
    subscribe: () => () => {},
    snapshot: () => snapshot,
    types: () => types,
  } as unknown as Agents;
  const h = mount({}, undefined, undefined, agents);
  let steered: ReturnType<ClaudeProcess["send"]> | undefined;
  h.messages.send.mockImplementation(
    (
      _channel,
      content,
      _mentions,
      _attachments,
      _recovery,
      _references,
      picks,
    ) => {
      steered = claude.send(content, picks?.[first.pubkey]);
      return "sent";
    },
  );
  try {
    await h.user.type(h.input(), "keep working");
    await h.user.click(screen.getByRole("button", { name: "First Honey" }));
    await h.user.click(
      await screen.findByRole("button", {
        name: /Model.*effort/,
      }),
    );
    expect(
      await screen.findByRole("button", { name: "Model for Honey's next run" }),
    ).toHaveTextContent("Opus");
    await h.user.keyboard("{Escape}");
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    expect(h.messages.send).toHaveBeenCalledOnce();
    await waitFor(() => expect(fake.prompts).toHaveLength(3));
    expect(fake.models).toEqual(["opus", "haiku", "haiku"]);
  } finally {
    fake.finish();
    await Promise.all([quick, steered]);
  }
});

it("sends the model and effort shown by an untouched agent picker", async () => {
  const snapshot = {
    status: "ready",
    agents: [
      {
        key: first.pubkey,
        pubkey: first.pubkey,
        name: "Honey",
        type: "test/agent",
      },
    ],
  };
  const models = {
    current: "gpt-6.1-sol",
    sendDefaults: true,
    models: [
      {
        id: "gpt-6.1-sol",
        label: "GPT-6.1-Sol",
        effort: "high",
        efforts: [
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
        ],
      },
      { id: "other", label: "Other", efforts: [] },
    ],
  };
  const types = [{ key: "test/agent", models: () => models }];
  const agents = {
    find: (pubkey: string) =>
      snapshot.agents.find((agent) => agent.pubkey === pubkey),
    joinable: () => [],
    sessionState: () => "unavailable" as const,
    subscribe: () => () => {},
    snapshot: () => snapshot,
    types: () => types,
  } as unknown as Agents;
  const h = mount({}, undefined, undefined, agents);
  const media = vi
    .spyOn(h.session, "media")
    .mockReturnValue("buzz-media://localhost/honey-small");
  await h.user.type(h.input(), "use what you show");
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(
    await screen.findByRole("button", {
      name: /Model.*effort/,
    }),
  );
  expect(
    await screen.findByRole("button", {
      name: "Model for Honey's next run",
    }),
  ).toHaveTextContent("GPT-6.1-Sol");
  expect(
    await screen.findByLabelText("Effort for Honey's next run"),
  ).toHaveAttribute("aria-valuetext", "High");
  // A mentioned agent's profile may not be loaded yet (not a member), so ask for it.
  expect(h.session.profiles.ensure).toHaveBeenCalledWith(
    [first.pubkey],
    "background",
  );
  // Artwork arriving after the picker opens must use authenticated thumbnails.
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", picture: "https://art.test/honey.png" }],
    ]),
  );
  expect(
    screen.getByRole("dialog", { name: /Model.*effort/ }).querySelector("img"),
  ).toHaveAttribute("src", "buzz-media://localhost/honey-small");
  expect(media).toHaveBeenCalledWith("https://art.test/honey.png", "small");
  await h.user.keyboard("{Escape}");
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    expect.stringContaining("use what you show"),
    [first.pubkey],
    [],
    undefined,
    [],
    { [first.pubkey]: { model: "gpt-6.1-sol", effort: "high" } },
  );
});

it.each(["settings refresh", "model pick"])(
  "follows the new model's effort after %s without inheriting an untouched effort",
  async (change) => {
    let snapshot = {
      status: "ready",
      agents: [
        {
          key: first.pubkey,
          pubkey: first.pubkey,
          name: "Honey",
          type: "test/agent",
        },
      ],
    };
    let current = "fast";
    const models = [
      {
        id: "fast",
        label: "Fast",
        effort: "medium",
        efforts: [
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
        ],
      },
      {
        id: "deep",
        label: "Deep",
        effort: "high",
        efforts: [
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
        ],
      },
    ];
    const listeners = new Set<() => void>();
    const types = [
      {
        key: "test/agent",
        models: () => ({ current, models, sendDefaults: true }),
      },
    ];
    const agents = {
      find: (pubkey: string) =>
        snapshot.agents.find((agent) => agent.pubkey === pubkey),
      joinable: () => [],
      sessionState: () => "unavailable" as const,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      snapshot: () => snapshot,
      types: () => types,
    } as unknown as Agents;
    const h = mount({}, undefined, undefined, agents);
    await h.user.type(h.input(), "follow the shown defaults");
    await h.user.click(screen.getByRole("button", { name: "First Honey" }));
    const trigger = await screen.findByRole("button", {
      name: /Model.*effort/,
    });
    await h.user.click(trigger);
    expect(
      await screen.findByLabelText("Effort for Honey's next run"),
    ).toHaveAttribute("aria-valuetext", "Medium");
    expect(trigger).not.toHaveAttribute("data-selected");
    if (change === "settings refresh") {
      await act(async () => {
        current = "deep";
        snapshot = { ...snapshot };
        for (const listener of listeners) listener();
      });
    } else {
      await h.user.click(
        screen.getByRole("button", { name: "Model for Honey's next run" }),
      );
      await h.user.click(
        await screen.findByRole("menuitemradio", { name: "Deep" }),
      );
    }
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Model for Honey's next run",
        }),
      ).toHaveTextContent("Deep"),
    );
    expect(
      await screen.findByLabelText("Effort for Honey's next run"),
    ).toHaveAttribute("aria-valuetext", "High");
    if (change === "settings refresh")
      expect(trigger).not.toHaveAttribute("data-selected");
    await h.user.keyboard("{Escape}");
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    expect(h.messages.send).toHaveBeenLastCalledWith(
      "channel",
      expect.stringContaining("follow the shown defaults"),
      [first.pubkey],
      [],
      undefined,
      [],
      { [first.pubkey]: { model: "deep", effort: "high" } },
    );
  },
);

it("asks a mentioned agent of the viewer's for a model and effort on the next run only", async () => {
  // Snapshots are stable, as the service's are.
  const snapshot = {
    status: "ready",
    agents: [
      {
        key: first.pubkey,
        pubkey: first.pubkey,
        name: "Honey",
        type: "test/agent",
      },
    ],
  };
  const models = {
    current: "fast",
    models: [
      {
        id: "fast",
        label: "Fast",
        effort: "low",
        efforts: [
          { id: "low", label: "Low" },
          { id: "high", label: "High" },
        ],
      },
      {
        id: "deep",
        label: "Deep",
        efforts: [
          { id: "high", label: "High" },
          { id: "max", label: "Max" },
        ],
      },
    ],
  };
  const types = [{ key: "test/agent", models: () => models }];
  const agents = {
    find: (pubkey: string) =>
      snapshot.agents.find((agent) => agent.pubkey === pubkey),
    joinable: () => [],
    portable: async () => ({ agents: [] }),
    sessionState: () => "unavailable" as const,
    subscribe: () => () => {},
    snapshot: () => snapshot,
    types: () => types,
  } as unknown as Agents;
  const h = mount({}, undefined, undefined, agents);
  const picker = () =>
    screen.queryByRole("button", {
      name: /Model.*effort/,
    });
  const open = async () => {
    // Choices load asynchronously each time the agent is mentioned again.
    await h.user.click(
      await screen.findByRole("button", {
        name: /Model.*effort/,
      }),
    );
    // The edge-aligned thumb stays hidden until it is measured, which jsdom
    // cannot do, so the slider is not in the accessibility tree here.
    return screen.findByLabelText("Effort for Honey's next run");
  };
  const model = () =>
    screen.getByRole("button", { name: "Model for Honey's next run" });
  // Writes the message and mentions an agent before any pick is made.
  const write = async (name: string, text: string) => {
    // Not a click: the editor maps a click to a position, which jsdom lacks
    // layout for, so it would move the caret to the start of the draft.
    act(() => h.input().focus());
    await h.user.paste(text);
    await h.user.click(screen.getByRole("button", { name }));
  };
  const send = async () => {
    const sent = h.messages.send.mock.calls.length;
    await h.user.keyboard("{Escape}");
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(h.messages.send).toHaveBeenCalledTimes(sent + 1),
    );
  };
  expect(picker()).toBeNull();
  await h.user.click(screen.getByRole("button", { name: "Second Honey" }));
  // Someone else's agent, or a person, offers no choice.
  expect(picker()).toBeNull();
  await write("First Honey", "think hard");
  const slider = await open();
  expect(model()).toHaveTextContent("Fast");
  expect(slider).toHaveAttribute("aria-valuetext", "Low");
  expect(slider.closest("[data-unknown]")).toBeNull();
  slider.focus();
  await h.user.keyboard("{ArrowRight}");
  expect(slider).toHaveAttribute("aria-valuetext", "High");
  await send();
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    expect.stringContaining("think hard"),
    [second.pubkey, first.pubkey],
    [],
    undefined,
    [],
    { [first.pubkey]: { effort: "high" } },
  );
  await write("First Honey", "think deeper");
  const again = await open();
  expect(again).toHaveAttribute("aria-valuetext", "Low");
  // A new model keeps an effort it also offers.
  again.focus();
  await h.user.keyboard("{ArrowRight}");
  await h.user.click(model());
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  expect(model()).toHaveTextContent("Deep");
  const deep = await screen.findByLabelText("Effort for Honey's next run");
  expect(deep).toHaveAttribute("aria-valuetext", "High");
  await send();
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    expect.stringContaining("think deeper"),
    [first.pubkey],
    [],
    undefined,
    [],
    { [first.pubkey]: { model: "deep", effort: "high" } },
  );
  await write("First Honey", "as usual");
  await open();
  await h.user.click(model());
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  // Back to the agent's own model is no pick at all.
  await h.user.click(model());
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Fast" }),
  );
  expect(model()).toHaveTextContent("Fast");
  const usual = await screen.findByLabelText("Effort for Honey's next run");
  usual.focus();
  await h.user.keyboard("{ArrowRight}{Home}");
  expect(usual).toHaveAttribute("aria-valuetext", "Low");
  await send();
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    expect.stringContaining("as usual"),
    [first.pubkey],
    [],
  );
});

function soloModelPreferenceHarness(
  agents: Agents = sessionAgents("channel", [
    {
      id: "fast",
      label: "Fast",
      efforts: [
        { id: "low", label: "Low" },
        { id: "high", label: "High" },
      ],
    },
    {
      id: "deep",
      label: "Deep",
      efforts: [
        { id: "low", label: "Low" },
        { id: "high", label: "High" },
      ],
    },
  ]),
) {
  const options = {
    soloConversation: true,
    ownSoloConversation: true,
    chatPresentation: true,
    requireMention: true,
  };
  const mountChat = (
    channelId = "channel",
    extra: Partial<MessageComposerProps> = {},
  ) => {
    const channel = {
      id: channelId,
      channelType: "solo" as const,
      members: [first.pubkey, second.pubkey],
    };
    const channels = [channel, { ...channel, id: "other-chat" }];
    const channelList = { status: "ready" as const, channels };
    const composer = mount(
      { ...options, channelId, ...extra },
      undefined,
      undefined,
      agents,
    );
    composer.setLibrary([
      { pubkey: first.pubkey, name: "Honey" },
      { pubkey: second.pubkey, name: "Honey" },
    ]);
    composer.setProfiles(
      new Map([
        [first.pubkey, { name: "Honey", isAgent: true }],
        [second.pubkey, { name: "Honey", isAgent: true }],
      ]),
    );
    Object.assign(composer.session, {
      channels: {
        ...composer.session.channels,
        list: () => channelList,
      },
      channelWrites: {
        refreshMembership: vi.fn(async () => channel),
        addAgents: vi.fn(async () => {}),
      },
    });
    return composer;
  };
  const write = async (
    composer: ReturnType<typeof mount>,
    text: string,
    recipient = "First Honey",
  ) => {
    await composer.user.type(composer.input(), text);
    await composer.user.click(screen.getByRole("button", { name: recipient }));
  };
  const openPicker = async (composer: ReturnType<typeof mount>) =>
    composer.user.click(
      await screen.findByRole("button", { name: /Model.*effort/ }),
    );
  const modelButton = () =>
    screen.getByRole("button", { name: "Model for Honey in this chat" });
  const send = async (composer: ReturnType<typeof mount>) => {
    await composer.user.keyboard("{Escape}");
    await composer.user.click(
      screen.getByRole("button", { name: "Send message" }),
    );
  };
  return { mountChat, write, openPicker, modelButton, send };
}

it.each(["different", "same"])(
  "keeps pending Solo edits from two composers for %s agents and orders a later reset",
  async (target) => {
    const gate = deferred<void>();
    let tail: Promise<unknown> = gate.promise;
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (_name: string, run: () => unknown) => {
          const result = tail.then(run);
          tail = result.catch(() => {});
          return result;
        },
      },
    });
    const agents = sessionAgents(
      "channel",
      [
        { id: "fast", label: "Fast", efforts: [] },
        { id: "deep", label: "Deep", efforts: [] },
      ],
      [first.pubkey, second.pubkey],
    );
    const { mountChat } = soloModelPreferenceHarness(agents);
    const one = mountChat();
    // Composers on one draft address the same agents, so a reset from either
    // covers both. Different agents need the second composer's own draft.
    const two =
      target === "same"
        ? mountChat()
        : mountChat("channel", { threadRootId: "root" });
    const choose = async (
      h: ReturnType<typeof mount>,
      recipient: string,
      select = true,
    ) => {
      if (select)
        await h.user.click(
          within(h.container).getByRole("button", { name: recipient }),
        );
      await h.user.click(
        within(h.container).getByRole("button", { name: /Model.*effort/ }),
      );
      const model = screen
        .getAllByRole("button", { name: "Model for Honey in this chat" })
        .at(recipient === "First Honey" ? 0 : -1);
      if (!model) throw new Error("Missing addressed model control");
      await h.user.click(model);
      await h.user.click(
        await screen.findByRole("menuitemradio", { name: "Deep" }),
      );
      await h.user.keyboard("{Escape}");
    };
    try {
      await choose(one, "First Honey");
      await choose(
        two,
        target === "same" ? "First Honey" : "Second Honey",
        target !== "same",
      );
      expect(readView("scope", "solo:model-picks:channel", null)).toBeNull();
      await one.user.click(
        within(one.container).getByRole("button", { name: /Model.*effort/ }),
      );
      await one.user.click(
        screen.getByRole("button", { name: "Reset model and effort" }),
      );
    } finally {
      await act(async () => {
        gate.resolve();
        await tail;
      });
    }
    expect(readView("scope", "solo:model-picks:channel", null)).toEqual(
      target === "same"
        ? {}
        : {
            [second.pubkey]: { model: "deep", type: "test/agent" },
          },
    );
  },
);

it("keeps a peer's newer Solo snapshot when an earlier save completes", async () => {
  const gate = deferred<void>();
  const started = deferred<void>();
  let saved: Promise<unknown> | undefined;
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, run: () => unknown) => {
        const result = run();
        started.resolve();
        saved = gate.promise.then(() => result);
        return saved;
      },
    },
  });
  const { mountChat, write, openPicker, modelButton, send } =
    soloModelPreferenceHarness(
      sessionAgents(
        "channel",
        [
          { id: "fast", label: "Fast", efforts: [] },
          { id: "deep", label: "Deep", efforts: [] },
        ],
        [first.pubkey, second.pubkey],
      ),
    );
  const h = mountChat();
  await write(h, "Use the peer's choice");
  await openPicker(h);
  await h.user.click(modelButton());
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  await started.promise;
  const storageKey = `buzz-view.v1:${JSON.stringify(["scope", "solo:model-picks:channel"])}`;
  // Another window commits while this request's completion is still pending.
  const newer = JSON.stringify({
    [first.pubkey]: { model: "deep", type: "test/agent" },
    [second.pubkey]: { model: "deep", type: "test/agent" },
  });
  act(() => {
    localStorage.setItem(storageKey, newer);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: storageKey,
        newValue: newer,
        storageArea: localStorage,
      }),
    );
  });
  await h.user.keyboard("{Escape}");
  act(() => expect(h.commands().replaceRecipients([first, second])).toBe(true));
  await openPicker(h);
  const peerModel = () =>
    screen
      .getAllByRole("button", { name: "Model for Honey in this chat" })
      .at(-1);
  try {
    expect(peerModel()).toHaveTextContent("Deep");
  } finally {
    await act(async () => {
      gate.resolve();
      await saved;
    });
  }
  expect(peerModel()).toHaveTextContent("Deep");
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep" },
    [second.pubkey]: { model: "deep" },
  });
});

it("keeps initial saved choices pending, then supports retry without submitting defaults", async () => {
  const gate = deferred<never>();
  const entered = deferred<void>();
  const transact = modelStorage.transactModelPicks;
  let pending = true;
  const storage = vi
    .spyOn(modelStorage, "transactModelPicks")
    .mockImplementation((...args) => {
      if (!pending) return transact(...args);
      entered.resolve();
      return gate.promise;
    });
  onTestFinished(() => storage.mockRestore());
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: { model: "deep", type: "test/agent" },
  });
  const { mountChat, write, send } = soloModelPreferenceHarness();
  const h = mountChat();
  try {
    await entered.promise;
    await write(h, "Keep my prompt");
    expect(
      h
        .input()
        .closest("form")
        ?.querySelector('.buzz-loading-region[aria-busy="true"]'),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /Model.*for this chat/ }),
    ).toBeDisabled();
    h.submit();
    expect(h.messages.send).not.toHaveBeenCalled();
  } finally {
    await act(async () => gate.reject(new Error("IDB unavailable")));
  }
  expect(screen.getByRole("alert")).toHaveTextContent("Retry before sending");
  expect(h.input()).toHaveTextContent("Keep my prompt");
  pending = false;
  await h.user.click(
    screen.getByRole("button", { name: "Retry saved choices" }),
  );
  await choicesLoaded();
  expect(
    h.input().closest("form")?.querySelector(".buzz-loading-region"),
  ).not.toBeInTheDocument();
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep" },
  });
});

it("reuses confirmed Solo choices across remounts until they change", async () => {
  const transact = modelStorage.transactModelPicks;
  // Held storage calls run once released, as IDB does behind a long task.
  let held: ReturnType<typeof deferred<void>> | undefined;
  const storage = vi
    .spyOn(modelStorage, "transactModelPicks")
    .mockImplementation((...args) =>
      held ? held.promise.then(() => transact(...args)) : transact(...args),
    );
  onTestFinished(() => storage.mockRestore());
  const holdReads = () => {
    held = deferred<void>();
    return held;
  };
  const release = async (reads: ReturnType<typeof deferred<void>>) => {
    held = undefined;
    await act(async () => reads.resolve());
  };
  const busy = (h: ReturnType<typeof mount>) =>
    h
      .input()
      .closest("form")
      ?.querySelector('.buzz-loading-region[aria-busy="true"]');
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: { model: "deep", type: "test/agent" },
  });
  const { mountChat, write, openPicker, modelButton, send } =
    soloModelPreferenceHarness();
  const cold = mountChat();
  await choicesLoaded();
  cold.unmount();

  // Unchanged: the remount neither waits for storage nor loses the choice.
  const reads = holdReads();
  const unchanged = mountChat();
  expect(busy(unchanged)).toBeNull();
  await write(unchanged, "Unchanged");
  expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  await openPicker(unchanged);
  expect(modelButton()).toHaveTextContent("Deep");
  unchanged.unmount();
  await release(reads);

  // Another window changes the choice while no composer is mounted.
  const storageKey = `buzz-view.v1:${JSON.stringify(["scope", "solo:model-picks:channel"])}`;
  const fast = JSON.stringify({
    [first.pubkey]: { model: "fast", type: "test/agent" },
  });
  act(() => {
    localStorage.setItem(storageKey, fast);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: storageKey,
        newValue: fast,
        storageArea: localStorage,
      }),
    );
  });
  const fresh = holdReads();
  const changed = mountChat();
  await write(changed, "Changed elsewhere");
  expect(busy(changed)).not.toBeNull();
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  await release(fresh);
  await choicesLoaded();
  await openPicker(changed);
  expect(modelButton()).toHaveTextContent("Fast");

  // A remount while a choice made here is saving does not reuse the old copy.
  const lock = deferred<void>();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, run: () => unknown) => lock.promise.then(run),
    },
  });
  await changed.user.click(modelButton());
  await changed.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  await changed.user.keyboard("{Escape}");
  changed.unmount();
  const saving = holdReads();
  const remounted = mountChat();
  expect(busy(remounted)).not.toBeNull();
  await act(async () => lock.resolve());
  await release(saving);
  await choicesLoaded();
  await openPicker(remounted);
  await waitFor(() => expect(modelButton()).toHaveTextContent("Deep"));

  // The reread after that save is the copy the next remount reuses.
  // Send waits for the background reread to confirm the copy's version.
  remounted.unmount();
  const confirming = holdReads();
  const next = mountChat();
  expect(busy(next)).toBeNull();
  await write(next, "Changed here");
  await send(next);
  expect(next.messages.send).not.toHaveBeenCalled();
  await release(confirming);
  await waitFor(() => expect(next.messages.send).toHaveBeenCalledOnce());
  expect(next.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep" },
  });
});

it("confirms a reused Solo choice before Send and drops it after a failed read", async () => {
  const transact = modelStorage.transactModelPicks;
  let held: ReturnType<typeof deferred<void>> | undefined;
  let failing = false;
  const storage = vi
    .spyOn(modelStorage, "transactModelPicks")
    .mockImplementation((...args) => {
      const run = () =>
        failing
          ? Promise.reject(new Error("Saved choices are unreadable"))
          : transact(...args);
      return held ? held.promise.then(run) : run();
    });
  onTestFinished(() => storage.mockRestore());
  const holdReads = () => {
    held = deferred<void>();
    return held;
  };
  const release = async (reads: ReturnType<typeof deferred<void>>) => {
    held = undefined;
    await act(async () => reads.resolve());
  };
  const busy = (h: ReturnType<typeof mount>) =>
    h
      .input()
      .closest("form")
      ?.querySelector('.buzz-loading-region[aria-busy="true"]');
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: { model: "deep", type: "test/agent" },
  });
  const { mountChat, write, openPicker, modelButton, send } =
    soloModelPreferenceHarness();
  const cold = mountChat();
  await choicesLoaded();
  cold.unmount();

  // Another window's write has committed, but its notification has not come.
  localStorage.setItem(
    `buzz-view.v1:${JSON.stringify(["scope", "solo:model-picks:channel"])}`,
    JSON.stringify({ [first.pubkey]: { model: "fast", type: "test/agent" } }),
  );
  const reads = holdReads();
  const warm = mountChat();
  expect(busy(warm)).toBeNull();
  await write(warm, "Warm");
  await send(warm);
  expect(warm.messages.send).not.toHaveBeenCalled();
  await release(reads);
  expect(
    await screen.findByText(
      "Saved model and effort choices changed. Check them and send again.",
    ),
  ).toBeInTheDocument();
  expect(warm.messages.send).not.toHaveBeenCalled();
  await openPicker(warm);
  expect(modelButton()).toHaveTextContent("Fast");
  await warm.user.keyboard("{Escape}");
  await send(warm);
  await waitFor(() => expect(warm.messages.send).toHaveBeenCalledOnce());
  expect(warm.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "fast" },
  });
  warm.unmount();

  // A failed reread leaves no copy, so the next mount holds Send for its read.
  failing = true;
  const failed = mountChat();
  expect(busy(failed)).toBeNull();
  expect(
    await screen.findByRole("button", { name: "Retry saved choices" }),
  ).toBeInTheDocument();
  failed.unmount();
  failing = false;
  const retry = holdReads();
  const after = mountChat();
  await write(after, "After failure");
  expect(busy(after)).not.toBeNull();
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  await release(retry);
  await choicesLoaded();
});

it("holds a Solo Send that a warm composer gets before its mount read starts", async () => {
  const transact = modelStorage.transactModelPicks;
  let held: ReturnType<typeof deferred<void>> | undefined;
  const storage = vi
    .spyOn(modelStorage, "transactModelPicks")
    .mockImplementation((...args) =>
      held ? held.promise.then(() => transact(...args)) : transact(...args),
    );
  composerStrictMode = false;
  onTestFinished(() => {
    storage.mockRestore();
    onComposerCommit = undefined;
    composerStrictMode = true;
  });
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: { model: "deep", type: "test/agent" },
  });
  const { mountChat, write } = soloModelPreferenceHarness();
  const h = mountChat();
  await choicesLoaded();
  await write(h, "Early", "Second Honey");
  // Another window gives the recipient a choice; its notification has not come.
  localStorage.setItem(
    `buzz-view.v1:${JSON.stringify(["scope", "solo:model-picks:channel"])}`,
    JSON.stringify({
      [first.pubkey]: { model: "deep", type: "test/agent" },
      [second.pubkey]: { model: "fast", type: "test/agent" },
    }),
  );
  const reads = deferred<void>();
  held = reads;
  let submitted = false;
  onComposerCommit = () => {
    if (submitted) return;
    submitted = true;
    h.submit();
  };
  h.remount();
  onComposerCommit = undefined;
  expect(submitted).toBe(true);
  expect(h.messages.send).not.toHaveBeenCalled();
  held = undefined;
  await act(async () => reads.resolve());
  expect(
    await screen.findByText(
      "Saved model and effort choices changed. Check them and send again.",
    ),
  ).toBeInTheDocument();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("keeps a pending Solo Send through a scope notification and holds its draft", async () => {
  const transact = modelStorage.transactModelPicks;
  let held: ReturnType<typeof deferred<void>> | undefined;
  const storage = vi
    .spyOn(modelStorage, "transactModelPicks")
    .mockImplementation((...args) =>
      held ? held.promise.then(() => transact(...args)) : transact(...args),
    );
  onTestFinished(() => storage.mockRestore());
  const holdReads = () => {
    held = deferred<void>();
    return held;
  };
  const release = async (reads: ReturnType<typeof deferred<void>>) => {
    held = undefined;
    await act(async () => reads.resolve());
  };
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: { model: "deep", type: "test/agent" },
  });
  const { mountChat, write, send } = soloModelPreferenceHarness();
  const cold = mountChat();
  await choicesLoaded();
  cold.unmount();

  // Another Solo chat in this scope saves its choices while Send waits.
  const reads = holdReads();
  const warm = mountChat();
  await write(warm, "Warm");
  await send(warm);
  expect(warm.messages.send).not.toHaveBeenCalled();
  act(() => {
    writeView("scope", "solo:model-picks:other-chat", {
      [first.pubkey]: { model: "fast", type: "test/agent" },
    });
  });
  await release(reads);
  await waitFor(() => expect(warm.messages.send).toHaveBeenCalledOnce());
  expect(warm.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep" },
  });
  warm.unmount();

  // While Send waits, the draft it will send stays as it was clicked.
  const loadForward = composerForward.useComposerForward;
  const forward = vi
    .spyOn(composerForward, "useComposerForward")
    .mockImplementation((...args) => ({
      ...loadForward(...args),
      problem: undefined,
      blocked: false,
    }));
  onTestFinished(() => forward.mockRestore());
  writeView("scope", "draft:channel", {
    text: "",
    recipients: [],
    forward: {
      version: 1,
      origin: "https://another.example",
      channelId: "private",
      id: "c".repeat(64),
    },
  });
  const confirming = holdReads();
  const forwarding = mountChat();
  await write(forwarding, "Caption");
  const remove = () =>
    screen.getByRole("button", { name: "Remove forwarded message" });
  expect(remove()).toBeEnabled();
  forwarding.submit();
  await waitFor(() => expect(remove()).toBeDisabled());
  await release(confirming);
  await waitFor(() => expect(remove()).toBeEnabled());
  forwarding.unmount();
  forward.mockRestore();
  writeView("scope", "draft:channel", null);

  // Loading a saved draft while Send waits does not send that draft.
  const loading = holdReads();
  const replaced = mountChat();
  await write(replaced, "Mine");
  await send(replaced);
  expect(replaced.messages.send).not.toHaveBeenCalled();
  act(() => writeView("scope", "draft:channel", "Theirs"));
  await replaced.user.click(
    await screen.findByRole("button", { name: "Load saved draft" }),
  );
  expect(replaced.input()).toHaveTextContent("Theirs");
  await release(loading);
  expect(
    await screen.findByText(
      "The message changed while it waited. Check it and send again.",
    ),
  ).toBeInTheDocument();
  expect(replaced.messages.send).not.toHaveBeenCalled();
});

it("keeps New chat on its loading gate after a confirmed read", async () => {
  const transact = modelStorage.transactModelPicks;
  let held: ReturnType<typeof deferred<void>> | undefined;
  const storage = vi
    .spyOn(modelStorage, "transactModelPicks")
    .mockImplementation((...args) =>
      held ? held.promise.then(() => transact(...args)) : transact(...args),
    );
  onTestFinished(() => storage.mockRestore());
  const key = "solo:model-picks:solo:new-draft";
  writeView("scope", key, {
    [first.pubkey]: { model: "deep", type: "test/agent" },
  });
  const submission = {
    draftKey: "solo:new-draft",
    modelPicksKey: key,
    locked: false,
    disabled: false,
    submit: vi.fn(),
  };
  const { mountChat, write } = soloModelPreferenceHarness();
  const cold = mountChat("channel", { submission });
  await choicesLoaded();
  cold.unmount();
  const reads = deferred<void>();
  held = reads;
  const again = mountChat("channel", { submission });
  const busy = () =>
    again
      .input()
      .closest("form")
      ?.querySelector('.buzz-loading-region[aria-busy="true"]');
  expect(busy()).not.toBeNull();
  held = undefined;
  await act(async () => reads.resolve());
  await choicesLoaded();

  // A save in another chat rereads the picks. Keyboard Send stays refused.
  await write(again, "Start");
  const rereads = deferred<void>();
  held = rereads;
  act(() => {
    writeView("scope", "solo:model-picks:other-chat", {
      [first.pubkey]: { model: "fast", type: "test/agent" },
    });
  });
  await waitFor(() => expect(busy()).not.toBeNull());
  fireEvent.keyDown(again.input(), { key: "Enter", ctrlKey: true });
  held = undefined;
  await act(async () => rereads.resolve());
  await choicesLoaded();
  expect(submission.submit).not.toHaveBeenCalled();
});

it.each(["readable", "unreadable"])(
  "waits for a saved Solo snapshot to commit before submitting New chat after a %s acknowledgement",
  async (acknowledgement) => {
    const gate = deferred<void>();
    const completed = deferred<void>();
    let saving = false;
    let unreadable = false;
    const original = Storage.prototype.getItem;
    const read = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(function (this: Storage, key) {
        if (unreadable && key.includes("solo:model-picks:new-draft"))
          throw new Error("Saved choice acknowledgement is unreadable");
        return original.call(this, key);
      });
    onTestFinished(() => read.mockRestore());
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (_name: string, run: () => unknown) =>
          gate.promise.then(() => {
            const saved = run();
            unreadable = acknowledgement === "unreadable";
            return saved;
          }),
      },
    });
    const { mountChat, write, openPicker, modelButton } =
      soloModelPreferenceHarness();
    const submit = vi.fn();
    const h = mountChat("channel", {
      submission: {
        draftKey: "new-draft",
        modelPicksKey: "solo:model-picks:new-draft",
        locked: false,
        disabled: false,
        unsaved: (held) => {
          if (saving && !held) completed.resolve();
        },
        submit,
      },
    });
    await write(h, "Start with these choices");
    await openPicker(h);
    saving = true;
    await h.user.click(modelButton());
    await h.user.click(
      await screen.findByRole("menuitemradio", { name: "Deep" }),
    );
    await h.user.keyboard("{Escape}");
    await act(async () => {
      gate.resolve();
      // Persistence has finished, but this act batch has not committed its snapshot.
      await completed.promise;
      fireEvent.submit(screen.getByRole("form"));
      expect(submit).not.toHaveBeenCalled();
    });
    if (acknowledgement === "unreadable") {
      expect(
        screen.getByText(/Could not read saved model and effort/),
      ).toHaveTextContent("Retry before sending");
      unreadable = false;
      act(() => {
        fireEvent.click(
          screen.getByRole("button", { name: "Retry saved choices" }),
        );
        fireEvent.submit(screen.getByRole("form"));
        expect(submit).not.toHaveBeenCalled();
      });
    } else {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "choices are still saving",
      );
    }
    await choicesLoaded();
    fireEvent.submit(screen.getByRole("form"));
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0]?.[3]).toEqual({
      [first.pubkey]: { model: "deep" },
    });
    expect(submit.mock.calls[0]?.[5]).toBe(
      await modelStorage.transactModelPicks(
        "scope",
        ["solo:model-picks:new-draft"],
        (tx) => tx.version("solo:model-picks:new-draft"),
      ),
    );
  },
);

it("keeps a pending Solo choice out of Send until its persistence settles", async () => {
  const gate = deferred<void>();
  const started = deferred<void>();
  let saved: Promise<unknown> | undefined;
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, run: () => unknown) => {
        started.resolve();
        saved = gate.promise.then(run);
        return saved;
      },
    },
  });
  const { mountChat, write, openPicker, modelButton, send } =
    soloModelPreferenceHarness();
  const h = mountChat();
  await write(h, "Keep this prompt");
  await openPicker(h);
  await h.user.click(modelButton());
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  try {
    await send(h);
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "choices are still saving",
    );
    expect(h.input()).toHaveTextContent("Keep this prompt");
  } finally {
    await act(async () => {
      gate.resolve();
      await saved;
    });
  }
  await started.promise;
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep" },
  });
});

it.each(["missing", "rejected"])(
  "retains Solo intent when window ownership is %s",
  async (failure) => {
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
    const { mountChat, write, openPicker, modelButton, send } =
      soloModelPreferenceHarness();
    const h = mountChat();
    await write(h, "Use my selection");
    await openPicker(h);
    await h.user.click(modelButton());
    await h.user.click(
      await screen.findByRole("menuitemradio", { name: "Deep" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not save model and effort",
    );
    expect(readView("scope", "solo:model-picks:channel", null)).toBeNull();
    await send(h);
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
      [first.pubkey]: { model: "deep" },
    });
  },
);

it("sends and restores model and effort per Solo chat and agent", async () => {
  const { mountChat, write, openPicker, modelButton, send } =
    soloModelPreferenceHarness();
  const h = mountChat();
  await write(h, "a");
  await openPicker(h);
  await h.user.click(modelButton());
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  const effort = await screen.findByLabelText("Effort for Honey in this chat");
  effort.focus();
  await h.user.keyboard("{ArrowRight}");
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.[0]).toBe("channel");
  expect(h.messages.send.mock.calls[0]?.[1]).toContain("a");
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep", effort: "high" },
  });
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
    [first.pubkey]: { model: "deep", effort: "high", type: "test/agent" },
  });

  await write(h, "b", "Second Honey");
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(2));
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    expect.stringContaining("b"),
    [second.pubkey],
    [],
  );

  await write(h, "c");
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(3));
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    expect.stringContaining("c"),
    [first.pubkey],
    [],
    undefined,
    [],
    { [first.pubkey]: { model: "deep", effort: "high" } },
  );

  h.retarget({ channelId: "other-chat" });
  await write(h, "d");
  await openPicker(h);
  await waitFor(() => expect(modelButton()).toHaveTextContent("Fast"));
  await h.user.keyboard("{Escape}");
  h.retarget({ channelId: "channel" });
  await write(h, "e");
  await openPicker(h);
  await waitFor(() => expect(modelButton()).toHaveTextContent("Deep"));
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(4));

  h.unmount();
  const reopened = mountChat();
  await reopened.user.type(reopened.input(), "d");
  await reopened.user.click(
    screen.getByRole("button", { name: "First Honey" }),
  );
  await reopened.user.click(
    await screen.findByRole("button", { name: /Model.*effort/ }),
  );
  expect(
    screen.getByRole("button", { name: "Model for Honey in this chat" }),
  ).toHaveTextContent("Deep");
  expect(
    await screen.findByLabelText("Effort for Honey in this chat"),
  ).toHaveAttribute("aria-valuetext", "High");
  await send(reopened);
  await waitFor(() => expect(reopened.messages.send).toHaveBeenCalledOnce());
  expect(reopened.messages.send.mock.calls[0]?.[1]).toContain("d");
  expect(reopened.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
  expect(reopened.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep", effort: "high" },
  });
});

it("retains an explicitly selected default Solo model and effort after provider defaults change", async () => {
  const efforts = [
    { id: "low", label: "Low" },
    { id: "high", label: "High" },
  ];
  const fast = { id: "fast", label: "Fast", effort: "low", efforts };
  const models = [fast, { id: "deep", label: "Deep", efforts }];
  const agents = sessionAgents("channel", models);
  let current = "fast";
  const type = agents.types()[0];
  if (!type) throw new Error("The fixture agent type should exist.");
  const types = [{ ...type, models: () => ({ current, models }) }];
  const { mountChat, write, openPicker, modelButton, send } =
    soloModelPreferenceHarness({ ...agents, types: () => types } as Agents);
  const h = mountChat();
  await write(h, "pin the default");
  await openPicker(h);
  for (const name of ["Deep", "Fast"]) {
    await h.user.click(modelButton());
    await h.user.click(await screen.findByRole("menuitemradio", { name }));
  }
  const effort = await screen.findByLabelText("Effort for Honey in this chat");
  effort.focus();
  await h.user.keyboard("{ArrowRight}{Home}");
  expect(effort).toHaveAttribute("aria-valuetext", "Low");
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
    [first.pubkey]: { model: "fast", effort: "low", type: "test/agent" },
  });
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  h.unmount();
  current = "deep";
  fast.effort = "high";
  const reopened = mountChat();
  await write(reopened, "keep Fast");
  await openPicker(reopened);
  expect(modelButton()).toHaveTextContent("Fast");
  expect(
    await screen.findByLabelText("Effort for Honey in this chat"),
  ).toHaveAttribute("aria-valuetext", "Low");
  await send(reopened);
  await waitFor(() => expect(reopened.messages.send).toHaveBeenCalledOnce());
  expect(reopened.messages.send).toHaveBeenLastCalledWith(
    "channel",
    expect.stringContaining("keep Fast"),
    [first.pubkey],
    [],
    undefined,
    [],
    { [first.pubkey]: { model: "fast", effort: "low" } },
  );
});

it("keeps newer Solo choices when a background upload restores its draft", async () => {
  const { mountChat, write, openPicker, modelButton, send } =
    soloModelPreferenceHarness();
  const h = mountChat();
  const gate = deferred<ReturnType<typeof uploadDescriptor>>();
  const upload = vi.fn(() => gate.promise);
  h.retarget({ session: { ...h.session, attachments: { upload } } });
  await write(h, "original caption");
  await openPicker(h);
  await h.user.click(modelButton());
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  await h.user.keyboard("{Escape}");
  attachByPaste(h.input(), attachmentFile("original.txt"));
  try {
    await waitFor(() => expect(upload).toHaveBeenCalledOnce());
    await send(h);
    await waitFor(() =>
      expect(h.input().value).not.toContain("original caption"),
    );
    await openPicker(h);
    await h.user.click(
      screen.getByRole("button", { name: "Reset model and effort" }),
    );
    await h.user.keyboard("{Escape}");
  } finally {
    await act(async () => gate.reject(new Error("offline")));
  }
  await waitFor(() => expect(h.input().value).toContain("original caption"));
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({});
  await openPicker(h);
  expect(modelButton()).toHaveTextContent("Fast");
  await h.user.keyboard("{Escape}");
  await h.user.click(
    screen.getByRole("button", { name: "Remove original.txt" }),
  );
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    expect.stringContaining("original caption"),
    [first.pubkey],
    [],
  );
});

it("retries an unreadable initial Solo preference without silently sending defaults", async () => {
  const { mountChat, write, openPicker, modelButton, send } =
    soloModelPreferenceHarness();
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: { model: "deep", effort: "high", type: "test/agent" },
  });
  const storageKey = `buzz-view.v1:${JSON.stringify(["scope", "solo:model-picks:channel"])}`;
  const getItem = Storage.prototype.getItem;
  let unavailable = true;
  const read = vi
    .spyOn(Storage.prototype, "getItem")
    .mockImplementation(function (this: Storage, key) {
      if (key === storageKey && unavailable)
        throw new DOMException("Storage unavailable");
      return getItem.call(this, key);
    });
  onTestFinished(() => read.mockRestore());
  const h = mountChat();
  await write(h, "Keep my saved model");
  await send(h);
  expect(
    await screen.findByText(/Could not read saved model and effort/),
  ).toBeVisible();
  expect(h.messages.send).not.toHaveBeenCalled();
  await h.user.click(
    screen.getByRole("button", { name: "Retry saved choices" }),
  );
  expect(
    screen.getByText(/Could not read saved model and effort/),
  ).toBeVisible();
  unavailable = false;
  await h.user.click(
    screen.getByRole("button", { name: "Retry saved choices" }),
  );
  await openPicker(h);
  expect(modelButton()).toHaveTextContent("Deep");
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep", effort: "high" },
  });
});

it("discloses supported fallbacks for unavailable saved Solo choices", async () => {
  const { mountChat, modelButton, send } = soloModelPreferenceHarness();
  const removedModelPick = {
    model: "removed",
    effort: "high",
    type: "test/agent",
  };
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: removedModelPick,
  });
  const unsupported = mountChat();
  await unsupported.user.type(unsupported.input(), "a");
  await unsupported.user.click(
    screen.getByRole("button", { name: "First Honey" }),
  );
  const trigger = await screen.findByRole("button", { name: /Model.*effort/ });
  expect(trigger).toHaveAttribute("data-selected", "");
  expect(trigger).toHaveAccessibleDescription(
    /Saved model is unavailable\. Using Fast with the provider's default effort\./,
  );
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
    [first.pubkey]: removedModelPick,
  });
  await unsupported.user.click(trigger);
  const modelStatus = within(screen.getByRole("dialog")).getByRole("status", {
    name: "Saved model and effort availability",
  });
  expect(modelStatus).toHaveTextContent(
    /Saved model is unavailable\. Using Fast with the provider's default effort\./,
  );
  expect(modelButton()).toHaveTextContent("Fast");
  expect(
    await screen.findByLabelText("Effort for Honey in this chat"),
  ).toHaveAttribute("aria-valuetext", "Default");
  await send(unsupported);
  await waitFor(() => expect(unsupported.messages.send).toHaveBeenCalledOnce());
  expect(unsupported.messages.send).toHaveBeenCalledWith(
    "channel",
    expect.stringContaining("a"),
    [first.pubkey],
    [],
  );
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
    [first.pubkey]: removedModelPick,
  });

  unsupported.unmount();
  const removedEffortPick = {
    model: "deep",
    effort: "ultra",
    type: "test/agent",
  };
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: removedEffortPick,
  });
  const unsupportedEffort = mountChat();
  await unsupportedEffort.user.type(unsupportedEffort.input(), "b");
  await unsupportedEffort.user.click(
    screen.getByRole("button", { name: "First Honey" }),
  );
  const effortTrigger = await screen.findByRole("button", {
    name: /Model.*effort/,
  });
  await waitFor(() =>
    expect(effortTrigger).toHaveAccessibleDescription(
      /Saved effort is unavailable for Deep\. Using Deep with the provider's default effort\./,
    ),
  );
  await unsupportedEffort.user.click(effortTrigger);
  const effortStatus = within(screen.getByRole("dialog")).getByRole("status", {
    name: "Saved model and effort availability",
  });
  expect(effortStatus).toHaveTextContent(
    /Saved effort is unavailable for Deep\. Using Deep with the provider's default effort\./,
  );
  expect(
    await screen.findByLabelText("Effort for Honey in this chat"),
  ).toHaveAttribute("aria-valuetext", "Default");
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
    [first.pubkey]: removedEffortPick,
  });
  await unsupportedEffort.user.keyboard("{Escape}");
  await send(unsupportedEffort);
  await waitFor(() =>
    expect(unsupportedEffort.messages.send).toHaveBeenCalledOnce(),
  );
  expect(unsupportedEffort.messages.send.mock.calls[0]?.[1]).toContain("b");
  expect(unsupportedEffort.messages.send.mock.calls[0]?.[2]).toEqual([
    first.pubkey,
  ]);
  expect(unsupportedEffort.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep" },
  });
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
    [first.pubkey]: removedEffortPick,
  });
  unsupportedEffort.unmount();
});

it.each([
  {
    description: "a removed saved model",
    savedPick: { model: "removed", effort: "high", type: "test/agent" },
    expected:
      /Saved model is unavailable\. Send omits model and effort overrides; the agent or provider decides which model runs\./,
  },
  {
    description: "an unavailable effort-only pick",
    savedPick: { effort: "high", type: "test/agent" },
    expected:
      /Saved effort is unavailable\. Send omits model and effort overrides; the agent or provider decides which model runs\./,
  },
])(
  "does not promise the first listed model when no current model is available for $description",
  async ({ savedPick, expected }) => {
    const models = [{ id: "fast", label: "Fast", efforts: [] }];
    const readyAgents = sessionAgents("channel", models);
    const type = readyAgents.types()[0];
    if (!type) throw new Error("The fixture agent type should exist.");
    const noCurrentTypes = [
      { ...type, models: () => ({ current: "", models }) },
    ];
    const agents = {
      ...readyAgents,
      types: () => noCurrentTypes,
    } as Agents;
    const { mountChat, send } = soloModelPreferenceHarness(agents);
    writeView("scope", "solo:model-picks:channel", {
      [first.pubkey]: savedPick,
    });
    const composer = mountChat();
    await composer.user.type(composer.input(), "a");
    await composer.user.click(
      screen.getByRole("button", { name: "First Honey" }),
    );

    const trigger = await screen.findByRole("button", {
      name: /Model.*effort/,
    });
    expect(trigger).toHaveAccessibleDescription(expected);
    await composer.user.click(trigger);
    expect(
      within(screen.getByRole("dialog")).getByRole("status", {
        name: "Saved model and effort availability",
      }),
    ).toHaveTextContent(expected);
    await send(composer);

    await waitFor(() => expect(composer.messages.send).toHaveBeenCalledOnce());
    expect(composer.messages.send.mock.calls[0]?.slice(0, 4)).toEqual([
      "channel",
      expect.stringContaining("a"),
      [first.pubkey],
      [],
    ]);
    expect(composer.messages.send.mock.calls[0]).toHaveLength(4);
    expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
      [first.pubkey]: savedPick,
    });
    composer.unmount();
  },
);

it("waits for a saved Solo pick's catalog before disclosing its fallback", async () => {
  let resolveModels!: (models: Models) => void;
  const pendingModels = new Promise<Models>((resolve) => {
    resolveModels = resolve;
  });
  const readyAgents = sessionAgents("channel");
  const type = readyAgents.types()[0];
  if (!type) throw new Error("The fixture agent type should exist.");
  const delayedTypes = [{ ...type, models: () => pendingModels }];
  const agents = {
    ...readyAgents,
    types: () => delayedTypes,
  } as Agents;
  const { mountChat, write } = soloModelPreferenceHarness(agents);
  const savedPick = {
    model: "removed",
    effort: "high",
    type: "test/agent",
  };
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: savedPick,
  });
  const h = mountChat();
  try {
    await write(h, "Wait for the catalog");
    const trigger = await screen.findByRole("button", {
      name: "Model, effort, and session controls for this chat",
    });
    expect(trigger).not.toHaveAttribute("data-selected");
    expect(trigger).not.toHaveAccessibleDescription(
      /Saved model is unavailable/,
    );
    await h.user.click(trigger);
    const dialog = within(screen.getByRole("dialog"));
    const availability = dialog.getByRole("status", {
      name: "Saved model and effort availability",
    });
    expect(availability).toHaveTextContent(/^\s*$/);
    expect(
      screen.getByText("Loading model and effort…").closest("[role=status]"),
    ).toHaveAttribute("aria-busy", "true");
    expect(
      screen.queryByText(/Saved model is unavailable/),
    ).not.toBeInTheDocument();

    await act(async () => {
      resolveModels({
        current: "fast",
        models: [{ id: "fast", label: "Fast", efforts: [] }],
      });
      await pendingModels;
    });
    const status = await dialog.findByRole("status", {
      name: "Saved model and effort availability",
    });
    expect(status).toBe(availability);
    expect(status).toHaveTextContent(
      /Saved model is unavailable\. Using Fast\./,
    );
    expect(status).toBeVisible();
    expect(trigger).toHaveAttribute("data-selected", "");
    expect(trigger).toHaveAccessibleDescription(
      /Saved model is unavailable\. Using Fast\./,
    );
    expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
      [first.pubkey]: savedPick,
    });
  } finally {
    h.unmount();
    resolveModels({
      current: "fast",
      models: [{ id: "fast", label: "Fast", efforts: [] }],
    });
    await pendingModels;
  }
});

it("shows an unavailable Solo pick when the catalog has no selectable controls", async () => {
  const { mountChat } = soloModelPreferenceHarness(
    sessionAgents(
      "channel",
      [{ id: "fast", label: "Fast", efforts: [] }],
      [first.pubkey],
      false,
    ),
  );
  const removedPick = {
    model: "removed",
    effort: "high",
    type: "test/agent",
  };
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: removedPick,
  });

  const composer = mountChat();
  await composer.user.type(composer.input(), "a");
  await composer.user.click(
    screen.getByRole("button", { name: "First Honey" }),
  );

  const trigger = await screen.findByRole("button", { name: /Model.*effort/ });
  expect(trigger).toHaveAccessibleDescription(
    /Saved model is unavailable\. Using Fast\./,
  );
  await composer.user.click(trigger);
  const dialog = within(screen.getByRole("dialog"));
  const status = dialog.getByRole("status", {
    name: "Saved model and effort availability",
  });
  expect(status).toHaveTextContent(/Saved model is unavailable\. Using Fast\./);
  const cardNotice = dialog
    .getAllByText(/Saved model is unavailable\. Using Fast\./)
    .find((node) => node.closest("[data-agent-model-card]"));
  expect(cardNotice).toBeDefined();
  if (!cardNotice)
    throw new Error("The fallback notice should be in its card.");
  expect(cardNotice).toBeVisible();
  expect(screen.getByText(/Fast · No thinking options/)).toBeVisible();
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
    [first.pubkey]: removedPick,
  });
  await composer.user.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Reset model and effort",
    }),
  );
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({});
  expect(composer.input()).toHaveFocus();
  composer.unmount();
});

it.each([true, false])(
  "does not claim a supported fallback when the loaded catalog has no models (session controls: %s)",
  async (includeSessionControls) => {
    const { mountChat, send } = soloModelPreferenceHarness(
      sessionAgents("channel", [], [first.pubkey], includeSessionControls),
    );
    const savedPick = {
      model: "removed",
      effort: "high",
      type: "test/agent",
    };
    writeView("scope", "solo:model-picks:channel", {
      [first.pubkey]: savedPick,
    });
    const composer = mountChat();
    const publish = vi.fn<Outbox["send"]>(() => "sent");
    composer.messages.send.mockImplementation(
      createMessages(
        { supports: () => true, send: publish } as unknown as Outbox,
        first.pubkey,
        () => undefined,
        () => [],
        () => {},
      ).send,
    );
    await composer.user.type(composer.input(), "Use the agent default");
    await composer.user.click(
      screen.getByRole("button", { name: "First Honey" }),
    );

    const trigger = await screen.findByRole("button", {
      name: /Model.*effort/,
    });
    expect(trigger).toHaveAccessibleDescription(
      /Saved model is unavailable\. No supported model is listed in the loaded catalog\. Send omits model and effort overrides and uses the agent's defaults\./,
    );
    await composer.user.click(trigger);
    const availability = within(screen.getByRole("dialog")).getByRole(
      "status",
      {
        name: "Saved model and effort availability",
      },
    );
    expect(availability).toHaveTextContent(
      /No supported model is listed in the loaded catalog\. Send omits model and effort overrides and uses the agent's defaults\./,
    );
    expect(screen.getByText("Model unavailable")).toBeVisible();
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
    expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
      [first.pubkey]: savedPick,
    });

    await send(composer);
    await waitFor(() => expect(composer.messages.send).toHaveBeenCalledOnce());
    expect(publish).toHaveBeenCalledOnce();
    expect(
      publish.mock.calls[0]?.[0].tags.filter(
        ([name]) => name === "model" || name === "effort",
      ),
    ).toEqual([]);
    expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
      [first.pubkey]: savedPick,
    });
    composer.unmount();
  },
);

it.each([
  { missing: "inventory", recovery: "retry" },
  { missing: "type", recovery: "reset" },
])(
  "recovers missing Solo $missing with $recovery and keeps retained choices usable",
  async ({ missing, recovery }) => {
    let resolveModels!: (value: Models) => void;
    const pendingModels = new Promise<Models>((resolve) => {
      resolveModels = resolve;
    });
    const readyAgents = sessionAgents("channel");
    const type = readyAgents.types()[0];
    if (!type) throw new Error("The fixture agent type should exist.");
    const delayedTypes = [{ ...type, models: () => pendingModels }];
    const readySnapshot = readyAgents.snapshot();
    let snapshot: ReturnType<Agents["snapshot"]> = {
      ...readySnapshot,
      status: missing === "type" ? "ready" : "loading",
      agents: missing === "type" ? readySnapshot.agents : [],
    };
    let typesAvailable = missing !== "type";
    const absentTypes: ReturnType<Agents["types"]> = [];
    const listeners = new Set<() => void>();
    const loadInventory = () => {
      snapshot = readySnapshot;
      typesAvailable = true;
      for (const listener of listeners) listener();
    };
    const agents = {
      ...readyAgents,
      snapshot: () => snapshot,
      find: (pubkey: string) =>
        snapshot.agents.find((agent) => agent.pubkey === pubkey),
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      types: () => (typesAvailable ? delayedTypes : absentTypes),
    } as Agents;
    const { mountChat, write, send } = soloModelPreferenceHarness(agents);
    writeView("scope", "solo:model-picks:channel", {
      [first.pubkey]: { model: "deep", effort: "high", type: "test/agent" },
    });
    const h = mountChat();
    const refresh = vi.fn(async () => loadInventory());
    Object.assign(h.session, {
      agentChoices: { ...h.session.agentChoices, refresh },
    });
    try {
      await write(h, "a");
      await send(h);
      expect(h.messages.send).not.toHaveBeenCalled();
      expect(await screen.findByRole("alert")).toHaveTextContent(
        missing === "type"
          ? "Saved model and effort choices could not be loaded"
          : "Saved model and effort choices are still loading",
      );
      act(() => {
        snapshot = { ...snapshot, status: "error", error: "Inventory offline" };
        for (const listener of listeners) listener();
      });
      await send(h);
      expect(h.messages.send).not.toHaveBeenCalled();
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Saved model and effort choices could not be loaded",
      );
      await h.user.click(
        screen.getByRole("button", { name: "Model and effort for this chat" }),
      );
      if (recovery === "reset") {
        await h.user.click(
          screen.getByRole("button", { name: "Reset model and effort" }),
        );
        expect(readView("scope", "solo:model-picks:channel", null)).toEqual({});
        await send(h);
        await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
        expect(h.messages.send).toHaveBeenLastCalledWith(
          "channel",
          expect.stringContaining("a"),
          [first.pubkey],
          [],
        );
        expect(refresh).not.toHaveBeenCalled();
        return;
      }
      await h.user.click(screen.getByRole("button", { name: "Retry agents" }));
      expect(refresh).toHaveBeenCalledOnce();
      await h.user.keyboard("{Escape}");
      await send(h);
      expect(h.messages.send).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        loadInventory();
        resolveModels({
          current: "fast",
          models: [
            {
              id: "fast",
              label: "Fast",
              efforts: [{ id: "low", label: "Low" }],
            },
            {
              id: "deep",
              label: "Deep",
              efforts: [{ id: "high", label: "High" }],
            },
          ],
        });
        await pendingModels;
      });
    }
    await send(h);
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
      [first.pubkey]: { model: "deep", effort: "high" },
    });
    act(() => {
      snapshot = {
        ...readySnapshot,
        status: "error",
        error: "Inventory refresh offline",
      };
      for (const listener of listeners) listener();
    });
    await write(h, "keep using the loaded choices");
    await h.user.click(
      await screen.findByRole("button", { name: /Model.*effort/ }),
    );
    expect(
      await screen.findByRole("button", {
        name: "Model for Honey in this chat",
      }),
    ).toHaveTextContent("Deep");
    expect(
      await screen.findByLabelText("Effort for Honey in this chat"),
    ).toHaveAttribute("aria-valuetext", "High");
    await send(h);
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(2));
    expect(h.messages.send).toHaveBeenLastCalledWith(
      "channel",
      expect.stringContaining("keep using the loaded choices"),
      [first.pubkey],
      [],
      undefined,
      [],
      { [first.pubkey]: { model: "deep", effort: "high" } },
    );
  },
);

it("keeps saved Solo choices after catalog failure and retries before sending", async () => {
  const agents = sessionAgents("channel", [
    { id: "fast", label: "Fast", efforts: [] },
    {
      id: "deep",
      label: "Deep",
      efforts: [{ id: "high", label: "High" }],
    },
  ]);
  const type = agents.types()[0];
  if (!type?.models) throw new Error("Expected a model catalog");
  const models = vi
    .fn(type.models)
    .mockRejectedValue(new Error("Catalog offline"));
  const types = [{ ...type, models }];
  const { mountChat, write, openPicker, modelButton, send } =
    soloModelPreferenceHarness({ ...agents, types: () => types });
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: { model: "deep", effort: "high", type: "test/agent" },
  });
  const h = mountChat();
  await write(h, "Keep my choices");
  const trigger = await screen.findByRole("button", {
    name: "Model, effort, and session controls for this chat",
  });
  expect(trigger).not.toHaveAttribute("data-selected");
  expect(trigger).not.toHaveAccessibleDescription(
    /Saved model is unavailable|Saved effort is unavailable/,
  );
  await openPicker(h);
  await screen.findByText("Model and effort could not be loaded.");
  expect(
    screen.queryByText(
      /Saved model is unavailable|Saved effort is unavailable/,
    ),
  ).not.toBeInTheDocument();
  await send(h);
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Saved model and effort choices could not be loaded",
  );
  await openPicker(h);
  models.mockImplementation(type.models);
  await h.user.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(modelButton()).toHaveTextContent("Deep"));
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep", effort: "high" },
  });
});

it("resets all displayed Solo agents against storage before its event arrives", async () => {
  const agents = sessionAgents(
    "channel",
    [
      { id: "fast", label: "Fast", efforts: [] },
      { id: "deep", label: "Deep", efforts: [] },
    ],
    [first.pubkey, second.pubkey],
  );
  const { mountChat, write, openPicker, send } =
    soloModelPreferenceHarness(agents);
  const unrelated = { model: "deep", type: "test/agent" };
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: { model: "deep", type: "test/agent" },
    [resourceOwner]: unrelated,
  });
  const h = mountChat();
  await write(h, "a");
  await h.user.click(screen.getByRole("button", { name: "Second Honey" }));
  await openPicker(h);
  await waitFor(() =>
    expect(
      screen.getAllByRole("button", {
        name: "Model for Honey in this chat",
      }),
    ).toHaveLength(2),
  );
  // Another window has written, but this window has not received its event.
  localStorage.setItem(
    `buzz-view.v1:${JSON.stringify(["scope", "solo:model-picks:channel"])}`,
    JSON.stringify({
      [first.pubkey]: { model: "deep", type: "test/agent" },
      [second.pubkey]: { model: "deep", type: "test/agent" },
      [resourceOwner]: unrelated,
    }),
  );
  await h.user.click(
    screen.getByRole("button", { name: "Reset model and effort" }),
  );
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
    [resourceOwner]: unrelated,
  });
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send).toHaveBeenCalledWith(
    "channel",
    expect.stringContaining("a"),
    [first.pubkey, second.pubkey],
    [],
  );
});

it("rebases picker edits onto storage updated before the displayed choices rerender", async () => {
  const agents = sessionAgents(
    "channel",
    [
      { id: "fast", label: "Fast", efforts: [] },
      { id: "deep", label: "Deep", efforts: [] },
    ],
    [first.pubkey, second.pubkey],
  );
  const { mountChat, write, openPicker, send } =
    soloModelPreferenceHarness(agents);
  const key = "solo:model-picks:channel";
  const fast = { model: "fast", type: "test/agent" };
  const deep = { model: "deep", type: "test/agent" };
  writeView("scope", key, { [first.pubkey]: fast, [second.pubkey]: fast });
  const h = mountChat();
  await write(h, "a");
  await h.user.click(screen.getByRole("button", { name: "Second Honey" }));
  await openPicker(h);
  const models = await screen.findAllByRole("button", {
    name: "Model for Honey in this chat",
  });
  expect(models).toHaveLength(2);
  const firstModel = models[0];
  if (!firstModel) throw new Error("Expected the first agent's model control");
  await h.user.click(firstModel);
  const option = await screen.findByRole("menuitemradio", { name: "Deep" });
  const storageKey = `buzz-view.v1:${JSON.stringify(["scope", key])}`;
  act(() => {
    localStorage.setItem(
      storageKey,
      JSON.stringify({ [first.pubkey]: fast, [second.pubkey]: deep }),
    );
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: storageKey,
        storageArea: localStorage,
      }),
    );
    fireEvent.click(option);
  });
  expect(readView("scope", key, null)).toEqual({
    [first.pubkey]: deep,
    [second.pubkey]: deep,
  });
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep" },
    [second.pubkey]: { model: "deep" },
  });
});

it("keeps unsaved Solo choices across edits to another agent and storage updates", async () => {
  const agents = sessionAgents(
    "channel",
    [
      { id: "fast", label: "Fast", efforts: [] },
      { id: "deep", label: "Deep", efforts: [] },
    ],
    [first.pubkey, second.pubkey],
  );
  const { mountChat, write, openPicker, modelButton, send } =
    soloModelPreferenceHarness(agents);
  const storageKey = `buzz-view.v1:${JSON.stringify(["scope", "solo:model-picks:channel"])}`;
  const h = mountChat();
  await write(h, "a");
  const originalSetItem = Storage.prototype.setItem;
  const failedWrite = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, key, value) {
      if (key === storageKey) throw new DOMException("Storage is full");
      originalSetItem.call(this, key, value);
    });
  onTestFinished(() => failedWrite.mockRestore());
  await openPicker(h);
  await h.user.click(modelButton());
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not save model and effort for this chat",
  );
  await h.user.keyboard("{Escape}");
  const unrelated = { model: "deep", type: "test/agent" };
  act(() => {
    originalSetItem.call(
      localStorage,
      storageKey,
      JSON.stringify({ [resourceOwner]: unrelated }),
    );
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: storageKey,
        storageArea: localStorage,
      }),
    );
  });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Could not save model and effort for this chat",
  );
  await h.user.click(screen.getByRole("button", { name: "Second Honey" }));
  await openPicker(h);
  const models = await waitFor(() => {
    const buttons = screen.getAllByRole("button", {
      name: "Model for Honey in this chat",
    });
    expect(buttons).toHaveLength(2);
    return buttons;
  });
  expect(models[0]).toHaveTextContent("Deep");
  const secondModel = models[1];
  if (!secondModel) throw new Error("The second agent's model should exist.");
  await h.user.click(secondModel);
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  await send(h);
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep" },
    [second.pubkey]: { model: "deep" },
  });
  failedWrite.mockRestore();
  await write(h, "b");
  await h.user.click(screen.getByRole("button", { name: "Second Honey" }));
  await openPicker(h);
  const restoredSecondModel = screen.getAllByRole("button", {
    name: "Model for Honey in this chat",
  })[1];
  if (!restoredSecondModel)
    throw new Error("The second agent's model should exist after sending.");
  await h.user.click(restoredSecondModel);
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Fast" }),
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
    [first.pubkey]: { model: "deep", type: "test/agent" },
    [second.pubkey]: { model: "fast", type: "test/agent" },
    [resourceOwner]: unrelated,
  });
});

it("resets saved Solo choices and reports persistence failures", async () => {
  const { mountChat, openPicker, modelButton, send } =
    soloModelPreferenceHarness();
  writeView("scope", "solo:model-picks:channel", {
    [first.pubkey]: { model: "deep", effort: "high", type: "test/agent" },
    [second.pubkey]: { model: "deep", effort: "low", type: "test/agent" },
  });
  const resetChat = mountChat();
  await resetChat.user.type(resetChat.input(), "a");
  await resetChat.user.click(
    screen.getByRole("button", { name: "First Honey" }),
  );
  await openPicker(resetChat);
  await resetChat.user.click(
    screen.getByRole("button", { name: "Reset model and effort" }),
  );
  expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
    [second.pubkey]: { model: "deep", effort: "low", type: "test/agent" },
  });
  await send(resetChat);
  await waitFor(() => expect(resetChat.messages.send).toHaveBeenCalledOnce());
  expect(resetChat.messages.send).toHaveBeenCalledWith(
    "channel",
    expect.stringContaining("a"),
    [first.pubkey],
    [],
  );
  const key = `buzz-view.v1:${JSON.stringify([
    "scope",
    "solo:model-picks:channel",
  ])}`;
  const originalSetItem = Storage.prototype.setItem;
  const failedWrite = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, storageKey, value) {
      if (storageKey === key) throw new DOMException("Storage is full");
      originalSetItem.call(this, storageKey, value);
    });
  onTestFinished(() => failedWrite.mockRestore());

  await resetChat.user.type(resetChat.input(), "b");
  await openPicker(resetChat);
  await resetChat.user.click(modelButton());
  await resetChat.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not save model and effort for this chat",
  );
  await send(resetChat);
  await waitFor(() => expect(resetChat.messages.send).toHaveBeenCalledTimes(2));
  expect(resetChat.messages.send.mock.calls[1]?.[1]).toContain("b");
  expect(resetChat.messages.send.mock.calls[1]?.[2]).toEqual([first.pubkey]);
  expect(resetChat.messages.send.mock.calls[1]?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep" },
  });
});

it("publishes a queued Solo message with the model and effort captured at submit", async () => {
  localStorage.setItem("buzz-follow-up-behavior.v1", "queue");
  const agents = sessionAgents("channel", [
    { id: "fast", label: "Fast", efforts: [] },
    {
      id: "deep",
      label: "Deep",
      efforts: [
        { id: "low", label: "Low" },
        { id: "high", label: "High" },
      ],
    },
  ]);
  const h = mount(
    {
      soloConversation: true,
      ownSoloConversation: true,
      chatPresentation: true,
      requireMention: true,
    },
    undefined,
    "viewer",
    agents,
  );
  h.setLibrary([first]);
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  const activityListeners = new Set<() => void>();
  let activity = {
    status: "unavailable",
    records: [],
    turns: [],
    typing: [],
    local: [
      {
        agent: first.pubkey,
        channelId: "channel",
        messageId: "previous",
        state: "working",
        scope: "scope",
        threadRootId: "",
        startedAt: 1,
      },
    ],
  };
  const channel = {
    id: "channel",
    channelType: "solo" as const,
    creator: "viewer",
    archived: false,
    readOnly: false,
  };
  const channelList = { status: "ready" as const, channels: [channel] };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      viewer: "viewer",
      channels: {
        ...h.session.channels,
        list: () => channelList,
      },
      channelWrites: {
        refreshMembership: async () => ({
          id: "channel",
          members: [first.pubkey],
        }),
        addAgents: vi.fn(),
      },
      agentActivity: {
        activate: () => () => {},
        snapshot: () => activity,
        subscribe: (listener: () => void) => {
          activityListeners.add(listener);
          return () => activityListeners.delete(listener);
        },
      },
    } as unknown as RelaySession,
  });

  await h.user.type(h.input(), "Queued with the deep model");
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(
    await screen.findByRole("button", { name: /Model.*effort/ }),
  );
  await h.user.click(
    await screen.findByRole("button", { name: "Model for Honey in this chat" }),
  );
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  const effort = await screen.findByLabelText("Effort for Honey in this chat");
  effort.focus();
  await h.user.keyboard("{ArrowRight}");
  await h.user.keyboard("{Escape}");
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  await screen.findByRole("region", { name: "Queued follow-ups" });
  expect(h.messages.send).not.toHaveBeenCalled();

  await h.user.type(h.input(), "Next message");
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(
    await screen.findByRole("button", { name: /Model.*effort/ }),
  );
  await h.user.click(
    await screen.findByRole("button", { name: "Model for Honey in this chat" }),
  );
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Fast" }),
  );
  activity = {
    ...activity,
    local: activity.local.map((row) => ({ ...row, state: "done" })),
  };
  act(() => {
    for (const listener of activityListeners) listener();
  });

  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.[0]).toBe("channel");
  expect(h.messages.send.mock.calls[0]?.[1]).toContain(
    "Queued with the deep model",
  );
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
  expect(h.messages.send.mock.calls.at(-1)?.at(-1)).toEqual({
    [first.pubkey]: { model: "deep", effort: "high" },
  });
});

it("opens the effort picker at the effort the agent's next run uses", async () => {
  const snapshot = {
    status: "ready",
    agents: [
      {
        key: first.pubkey,
        pubkey: first.pubkey,
        name: "Honey",
        type: "test/agent",
      },
    ],
  };
  const models = {
    current: "fast",
    models: [
      {
        id: "fast",
        label: "Fast",
        efforts: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
        ],
        effort: "medium",
      },
    ],
  };
  const types = [{ key: "test/agent", models: () => models }];
  const agents = {
    find: (pubkey: string) =>
      snapshot.agents.find((agent) => agent.pubkey === pubkey),
    joinable: () => [],
    sessionState: () => "unavailable" as const,
    subscribe: () => () => {},
    snapshot: () => snapshot,
    types: () => types,
  } as unknown as Agents;
  const h = mount({}, undefined, undefined, agents);
  const open = async () => {
    await h.user.click(
      await screen.findByRole("button", {
        name: /Model.*effort/,
      }),
    );
    return screen.findByLabelText("Effort for Honey's next run");
  };
  const send = async () => {
    await h.user.keyboard("{Escape}");
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
  };
  await h.user.type(h.input(), "think hard");
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  const slider = await open();
  expect(slider).toHaveAttribute("aria-valuetext", "Medium");
  // A known level is drawn like a picked one, not muted.
  expect(slider.closest("[data-unknown]")).toBeNull();
  slider.focus();
  await h.user.keyboard("{ArrowRight}");
  expect(slider).toHaveAttribute("aria-valuetext", "High");
  // Back to the agent's own effort is no pick at all.
  await h.user.keyboard("{ArrowLeft}");
  expect(slider).toHaveAttribute("aria-valuetext", "Medium");
  await send();
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    expect.stringContaining("think hard"),
    [first.pubkey],
    [],
  );
});

it("sends channel messages and thread replies through real form and keyboard events", async () => {
  const h = mount();
  await h.user.type(h.input(), "channel draft");
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "channel draft",
    [],
    [],
  );
  expect(h.messages.reply).not.toHaveBeenCalled();
  h.retarget({ threadRootId: "root" });
  await h.user.type(h.input(), "thread draft");
  await h.user.keyboard("{Shift>}{Enter}{/Shift}");
  expect(h.input()).toHaveValue("thread draft\n");
  // This checks the composition guard, not native IME behavior.
  fireEvent.keyDown(h.input(), { key: "Enter", isComposing: true });
  expect(h.messages.reply).not.toHaveBeenCalled();
  await h.user.keyboard("{Enter}");
  expect(h.messages.reply).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "root",
    "thread draft\n",
    [],
    [],
  );
  expect(h.messages.send).toHaveBeenCalledTimes(1);
  expect(h.onSend.mock.calls).toEqual([["channel-id"], ["reply-id"]]);
  expect(h.input()).toHaveValue("");
});

it("previews a draft's links for renderers that opt in and sends a removed one asking for no preview", async () => {
  const web = {
    id: "web",
    key: "test/web",
    pluginId: "test",
    revision: "1",
    title: "Web",
    order: 100,
    drafts: true,
    matches: (url: string) => url.startsWith("https://"),
    component: ({ url, dismiss }) => (
      <button type="button" onClick={() => void dismiss?.()}>
        Remove {url}
      </button>
    ),
  } as Contribution<LinkPreviewRenderer>;
  const approvals = {
    id: "approvals",
    key: "test/approvals",
    pluginId: "test",
    revision: "1",
    title: "Approvals",
    matches: (url: string) => url.startsWith("https://approve.example/"),
    component: () => <button type="button">Approve</button>,
  } as Contribution<LinkPreviewRenderer>;
  const noTools: readonly Contribution<ComposerTool>[] = [];
  const noInline: readonly Contribution<InlineRenderer>[] = [];
  const previews = [web, approvals];
  const h = mount({
    extensions: {
      tools: { snapshot: () => noTools, subscribe: () => () => {} },
      inline: { snapshot: () => noInline, subscribe: () => () => {} },
      linkPreviews: { snapshot: () => previews, subscribe: () => () => {} },
    },
  });
  await h.user.type(
    h.input(),
    "see https://example.com/a and https://approve.example/1 now",
  );
  await h.user.click(
    await screen.findByRole("button", {
      name: "Remove https://example.com/a",
    }),
  );
  // The approvals card waits for the sent message, and the web card behind it
  // doesn't stand in for it.
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(h.input()).toHaveValue(
    "see <https://example.com/a> and https://approve.example/1 now",
  );
  expect(h.input()).toHaveFocus();
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "see <https://example.com/a> and https://approve.example/1 now",
    [],
    [],
  );
});

it("sends an emoticon that ends the message as its emoji", async () => {
  const h = mount();
  await h.user.type(h.input(), "first :D{Shift>}{Enter}{/Shift}nice <3");
  expect(h.input()).toHaveValue("first 😄\nnice <3");
  await h.user.keyboard("{Enter}");
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "first 😄\nnice ❤️",
    [],
    [],
  );
});

it("sends with Ctrl+Enter and adds lines with Enter once that is chosen", async () => {
  const h = mount();
  try {
    act(() => {
      setSendWithModEnterPreference(true);
    });
    await h.user.type(h.input(), "first{Enter}second");
    expect(h.input()).toHaveValue("first\nsecond");
    fireEvent.keyDown(h.input(), { key: "Enter", ctrlKey: true, repeat: true });
    expect(h.messages.send).not.toHaveBeenCalled();
    await h.user.keyboard("{Control>}{Enter}{/Control}");
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      "first\nsecond",
      [],
      [],
    );
    expect(h.input()).toHaveValue("");
    // In a list, Enter still continues it and Ctrl+Enter still sends.
    await h.user.type(h.input(), "- one{Enter}two");
    expect(h.input().querySelectorAll("ul > li")).toHaveLength(2);
    await h.user.keyboard("{Control>}{Enter}{/Control}");
    expect(h.messages.send).toHaveBeenLastCalledWith(
      "channel",
      "- one\n- two",
      [],
      [],
    );
    act(() => {
      setSendWithModEnterPreference(false);
    });
    await h.user.type(h.input(), "back{Enter}");
    expect(h.messages.send).toHaveBeenLastCalledWith("channel", "back", [], []);
  } finally {
    setSendWithModEnterPreference(false);
    localStorage.clear();
  }
});

it.each([
  ["- ", "ul", "- first\n- second"],
  ["3. ", "ol", "3. first\n4. second"],
])(
  "continues a typed %s list on Enter and sends with the button",
  async (marker, tag, markdown) => {
    const h = mount();
    await h.user.type(h.input(), `${marker}first`);
    expect(h.input().querySelector(`${tag} > li`)).toHaveTextContent("first");
    // Composition confirmation must neither split nor send the list.
    fireEvent.keyDown(h.input(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(h.input(), { key: "Enter", keyCode: 229 });
    expect(h.input().querySelectorAll(`${tag} > li`)).toHaveLength(1);
    await h.user.keyboard("{Enter}second");
    expect(h.input().querySelectorAll(`${tag} > li`)).toHaveLength(2);
    expect(h.messages.send).not.toHaveBeenCalled();
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      markdown,
      [],
      [],
    );
    expect(h.input()).toHaveValue("");
  },
);

it("sends with Ctrl+Enter by default, from prose and from inside a list", async () => {
  const h = mount();
  await h.user.type(h.input(), "prose");
  await h.user.keyboard("{Control>}{Enter}{/Control}");
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "prose",
    [],
    [],
  );
  await h.user.type(h.input(), "- one{Enter}two");
  expect(h.input().querySelectorAll("ul > li")).toHaveLength(2);
  // A held Ctrl+Enter neither sends nor splits the item.
  fireEvent.keyDown(h.input(), { key: "Enter", ctrlKey: true, repeat: true });
  expect(h.messages.send).toHaveBeenCalledTimes(1);
  expect(h.input().querySelectorAll("ul > li")).toHaveLength(2);
  await h.user.keyboard("{Control>}{Enter}{/Control}");
  expect(h.messages.send).toHaveBeenLastCalledWith(
    "channel",
    "- one\n- two",
    [],
    [],
  );
  expect(h.input()).toHaveValue("");
});

it("exits an empty list item on Enter, then sends from ordinary prose", async () => {
  const h = mount();
  await h.user.type(h.input(), "- first");
  await h.user.keyboard("{Shift>}{Enter}{/Shift}second{Enter}{Enter}");
  expect(h.input().querySelectorAll("ul > li")).toHaveLength(2);
  expect(h.input().querySelector(":scope > p")).not.toBeNull();
  fireEvent.keyDown(h.input(), { key: "Enter", repeat: true });
  expect(h.messages.send).not.toHaveBeenCalled();
  await h.user.keyboard("outside{Enter}");
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "- first\n- second\n\noutside",
    [],
    [],
  );
});

it("uses Enter to leave a nested empty item without sending", async () => {
  const h = mount();
  await h.user.type(h.input(), "- first{Enter}nested{Tab}{Enter}{Enter}");
  expect(h.input().querySelector("ul ul > li")).toHaveTextContent("nested");
  expect(h.input().querySelectorAll(":scope > ul > li")).toHaveLength(2);
  expect(h.messages.send).not.toHaveBeenCalled();
  await h.user.keyboard("{Enter}");
  expect(h.input().querySelector(":scope > p")).not.toBeNull();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("accepts a completion before handling list Enter", async () => {
  const h = mount();
  await h.user.type(h.input(), "- !search");
  expect(h.publish(h.completionRequests.length - 1)).not.toBe(false);
  await h.user.keyboard("{Enter}");
  expect(h.input().querySelectorAll("ul > li")).toHaveLength(1);
  expect(h.input()).toHaveValue("chosen ");
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("sends a pasted fenced block verbatim on Enter instead of opening a block from its closing fence", async () => {
  const h = mount();
  act(() => {
    h.input().focus();
    fireEvent.paste(h.input(), {
      clipboardData: {
        items: [],
        getData: (type: string) =>
          type === "text/plain" ? "```\ncode\n```" : "",
      },
    });
  });
  expect(h.input()).toHaveValue("```\ncode\n```");
  await h.user.keyboard("{Enter}");
  expect(h.input().querySelector("pre")).toBeNull();
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "```\ncode\n```",
    [],
    [],
  );
  expect(h.input()).toHaveValue("");
});

it("opens a link from a thread draft in the source thread", async () => {
  const onOpenLink = vi.fn(() => true);
  const h = mount({
    threadRootId: "task-anchor",
    sourceRootId: "source-thread",
    onOpenLink,
  });
  const url = "buzz://channel/alpha";
  await h.user.click(h.input());
  fireEvent.paste(h.input(), {
    clipboardData: {
      items: [],
      getData: (type: string) =>
        type === "text/plain" ? `[Alpha](${url})` : "",
    },
  });
  fireEvent.contextMenu(within(h.input()).getByText("Alpha"));
  await h.user.click(
    await screen.findByRole("menuitem", { name: "Open link" }),
  );
  await waitFor(() =>
    expect(onOpenLink).toHaveBeenCalledWith(url, { rootId: "source-thread" }),
  );
});

it("keeps a composed message unchanged through caret keys at its end and refuses a Right Arrow committed as text in either form", async () => {
  const h = mount();
  await h.user.type(h.input(), "```");
  expect(h.input().querySelector("pre")).not.toBeNull();
  await h.user.keyboard(
    "Hello!{Shift>}{Enter}{Enter}{/Shift}acascac{Shift>}{Enter}{/Shift}a**a** _a_{Shift>}{Enter}{/Shift}- acacs{Shift>}{Enter}{Enter}{/Shift}",
  );
  expect(h.input().querySelector("pre code")).toHaveTextContent("Hello!");
  expect(h.input().querySelector("strong")).toHaveTextContent("a");
  expect(h.input().querySelector("em")).toHaveTextContent("a");
  expect(h.input().querySelector("ul > li")).toHaveTextContent("acacs");
  expect(h.input()).toHaveValue("Hello!\nacascac\naa a\nacacs\n");
  const html = h.input().innerHTML;
  for (let i = 0; i < 11; i++) await h.user.keyboard("{ArrowRight}");
  for (const key of [
    "ArrowLeft",
    "ArrowUp",
    "ArrowDown",
    "Shift",
    "Meta",
    "Escape",
  ])
    await h.user.keyboard(`{${key}}`);
  // jsdom does not model Home and End on a contenteditable element.
  for (const key of ["Home", "End"]) {
    fireEvent.keyDown(h.input(), { key, code: key });
    fireEvent.keyUp(h.input(), { key, code: key });
  }
  expect(h.input()).toHaveValue("Hello!\nacascac\naa a\nacacs\n");
  expect(h.input().innerHTML).toBe(html);
  expect(h.messages.send).not.toHaveBeenCalled();
  // The desktop build committed Right Arrow's raw keyboard-layout translation
  // U+001D; AppKit's function-key character for the key is U+F703. Neither
  // has a glyph, so each assertion names its form rather than the character.
  for (const [label, character] of [
    ["Right Arrow's layout translation U+001D", "\u001D"],
    ["Right Arrow's function-key character U+F703", "\uF703"],
  ] as const) {
    let prevented = false;
    act(() => {
      h.input().focus();
      prevented = !h.input().dispatchEvent(
        new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          inputType: "insertText",
          data: character,
        }),
      );
    });
    expect(prevented, label).toBe(true);
    expect(h.input(), label).toHaveValue("Hello!\nacascac\naa a\nacacs\n");
    expect(h.input().innerHTML, label).toBe(html);
    expect(h.messages.send, label).not.toHaveBeenCalled();
  }
  // The keydown such a press arrives as: `key` is the control character while
  // `code` and the legacy key code still name Right Arrow. It is claimed before
  // the native path can type it, and neither sends nor edits the message.
  let prevented = false;
  act(() => {
    prevented = !fireEvent.keyDown(h.input(), {
      key: "\u001D",
      code: "ArrowRight",
      keyCode: 39,
    });
  });
  expect(prevented).toBe(true);
  expect(h.input()).toHaveValue("Hello!\nacascac\naa a\nacacs\n");
  expect(h.input().innerHTML).toBe(html);
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("prefixes thread replies with the selected media time and clears it after send", async () => {
  const clearMediaTime = vi.fn();
  const h = mount({
    threadRootId: "root",
    mediaTimeSeconds: 72.8,
    clearMediaTime,
  });
  expect(screen.getByText("Commenting at 1:12")).toBeVisible();
  await h.user.type(h.input(), "trim this ");
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.reply).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "root",
    "⏱ 1:12 — trim this",
    [],
    [],
  );
  expect(clearMediaTime).toHaveBeenCalledOnce();
  expect(h.input()).toHaveValue("");
});

it("binds a timed thread reply to its selected media attachment", async () => {
  const mediaTargetUrl = "https://fixture.test/second.mp4";
  const h = mount({
    threadRootId: "root",
    replyParentId: "parent",
    mediaTimeSeconds: 21,
    mediaTargetUrl,
  });
  await h.user.type(h.input(), "love this cut");
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.reply).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "root",
    "⏱ 0:21 — love this cut",
    [],
    [],
    "parent",
    [],
    {},
    mediaTargetUrl,
  );
});

it("lets the visible media time indicator dismiss without sending", async () => {
  const clearMediaTime = vi.fn();
  const h = mount({
    threadRootId: "root",
    mediaTimeSeconds: 12,
    clearMediaTime,
  });
  await h.user.click(screen.getByRole("button", { name: "Remove video time" }));
  expect(clearMediaTime).toHaveBeenCalledOnce();
  expect(h.messages.reply).not.toHaveBeenCalled();
});

it("hides the media time indicator while keeping the send prefix", async () => {
  const clearMediaTime = vi.fn();
  const h = mount({
    threadRootId: "root",
    mediaTimeSeconds: 12,
    clearMediaTime,
    hideMediaTimeIndicator: true,
  });
  expect(screen.queryByText("Commenting at 0:12")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Remove video time" }),
  ).not.toBeInTheDocument();
  await h.user.type(h.input(), "hidden frame");
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.reply).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "root",
    "⏱ 0:12 — hidden frame",
    [],
    [],
  );
  expect(clearMediaTime).toHaveBeenCalledOnce();
});

it("isolates channel, thread and identity drafts through retargeting and remounting", () => {
  const h = mount();
  h.fill("channel draft");
  h.retarget({ threadRootId: "one" });
  expect(h.input()).toHaveValue("");
  h.fill("first thread");
  h.retarget({ threadRootId: "two" });
  h.fill("second thread");
  h.retarget({ threadRootId: "one", scope: "other identity" });
  expect(h.input()).toHaveValue("");
  h.fill("other identity");
  h.retarget({ threadRootId: "one", scope: "scope" });
  expect(h.input()).toHaveValue("first thread");
  h.retarget({ threadRootId: "two" });
  expect(h.input()).toHaveValue("second thread");
  h.unmount();
  const restored = mount();
  expect(restored.input()).toHaveValue("channel draft");
  restored.retarget({ threadRootId: "one", scope: "other identity" });
  expect(restored.input()).toHaveValue("other identity");
});

it("retains rejected intent and clears the draft only after the outbox accepts it", async () => {
  const h = mount({ threadRootId: "root" });
  h.fill("retry me");
  h.messages.reply.mockImplementationOnce(() => {
    throw new Error("outbox full");
  });
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.input()).toHaveValue("retry me");
  expect(h.onSend).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("outbox full");
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.reply).toHaveBeenCalledTimes(2);
  expect(h.input()).toHaveValue("");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("leads the placeholder's channel name with its sidebar icon", () => {
  const h = mount();
  const lead = () =>
    h.input().parentElement?.querySelector(':scope > [aria-hidden="true"]');
  expect(screen.getByRole("textbox", { name: "Message #General" })).toBe(
    h.input(),
  );
  expect(lead()).toHaveTextContent(/^$/);
  expect(lead()).toHaveAttribute("data-lead", "Message");
  expect(lead()).toHaveAttribute("data-name", "General");
  expect(lead()?.querySelector("svg.tabler-icon-hash")).not.toBeNull();
  const channel: ChannelSummary = {
    id: "channel",
    name: "General",
    channelType: "stream",
    private: true,
  };
  const session = {
    ...h.session,
    channels: {
      ...h.session.channels,
      get: () => channel,
      list: () => ({ status: "ready" as const, channels: [channel] }),
    },
  };
  h.retarget({ session });
  expect(screen.getByRole("textbox", { name: "Message General" })).toBe(
    h.input(),
  );
  expect(lead()).toHaveAttribute("data-name", "General");
  expect(lead()?.querySelector("svg.tabler-icon-lock")).not.toBeNull();
  expect(lead()?.querySelector("svg.tabler-icon-hash")).toBeNull();
  h.retarget({ session, threadRootId: "root" });
  expect(screen.getByRole("textbox", { name: "Reply to thread" })).toBe(
    h.input(),
  );
  expect(lead()).toBeNull();
});

it("labels simultaneous composers independently and prevents disabled or unsupported writes", async () => {
  const channel = mount();
  const thread = mount({ threadRootId: "root" });
  expect(screen.getByLabelText("Message #General")).toBe(channel.input());
  expect(screen.getByRole("textbox", { name: "Reply to thread" })).toBe(
    thread.input(),
  );
  expect(thread.input().id).not.toBe(channel.input().id);
  thread.fill("retain me");
  thread.retarget({ disabled: true });
  expect(thread.input()).toHaveAttribute("aria-disabled", "true");
  expect(thread.input()).toHaveAttribute("contenteditable", "false");
  await thread.user.click(
    within(thread.container).getByRole("button", { name: "Send message" }),
  );
  expect(thread.messages.reply).not.toHaveBeenCalled();
  expect(thread.input()).toHaveValue("retain me");
  thread.retarget({
    session: {
      ...thread.session,
      outbox: { supports: () => false },
    } as unknown as RelaySession,
  });
  expect(
    within(thread.container).queryByRole("textbox"),
  ).not.toBeInTheDocument();
  expect(
    within(thread.container).getByText(
      "This relay connection supports reading only.",
    ),
  ).toBeVisible();
});

// A read-only connection has no composer, but its history hides its own
// failure while recovery retries, so the line shows above the footer.
it("shows the recovery line above a read-only connection's footer", () => {
  let showNotice = () => {};
  const recovery = createRecovery(
    [{ status: () => "failed", subscribe: () => () => {}, retry() {} }],
    {
      setTimeout(callback, ms) {
        if (ms === RECOVERY_NOTICE_DELAY_MS) showNotice = callback;
      },
      clearTimeout() {},
    },
  );
  const h = mount();
  h.retarget({
    session: {
      ...h.session,
      outbox: { supports: () => false },
      recovery,
    } as unknown as RelaySession,
  });
  const footer = screen.getByText(
    "This relay connection supports reading only.",
  );
  const line = () =>
    screen.queryByText(
      "Buzz is having trouble connecting. Retrying automatically.",
    );
  expect(line()).not.toBeInTheDocument();
  act(() => showNotice());
  expect(line()).toBeVisible();
  expect(
    footer.compareDocumentPosition(line() as Node) &
      Node.DOCUMENT_POSITION_PRECEDING,
  ).toBeTruthy();
  recovery.dispose();
});

it("subscribes to emoji changes and releases the subscription when unmounted", () => {
  const h = mount();
  h.fill(":party:");
  expect(h.input().querySelectorAll("img[alt=':party:']")).toHaveLength(0);
  expect(h.emojiListeners.size).toBe(1);
  expect(h.session.emoji.ensure).toHaveBeenCalled();
  h.setEmoji([{ shortcode: "party", url: "https://emoji.test/party.png" }]);
  expect(h.input().querySelectorAll("img[alt=':party:']")).toHaveLength(1);
  h.setEmoji([]);
  expect(h.input().querySelectorAll("img[alt=':party:']")).toHaveLength(0);
  h.unmount();
  expect(h.emojiListeners.size).toBe(0);
});

it.each([undefined, "root"])(
  "persists exact namesake recipients for %s without resolving typed prose",
  async (root) => {
    const options = root ? { threadRootId: root } : {};
    let h = mount(options);
    h.fill("@Honey prose only");
    h.submit();
    expect(
      (root ? h.messages.reply : h.messages.send).mock.calls[0]?.[root ? 3 : 2],
    ).toEqual([]);
    h.fill("Please help ");
    await h.user.click(screen.getByRole("button", { name: "First Honey" }));
    await h.user.click(screen.getByRole("button", { name: "Second Honey" }));
    h.unmount();
    h = mount(options);
    expect(h.input()).toHaveValue("Please help @Honey @Honey ");
    expect(
      within(h.input()).getAllByRole("img", {
        name: /^Person Honey, public key ending/,
      }),
    ).toHaveLength(2);
    expect(
      within(
        screen.getByRole("region", { name: "Explicit mentions" }),
      ).getAllByRole("button"),
    ).toHaveLength(2);
    h.submit();
    expect(
      (root ? h.messages.reply : h.messages.send).mock.calls[0]?.[root ? 3 : 2],
    ).toEqual([first.pubkey, second.pubkey]);
    expect(h.input()).toHaveValue("");
    h.unmount();
    h = mount(options);
    h.fill("@Honey typed after send");
    h.submit();
    expect(
      (root ? h.messages.reply : h.messages.send).mock.calls[0]?.[root ? 3 : 2],
    ).toEqual([]);
  },
);

it("draws a mention chip's picture once its recipient's profile loads", () => {
  const h = mount();
  act(() => {
    h.commands().insertMention(first);
  });
  const picture = "https://example.org/honey.png";
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", picture }]]));
  const chips = screen.getByRole("region", { name: "Explicit mentions" });
  expect(chips.querySelector("img")).toHaveAttribute("src", picture);
});

it("removes a mention from its own chip without leaving the draft", async () => {
  const h = mount();
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertText("hello");
  });
  h.input().focus();
  // The chip keeps its name; its remove button is reachable beside it.
  expect(
    within(h.input()).getByRole("img", { name: "Person Honey" }),
  ).toBeVisible();
  await h.user.click(
    within(h.input()).getByRole("button", { name: "Remove mention Honey" }),
  );
  expect(h.input()).toHaveValue("hello");
  expect(h.input()).toHaveFocus();
});

it("restores live profile avatars with one removal control per exact recipient", async () => {
  const h = mount();
  const media = vi
    .spyOn(h.session, "media")
    .mockImplementation((url) =>
      url.replace("https://art.test", "https://media.test"),
    );
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertMention(second);
    h.commands().insertMention(second);
  });
  let region = screen.getByRole("region", {
    name: "Explicit mentions",
  });
  const controls = within(region).getAllByRole("button");
  expect(controls).toHaveLength(2);
  expect(controls[1]).toHaveTextContent("H");
  // Profiles can arrive after draft restoration; artwork must update without an edit.
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", picture: "https://art.test/person.png" }],
      [
        second.pubkey,
        { name: "Honey", picture: "https://art.test/agent.png", isAgent: true },
      ],
    ]),
  );
  expect(controls[0]?.querySelector(".buzz-avatar")).toHaveAttribute(
    "data-avatar-shape",
    "circle",
  );
  expect(controls[1]?.querySelector(".buzz-avatar")).toHaveAttribute(
    "data-avatar-shape",
    "squircle",
  );
  expect(controls[1]?.querySelector("img")).toHaveAttribute(
    "src",
    "https://media.test/agent.png",
  );
  expect(media).toHaveBeenCalledWith("https://art.test/agent.png", "small");
  // Loaded-library hints update both artwork layers without another keystroke;
  // clearing them removes only that fallback, not self-declared agent metadata.
  for (const control of controls)
    expect(control.querySelectorAll("[data-avatar-shape]")).toHaveLength(2);
  for (const identities of [[first], []]) {
    h.setLibrary(identities);
    for (const [index, control] of controls.entries())
      for (const artwork of control.querySelectorAll("[data-avatar-shape]"))
        expect(artwork).toHaveAttribute(
          "data-avatar-shape",
          index === 1 || identities.length ? "squircle" : "circle",
        );
  }
  expect(h.session.agentLibrary.refresh).not.toHaveBeenCalled();
  h.retarget({ disabled: true });
  for (const control of controls) expect(control).toBeDisabled();
  h.retarget({ disabled: false, extensions: undefined });
  // The optional picker does not own saved intent or its removal controls.
  region = screen.getByRole("region", { name: "Explicit mentions" });
  await h.user.click(
    within(region).getByRole("button", {
      name: `Remove mention Honey ${second.pubkey}`,
    }),
  );
  expect(within(region).getAllByRole("button")).toHaveLength(1);
  expect(h.input()).toHaveValue("@Honey ");
  expect(h.input().querySelectorAll(".inline-chip")).toHaveLength(1);
  h.submit();
  expect(h.messages.send).toHaveBeenCalledWith(
    "channel",
    "@Honey ",
    [first.pubkey],
    [],
  );
  expect(
    screen.queryByRole("region", { name: "Explicit mentions" }),
  ).not.toBeInTheDocument();
});

// Explicit notification intent must remain visible even where Markdown previews are suppressed.
it.each([
  ["inline code", "`", " `"],
  ["fenced code", "```\n", "\n```"],
  ["indented code", "    ", ""],
  ["image", "![", "](https://example.test/image.png)"],
  [
    "image reference",
    "![",
    "][image]\n\n[image]: https://example.test/image.png",
  ],
  ["definition", '[image]: https://example.test/image.png "', '"'],
  ["HTML", "<!-- ", " -->"],
  ["link label", "[", "](https://example.test)"],
  ["deep Markdown", "> ".repeat(101), ""],
])(
  "discloses selected namesakes in %s before and after restoring a draft",
  (_kind, prefix, suffix) => {
    let h = mount();
    h.fill(`${prefix}@Honey ${suffix}`);
    expect(h.input().querySelector(".inline-chip")).toBeNull();
    h.submit();
    expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([]);
    h.fill(`${prefix}${suffix}`);
    h.input().setSelectionRange(prefix.length, prefix.length);
    act(() => {
      h.commands().insertMention(first);
      h.commands().insertMention(second);
    });
    const text = `${prefix}@Honey @Honey ${suffix}`;
    const labels = [
      "Person Honey, public key ending r c a j",
      "Person Honey, public key ending 0 4 h u",
    ];
    const check = () => {
      expect(h.input()).toHaveValue(text);
      for (const name of labels)
        expect(within(h.input()).getByRole("img", { name })).toBeVisible();
    };
    check();
    h.unmount();
    h = mount();
    check();
    h.submit();
    expect(h.messages.send).toHaveBeenCalledWith(
      "channel",
      text,
      [first.pubkey, second.pubkey],
      [],
    );
  },
);

it.each([undefined])(
  "keeps an untouched mention when smart punctuation replaces text behind the caret in %s",
  async (root) => {
    const h = mount(root ? { threadRootId: root } : {});
    act(() => {
      h.commands().insertMention(first);
      h.commands().insertText("can you see this is's");
    });
    const input = h.input();
    const paragraph = input.querySelector("p");
    if (!paragraph) throw new Error("Missing editor paragraph");
    const text = [...paragraph.childNodes].find(
      (node) => node instanceof Text && node.data.includes("is's"),
    );
    if (!(text instanceof Text)) throw new Error("Missing editable text");
    const quote = text.data.indexOf("'");
    expect(quote).toBeGreaterThan(0);
    const target = document.createRange();
    target.setStart(text, quote);
    target.setEnd(text, quote + 1);
    // WebKit's replacement range is behind the caret, not the selection.
    act(() => input.setSelectionRange(input.value.length, input.value.length));
    const before = new InputEvent("beforeinput", {
      bubbles: true,
      inputType: "insertReplacementText",
      data: "’",
    });
    Object.defineProperty(before, "getTargetRanges", {
      value: () => [target],
    });
    fireEvent(input, before);
    text.replaceData(quote, 1, "’");
    fireEvent.input(input, {
      inputType: "insertReplacementText",
      data: "’",
    });
    await waitFor(() =>
      expect(input).toHaveValue("@Honey can you see this is’s"),
    );
    expect(
      within(input).getByRole("img", { name: "Person Honey" }),
    ).toBeVisible();
    h.submit();
    expect(
      (root ? h.messages.reply : h.messages.send).mock.calls[0]?.[root ? 3 : 2],
    ).toEqual([first.pubkey]);
  },
);

it("qualifies both namesakes retroactively without changing source and removes qualifiers with ambiguity", () => {
  const h = mount();
  act(() => {
    h.commands().insertMention(first);
  });
  expect(
    within(h.input()).getByRole("img", { name: "Person Honey" }),
  ).toBeVisible();
  act(() => {
    h.commands().insertMention(first);
  });
  expect(h.input().textContent).not.toContain("npub");
  act(() => {
    h.commands().insertMention(second);
  });
  expect(h.input()).toHaveValue("@Honey @Honey @Honey ");
  expect(
    within(h.input()).getAllByRole("img", {
      name: "Person Honey, public key ending r c a j",
    }),
  ).toHaveLength(2);
  expect(
    within(h.input()).getByRole("img", {
      name: "Person Honey, public key ending 0 4 h u",
    }),
  ).toHaveTextContent("Honey · 04hu");
  h.input().setSelectionRange(14, 20);
  act(() => {
    h.commands().insertText("");
  });
  expect(h.input()).toHaveValue("@Honey @Honey  ");
  expect(h.input().textContent).not.toContain("npub");
  h.submit();
  expect(h.messages.send).toHaveBeenCalledWith(
    "channel",
    "@Honey @Honey  ",
    [first.pubkey, first.pubkey],
    [],
  );
});

it("replacing an inline mention with ordinary prose removes notification intent", async () => {
  const h = mount();
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  expect(
    screen.getByRole("region", { name: "Explicit mentions" }),
  ).toBeVisible();
  h.fill("no recipient now");
  h.submit();
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  expect(
    within(h.input()).getByRole("img", { name: "Person Honey" }),
  ).toBeVisible();
  h.input().setSelectionRange(0, 6);
  act(() => {
    h.commands().insertText("Honey");
  });
  expect(within(h.input()).queryByRole("img")).not.toBeInTheDocument();
  h.submit();
  expect(h.messages.send.mock.calls[1]?.[2]).toEqual([]);
});

it("ambiguous namesake replacement cannot notify the wrong remaining identity", async () => {
  const h = mount();
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(screen.getByRole("button", { name: "Second Honey" }));
  h.fill("@Honey help");
  h.submit();
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
});

it("shows tools who the draft mentions, keeping the list while only prose changes", async () => {
  const h = mount();
  expect(h.commands().recipients).toEqual([]);
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  const mentioned = h.commands().recipients;
  expect(mentioned).toEqual([first]);
  act(() => {
    h.commands().insertText("hi ");
  });
  expect(h.commands().recipients).toBe(mentioned);
  await h.user.click(screen.getByRole("button", { name: "Second Honey" }));
  expect(h.commands().recipients).toEqual([first, second]);
  h.fill("no recipient now");
  expect(h.commands().recipients).toEqual([]);
});

it("serializes tool commands in one React batch and rejects malformed recipients", () => {
  const h = mount();
  h.fill("Hi ");
  act(() => {
    const { insertText, insertMention } = h.commands();
    expect(insertText("there ")).toBe(true);
    expect(insertMention(first)).toBe(true);
    expect(insertText("and ")).toBe(true);
    expect(insertMention(second)).toBe(true);
    expect(insertMention({ pubkey: "wrong", name: "Honey" })).toBe(false);
    expect(insertMention({ ...first, name: "  " })).toBe(false);
    expect(insertMention(null as unknown as typeof first)).toBe(false);
  });
  h.submit();
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    `Hi there @Honey (${first.pubkey}) and @Honey (${second.pubkey}) `,
    [first.pubkey, second.pubkey],
    [],
  );
});

it("counts namesake qualifiers against the message limit", () => {
  const h = mount();
  // Room for a second bare chip, not for both qualifiers it adds.
  const prose = "x".repeat(16000 - 30);
  h.fill(prose);
  act(() => {
    const { insertMention } = h.commands();
    expect(insertMention(first)).toBe(true);
    expect(insertMention(second)).toBe(false);
  });
  h.submit();
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    `${prose}@Honey `,
    [first.pubkey],
    [],
  );
});

it("revokes captured tool commands after retargeting, disabling and unmounting", () => {
  const h = mount();
  h.fill("channel draft");
  const channel = h.commands();
  h.retarget({ threadRootId: "root" });
  act(() => {
    expect(channel.insertText("stale")).toBe(false);
    expect(channel.insertMention(first)).toBe(false);
    expect(channel.insertResource(resource)).not.toBe(true);
  });
  expect(h.input()).toHaveValue("");
  const thread = h.commands();
  h.retarget({ disabled: true });
  act(() => {
    expect(thread.insertText("disabled")).toBe(false);
    expect(thread.insertResource(resource)).not.toBe(true);
  });
  h.retarget({ disabled: false });
  act(() => {
    expect(h.commands().insertText("current")).toBe(true);
  });
  expect(h.input()).toHaveValue("current");
  const current = h.commands();
  h.unmount();
  act(() => {
    expect(current.insertText("unmounted")).toBe(false);
  });
});

it("keeps custom emoji text readable and sends repeated shortcodes unchanged", () => {
  const h = mount();
  h.setEmoji([{ shortcode: "party", url: "https://emoji.test/party.png" }]);
  act(() => {
    expect(h.commands().insertText(":party:")).toBe(true);
  });
  expect(h.input()).toHaveValue(":party: ");
  expect(h.input()).toHaveAttribute("data-single-emoji", "true");
  act(() => {
    expect(h.commands().insertText(":party:")).toBe(true);
  });
  expect(h.input()).toHaveValue(":party: :party: ");
  expect(h.input().querySelectorAll("img[alt=':party:']")).toHaveLength(2);
  h.submit();
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    ":party: :party: ",
    [],
    [],
  );
});

it.each([
  ["  :party: \n\t :party:  ", true],
  [":party:".repeat(24), true],
  [`${Array(24).fill(":party:").join(" ")} 😀`, false],
])(
  "classifies images-only emoji drafts without changing their text: %s",
  (draft, imagesOnly) => {
    const h = mount();
    h.setEmoji([{ shortcode: "party", url: "https://emoji.test/party.png" }]);
    h.fill(draft);
    expect(h.input()).toHaveValue(draft);
    expect(h.input()).toHaveAttribute("data-single-emoji", "true");
    if (imagesOnly)
      expect(h.input()).toHaveAttribute("data-emoji-images-only", "true");
    else expect(h.input()).not.toHaveAttribute("data-emoji-images-only");
  },
);

it("renders a leading custom emoji inline without changing trailing text", () => {
  const h = mount();
  h.setEmoji([{ shortcode: "bufo", url: "https://emoji.test/bufo.png" }]);
  h.fill(":bufo:lakjsdlkjflakjsdf");
  expect(h.input()).not.toHaveAttribute("data-single-emoji");
  expect(h.input()).toHaveValue(":bufo:lakjsdlkjflakjsdf");
  // The editor adds its own empty-alt spacer image before a leading emoji.
  expect(within(h.container).getAllByRole("img")).toHaveLength(1);
  h.submit();
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    ":bufo:lakjsdlkjflakjsdf",
    [],
    [],
  );
});

it("keeps time fragments literal beside numeric and overlapping emoji", () => {
  const h = mount();
  h.setEmoji(
    ["25", "30", "party"].map((shortcode) => ({
      shortcode,
      url: `https://example.org/emoji/${shortcode}.png`,
    })),
  );
  const text = "12:25:30: :25: 10:30:party:";
  h.fill(text);
  expect(h.input()).toHaveValue(text);
  expect(
    within(h.input())
      .getAllByRole("img")
      .map((image) => image.getAttribute("alt")),
  ).toEqual([":25:", ":party:"]);
  h.submit();
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    text,
    [],
    [],
  );
});

/** The real Emoji provider; the fixture provider above never publishes an exact match. */
function mountEmojiTypeahead() {
  // jsdom has no canvas; previews fall back to the uncentred glyph.
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(() => null);
  onTestFinished(() => context.mockRestore());
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const completions: readonly Contribution<ComposerCompletion>[] = [
    {
      id: "typeahead",
      key: "buzz.emoji/typeahead",
      pluginId: "buzz.emoji",
      endKeys: [":"],
      style: "emoji",
      revision: "1",
      title: "Emoji",
      match: ({ text, start }) => emojiQuery(text, start),
      component: EmojiCompletion,
    },
  ];
  return mount({
    extensions: {
      tools: none,
      inline: none,
      completions: { snapshot: () => completions, subscribe: () => () => {} },
    },
  });
}
// ":" is Shift+; on US layouts, so the typed colon arrives with shiftKey set.
const colon = (input: ComposerInputElement) =>
  fireEvent.keyDown(input, { key: ":", shiftKey: true });

it.each([
  ["hello :-1", "hello 👎 "],
  [":+1", "👍 "],
  ["say :SMILE", "say 😄 "],
  // The second shortcode may follow a converted emoji with no space between them.
  ["😄:wave", "😄👋 "],
])(
  "replaces an exact shortcode with its emoji and a space on the closing colon: %s",
  async (typed, expected) => {
    const h = mountEmojiTypeahead();
    h.fill(typed);
    const label = `:${typed.slice(typed.lastIndexOf(":") + 1).toLowerCase()}:`;
    await screen.findByRole("option", { name: label });
    expect(colon(h.input())).toBe(false);
    expect(h.input()).toHaveValue(expected);
    expect([h.input().selectionStart, h.input().selectionEnd]).toEqual([
      expected.length,
      expected.length,
    ]);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  },
);

it("keeps the typed colon after a partial shortcode and never accepts emoji on Space", async () => {
  const h = mountEmojiTypeahead();
  h.fill("hello :smil");
  await screen.findByRole("option", { name: ":smile:" });
  expect(colon(h.input())).toBe(true);
  expect(h.input()).toHaveValue("hello :smil");
  h.fill("hello :-1");
  await screen.findByRole("option", { name: ":-1:" });
  expect(fireEvent.keyDown(h.input(), { key: " " })).toBe(true);
  expect(h.input()).toHaveValue("hello :-1");
});

// Option may close a mention, never a shortcode.
it.each([{ altKey: true }, { altKey: true, shiftKey: true }])(
  "leaves an Option colon to the editor after an exact shortcode: %j",
  async (keys) => {
    const h = mountEmojiTypeahead();
    h.fill("hello :-1");
    await screen.findByRole("option", { name: ":-1:" });
    expect(fireEvent.keyDown(h.input(), { key: ":", ...keys })).toBe(true);
    expect(h.input()).toHaveValue("hello :-1");
    expect(colon(h.input())).toBe(false);
    expect(h.input()).toHaveValue("hello 👎 ");
  },
);

it.each(["at 10:30"])(
  "leaves the colon in times and URLs alone: %s",
  (typed) => {
    const h = mountEmojiTypeahead();
    h.fill(typed);
    // No syntax match means no provider mounts, so no asynchronous search is pending.
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(colon(h.input())).toBe(true);
    expect(h.input()).toHaveValue(typed);
  },
);

it("keeps a shortcode literal inside inline code", async () => {
  const h = mountEmojiTypeahead();
  h.fill("run :-1");
  act(() => {
    h.input().setSelectionRange(0, 7);
    h.input().toggleFormat("code");
    h.input().setSelectionRange(7, 7);
  });
  fireEvent(document, new Event("selectionchange"));
  await screen.findByRole("option", { name: ":-1:" });
  expect(colon(h.input())).toBe(true);
  expect(h.input()).toHaveValue("run :-1");
});

it("waits for the community catalog before authorizing a Unicode replacement", async () => {
  const h = mountEmojiTypeahead();
  h.setEmoji([], "loading");
  h.fill(":smile");
  await screen.findByRole("option", { name: ":smile:" });
  expect(colon(h.input())).toBe(true);
  expect(h.input()).toHaveValue(":smile");
  // Release the pending catalog with a namesake after Unicode has settled.
  h.setEmoji([{ shortcode: "smile", url: "https://emoji.test/smile.png" }]);
  await screen.findByRole("option", { name: ":smile: Unicode emoji" });
  expect(colon(h.input())).toBe(true);
  // A later complete, unambiguous catalog permits the same query without typing.
  h.setEmoji([]);
  await screen.findByRole("option", { name: ":smile:" });
  expect(colon(h.input())).toBe(false);
  expect(h.input()).toHaveValue("😄 ");
});

it("keeps Unicode suggestions and retry without replacement after a community failure", async () => {
  const h = mountEmojiTypeahead();
  h.setEmoji([], "error");
  h.fill(":smile");
  await screen.findByText(
    "Community emoji unavailable; Unicode results shown.",
  );
  expect(screen.getByRole("option", { name: ":smile:" })).toBeInTheDocument();
  expect(colon(h.input())).toBe(true);
  await h.user.click(screen.getByRole("option", { name: "Retry suggestions" }));
  expect(h.session.emoji.refresh).toHaveBeenCalledOnce();
  h.setEmoji([]);
  await screen.findByRole("option", { name: ":smile:" });
  expect(colon(h.input())).toBe(false);
});

it("keeps custom suggestions and retry without replacement after a Unicode failure", async () => {
  const search = vi
    .spyOn(emojiSearch, "searchEmoji")
    .mockRejectedValue(new Error("chunk unavailable"));
  onTestFinished(() => search.mockRestore());
  const h = mountEmojiTypeahead();
  h.setEmoji([{ shortcode: "party", url: "https://emoji.test/party.png" }]);
  h.fill(":party");
  await screen.findByText("Unicode emoji unavailable. Custom matches shown.");
  expect(screen.getByRole("option", { name: ":party:" })).toBeInTheDocument();
  expect(colon(h.input())).toBe(true);
  search.mockRestore();
  await h.user.click(screen.getByRole("option", { name: "Retry suggestions" }));
  await waitFor(() =>
    expect(
      screen.queryByText("Unicode emoji unavailable. Custom matches shown."),
    ).toBeNull(),
  );
  expect(colon(h.input())).toBe(false);
  expect(h.input()).toHaveValue(":party: ");
});

it.each([
  ["```\n:-1\n```", 7],
  ["~~~\n:-1", 7],
  ["`run :-1`", 8],
  ["    :-1", 7],
])(
  "keeps a shortcode literal inside raw Markdown code: %s",
  async (text, caret) => {
    const h = mountEmojiTypeahead();
    h.fill(text);
    act(() => h.input().setSelectionRange(caret, caret));
    fireEvent(document, new Event("selectionchange"));
    await screen.findByRole("option", { name: ":-1:" });
    expect(colon(h.input())).toBe(true);
    expect(h.input()).toHaveValue(text);
  },
);

it("accepts an emoji with Tab in a list item without nesting it, then Tab nests", async () => {
  const h = mountEmojiTypeahead();
  await h.user.type(h.input(), "- one{Enter}:smil");
  await screen.findByRole("option", { name: ":smile:" });
  await h.user.keyboard("{Tab}");
  expect(h.input()).toHaveValue("one\n😄 ");
  expect(h.input().querySelector("ul ul")).toBeNull();
  expect(h.input()).toHaveFocus();
  await h.user.keyboard("{Tab}");
  expect(h.input().querySelector("ul ul > li")).toHaveTextContent("😄");
  await h.user.keyboard("{Shift>}{Tab}{/Shift}");
  expect(h.input().querySelector("ul ul")).toBeNull();
  expect(h.input().querySelectorAll("ul > li")).toHaveLength(2);
  expect(h.input()).toHaveFocus();
});

it("keeps a failed custom emoji preview to a glyph beside its shortcode label", async () => {
  const h = mountEmojiTypeahead();
  // Failed sources are remembered per URL; keep this one out of other tests.
  h.setEmoji([{ shortcode: "party", url: "https://emoji.test/broken.png" }]);
  h.fill(":party");
  const option = await screen.findByRole("option", { name: ":party:" });
  const image = option.querySelector("img");
  if (!image) throw new Error("Emoji preview missing");
  fireEvent.error(image);
  expect(option.querySelector("img")).toBeNull();
  expect(option.querySelector("svg")).toBeInTheDocument();
  expect(option).toHaveTextContent(/^:party:$/);
});

it("types on after a custom shortcode as a separate word", async () => {
  const h = mountEmojiTypeahead();
  h.setEmoji([{ shortcode: "party", url: "https://emoji.test/party.png" }]);
  h.fill("go :party");
  await screen.findByRole("option", { name: ":party:" });
  expect(colon(h.input())).toBe(false);
  expect(h.input()).toHaveValue("go :party: ");
  await h.user.keyboard("hi");
  expect(h.input()).toHaveValue("go :party: hi");
});

it.each([
  [
    "Tab",
    (h: ReturnType<typeof mountEmojiTypeahead>) =>
      fireEvent.keyDown(h.input(), { key: "Tab" }),
  ],
  [
    "Enter",
    (h: ReturnType<typeof mountEmojiTypeahead>) =>
      fireEvent.keyDown(h.input(), { key: "Enter" }),
  ],
  [
    "click",
    (h: ReturnType<typeof mountEmojiTypeahead>) =>
      h.user.click(screen.getByRole("option", { name: ":smile:" })),
  ],
])("adds a space after an emoji chosen by %s", async (_, choose) => {
  const h = mountEmojiTypeahead();
  h.fill("say :smil");
  await screen.findByRole("option", { name: ":smile:" });
  await act(async () => {
    await choose(h);
  });
  expect(h.input()).toHaveValue("say 😄 ");
  await h.user.keyboard("hi");
  expect(h.input()).toHaveValue("say 😄 hi");
});

it.each([
  // Text after the caret keeps its place; the caret follows the new space.
  ["a :-1b", 5, "a 👎 b", 5],
  // An existing space or tab is reused; the caret moves past it.
  ["a :-1 b", 5, "a 👎 b", 5],
  ["a :-1\tb", 5, "a 👎\tb", 5],
  // A line break is not a word separator on the same line.
  ["a :-1\nb", 5, "a 👎 \nb", 5],
])(
  "spaces an emoji completed within text: %j",
  async (text, caret, expected, after) => {
    const h = mountEmojiTypeahead();
    h.fill(text);
    act(() => h.input().setSelectionRange(caret, caret));
    fireEvent(document, new Event("selectionchange"));
    await screen.findByRole("option", { name: ":-1:" });
    expect(colon(h.input())).toBe(false);
    expect(h.input()).toHaveValue(expected);
    expect([h.input().selectionStart, h.input().selectionEnd]).toEqual([
      after,
      after,
    ]);
    await h.user.keyboard("hi");
    expect(h.input()).toHaveValue(
      `${expected.slice(0, after)}hi${expected.slice(after)}`,
    );
  },
);

it("keeps the caret after a typed colon whose conversion exceeds the limit", async () => {
  const h = mountEmojiTypeahead();
  // The flag is two units longer than its shortcode: the colon fits, the
  // conversion does not.
  const typed = `${"x".repeat(15999 - 14)} :flag-wales `;
  h.fill(typed);
  const caret = typed.length - 1;
  act(() => h.input().setSelectionRange(caret, caret));
  fireEvent(document, new Event("selectionchange"));
  await screen.findByRole("option", { name: ":flag-wales:" });
  expect(colon(h.input())).toBe(false);
  expect(h.input()).toHaveValue(`${typed.slice(0, caret)}: `);
  expect([h.input().selectionStart, h.input().selectionEnd]).toEqual([
    caret + 1,
    caret + 1,
  ]);
});

it("undoes an emoji completed before an existing space in one step", async () => {
  const h = mountEmojiTypeahead();
  h.fill("a :-1 b");
  act(() => h.input().setSelectionRange(5, 5));
  fireEvent(document, new Event("selectionchange"));
  await screen.findByRole("option", { name: ":-1:" });
  expect(colon(h.input())).toBe(false);
  expect(h.input()).toHaveValue("a 👎 b");
  act(() => h.input().undo(false));
  expect(h.input()).toHaveValue("a :-1: b");
  expect([h.input().selectionStart, h.input().selectionEnd]).toEqual([6, 6]);
  act(() => h.input().undo(true));
  expect(h.input()).toHaveValue("a 👎 b");
});

it.each([
  ["ab", 1, 1, "😀", "a😀 b", 4],
  ["a b", 1, 1, "😀", "a😀 b", 4],
  ["a\tb", 1, 1, "😀", "a😀\tb", 4],
  // A replaced selection reuses the space after it.
  ["ax b", 1, 2, "😀", "a😀 b", 4],
  ["5x", 1, 1, ":25:", "5 :25: x", 7],
  ["5x", 1, 1, ":25::30:", "5 :25::30: x", 11],
  ["5 x", 1, 1, ":25:", "5 :25: x", 7],
  ["5xx z", 1, 3, ":25:", "5 :25: z", 7],
  ["5x", 0, 1, ":25:", ":25: x", 5],
  ["ab", 1, 1, ":25:", "a:25: b", 6],
  // Other tool text is inserted exactly as given.
  ["ab", 1, 1, "x", "axb", 2],
])(
  "spaces emoji a composer tool inserts: %j",
  async (text, start, end, inserted, expected, after) => {
    const h = mount();
    h.setEmoji(
      ["party", "25", "30"].map((shortcode) => ({
        shortcode,
        url: `https://example.org/emoji/${shortcode}.png`,
      })),
    );
    h.fill(text);
    act(() => h.input().setSelectionRange(start, end));
    act(() => {
      expect(h.commands().insertText(inserted)).toBe(true);
    });
    expect(h.input()).toHaveValue(expected);
    if (inserted.startsWith(":25:"))
      expect(
        within(h.input()).getByRole("img", { name: ":25:" }),
      ).toBeVisible();
    expect([h.input().selectionStart, h.input().selectionEnd]).toEqual([
      after,
      after,
    ]);
    await h.user.keyboard("hi");
    expect(h.input()).toHaveValue(
      `${expected.slice(0, after)}hi${expected.slice(after)}`,
    );
  },
);

it("restores the typed colon and collapsed caret with one undo, and isolates subsequent typing", async () => {
  const h = mountEmojiTypeahead();
  h.fill("hello :-1");
  await screen.findByRole("option", { name: ":-1:" });
  expect(colon(h.input())).toBe(false);
  expect(h.input()).toHaveValue("hello 👎 ");
  act(() => h.input().undo(false));
  expect(h.input()).toHaveValue("hello :-1:");
  expect([h.input().selectionStart, h.input().selectionEnd]).toEqual([10, 10]);
  act(() => h.input().undo(true));
  expect(h.input()).toHaveValue("hello 👎 ");
  await h.user.type(h.input(), "!", { skipClick: true });
  expect(h.input()).toHaveValue("hello 👎 !");
  act(() => h.input().undo(false));
  expect(h.input()).toHaveValue("hello 👎 ");
  act(() => h.input().undo(false));
  expect(h.input()).toHaveValue("hello :-1:");
});

it("rejects overlong and over-limit tool edits without changing accepted intent", () => {
  const h = mount();
  h.fill("x".repeat(15999));
  act(() => {
    expect(h.commands().insertMention(first)).toBe(false);
  });
  expect(h.input()).toHaveValue("x".repeat(15999));
  expect(screen.getByRole("alert")).toHaveTextContent("too long");
  h.fill("");
  act(() => {
    for (let i = 0; i < 32; i++)
      expect(h.commands().insertMention(first)).toBe(true);
  });
  const before = h.input().value;
  act(() => {
    expect(h.commands().insertMention(first)).toBe(false);
  });
  expect(h.input()).toHaveValue(before);
  expect(screen.getByRole("alert")).toHaveTextContent("at most 32 recipients");
});

// The production composer must perform enrollment, not a pre-populated test roster.
for (const threadRootId of [undefined, "f".repeat(64)])
  it(`adds a selected local agent on Send without asking, then sends after membership confirmation (thread=${!!threadRootId})`, async () => {
    const control = localAgentsFixture([
      { ...localAgent, pubkey: first.pubkey, owner: "d".repeat(64) },
    ]);
    const h = mount(
      {
        scope: `https://relay.example.test:${"d".repeat(64)}`,
        ...(threadRootId ? { threadRootId } : {}),
      },
      control,
    );
    const channel = {
      id: "channel",
      name: "General",
      channelType: "stream" as const,
      members: ["d".repeat(64)],
    };
    const listeners = new Set<() => void>();
    // An acknowledged old invitation does not replace this explicit addition.
    const invitation: OutgoingEvent = {
      acknowledged: true,
      delivery: "failed",
      event: {
        id: "c".repeat(64),
        pubkey: "d".repeat(64),
        kind: 9000,
        content: "",
        created_at: Math.floor(Date.now() / 1000) - 16 * 60,
        tags: [
          ["h", "channel"],
          ["p", first.pubkey],
        ],
      },
    };
    let operations: readonly OutgoingEvent[] = [invitation];
    const retry = vi.fn();
    const add = vi.fn((input) => {
      operations = [
        {
          event: {
            ...input,
            pubkey: "d".repeat(64),
            id: "e".repeat(64),
            created_at: Math.floor(Date.now() / 1000),
          },
          delivery: "sending",
        },
      ];
      return "e".repeat(64);
    });
    const list = { status: "ready", channels: [channel] };
    Object.assign(h.session, {
      channels: { list: () => list, subscribeList: () => () => {} },
      viewer: "d".repeat(64),
      archives: {
        state: () => "not-archived",
        snapshot: () => noArchives,
      },
      channelWrites: {
        refreshMembership: vi.fn(async () => {
          if (operations[0]?.delivery === "accepted")
            channel.members = [...channel.members, first.pubkey];
          return channel;
        }),
      },
      outbox: {
        supports: () => true,
        send: add,
        retry,
        ready: async () => {},
        recover: async (
          _id: string,
          _recovery: unknown,
          consume?: () => void,
        ) => {
          consume?.();
        },
        acknowledge: async () => {},
        snapshot: () => operations,
        subscribe: (fn: () => void) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      },
    });
    Object.assign(h.session, {
      // The owner window's member roles, which make an addition undoable.
      memberAdministration: {},
      memberAdditions: createMemberAdditions(
        new AbortController().signal,
        (channelId, key, intent) =>
          addChannelMember(
            h.session,
            channelId,
            key,
            new AbortController().signal,
            intent,
          ),
      ),
    });
    pick(h, first);
    expect(add).not.toHaveBeenCalled();
    // The viewer's own agent, picked in this draft, needs no choice: it is
    // not in the strip.
    expect(
      screen.queryByRole("group", { name: "People outside this channel" }),
    ).toBeNull();
    fireEvent.submit(screen.getByRole("form"));
    // A fresh roster read first: Undo only takes back what this send adds.
    await act(async () => {});
    await act(async () => {});
    expect(add).toHaveBeenCalledWith(
      {
        kind: 9000,
        content: "",
        tags: [
          ["h", "channel"],
          ["p", first.pubkey],
          ["role", "bot"],
        ],
      },
      { key: `member-add:channel:${first.pubkey}`, value: "1" },
    );
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(h.messages.reply).not.toHaveBeenCalled();
    await act(async () => {
      operations = operations.map((item) => ({
        ...item,
        delivery: "accepted",
      }));
      for (const listener of listeners) listener();
    });
    const send = threadRootId ? h.messages.reply : h.messages.send;
    expect(send).toHaveBeenCalledOnce();
    expect(retry).not.toHaveBeenCalled();
    expect(send.mock.calls[0]?.[threadRootId ? 3 : 2]).toEqual([first.pubkey]);
    // Native evidence now shares the ordinary remember-agent classification.
    // The follow-up stays in memory under the draft's own name; the started
    // thread seeds the agent under its current known name: with no profile,
    // the native inventory's.
    expect(h.input().value).toBe("@Honey ");
    if (!threadRootId) {
      h.retarget({
        threadRootId: "channel-id",
        threadSeed: startedSeed([first.pubkey]),
      });
      expect(h.input().value).toBe("@Fixture agent ");
    }
  });

it("adds and notifies an own agent named twice once, even when only one span was picked", async () => {
  const control = localAgentsFixture([
    { ...localAgent, pubkey: first.pubkey, owner: "d".repeat(64) },
  ]);
  const h = mount(
    { scope: `https://relay.example.test:${"d".repeat(64)}` },
    control,
  );
  const list = {
    status: "ready",
    channels: [
      { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
    ],
  };
  const add = vi.fn(async (_channel: string, pubkey: string) => {
    list.channels[0]?.members.push(pubkey);
  });
  Object.assign(h.session, {
    viewer: "d".repeat(64),
    channels: { list: () => list, subscribeList: () => () => {} },
    channelWrites: {
      ...h.session.channelWrites,
      refreshMembership: async () => list.channels[0],
    },
    memberAdministration: {},
    memberAdditions: { add },
  });
  // A plugin's mention, then the sender's own pick of the same agent.
  act(() => h.commands().insertMention(first));
  pick(h, first);
  fireEvent.submit(screen.getByRole("form"));
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(add.mock.calls).toEqual([["channel", first.pubkey]]);
  // Notified, not sent as a reference.
  expect(h.messages.send.mock.calls[0]?.[2]).toContain(first.pubkey);
  expect(h.messages.send.mock.calls[0]?.[5] ?? []).not.toContain(first.pubkey);
});

it("decides an own agent the sender didn't pick in this draft with a switch, like a person", async () => {
  const control = localAgentsFixture([
    { ...localAgent, pubkey: first.pubkey, owner: "d".repeat(64) },
  ]);
  const h = mount(
    { scope: `https://relay.example.test:${"d".repeat(64)}` },
    control,
  );
  const add = vi.fn(async () => {});
  const list = {
    status: "ready",
    channels: [
      { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
    ],
  };
  Object.assign(h.session, {
    viewer: "d".repeat(64),
    channels: { list: () => list, subscribeList: () => () => {} },
    memberAdministration: {},
    memberAdditions: { add },
  });
  // A plugin's mention (like a prefilled follow-up) is no pick: after Undo,
  // Enter on the follow-up must not add the agent again.
  act(() => h.commands().insertMention(first));
  expect(addSwitch("Honey")).not.toBeChecked();
  fireEvent.submit(screen.getByRole("form"));
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(add).not.toHaveBeenCalled();
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([first.pubkey]);
});

it.each([false, true])(
  "keeps the selected draft on an enrollment error (expired=%s) without sending the message",
  async (expired) => {
    const control = localAgentsFixture([
      { ...localAgent, pubkey: first.pubkey, owner: "d".repeat(64) },
    ]);
    const h = mount(
      { scope: `https://relay.example.test:${"d".repeat(64)}` },
      control,
    );
    const add = vi.fn(() => {
      throw new Error("Cannot add agent");
    });
    const list = {
      status: "ready",
      channels: [
        { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
      ],
    };
    const operations: unknown[] = expired
      ? [
          {
            delivery: "failed",
            event: {
              id: "e".repeat(64),
              kind: 9000,
              created_at: Math.floor(Date.now() / 1000) - 16 * 60,
              tags: [
                ["h", "channel"],
                ["p", first.pubkey],
                ["role", "bot"],
              ],
            },
          },
        ]
      : [];
    Object.assign(h.session, {
      channels: { list: () => list, subscribeList: () => () => {} },
      viewer: "d".repeat(64),
      archives: {
        state: () => "not-archived",
        snapshot: () => noArchives,
      },
      channelWrites: { refreshMembership: async () => list.channels[0] },
      outbox: {
        supports: () => true,
        send: add,
        snapshot: () => operations,
        ready: async () => {},
        recover: async (
          _id: string,
          _recovery: unknown,
          consume?: () => void,
        ) => {
          consume?.();
        },
        acknowledge: async () => {},
        dismiss: async () => {
          operations.length = 0;
        },
      },
    });
    Object.assign(h.session, {
      // The owner window's member roles, which make an addition undoable.
      memberAdministration: {},
      memberAdditions: createMemberAdditions(
        new AbortController().signal,
        (channelId, key, intent) =>
          addChannelMember(
            h.session,
            channelId,
            key,
            new AbortController().signal,
            intent,
          ),
      ),
    });
    pick(h, first);
    fireEvent.submit(screen.getByRole("form"));
    await act(async () => {});
    await act(async () => {});
    // An expired failed addition is replaced, so both reach the new send.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't add Honey: Cannot add agent. Your draft is kept.",
    );
    expect(
      (screen.getByRole("textbox", { hidden: true }) as HTMLInputElement).value,
    ).toBe("@Honey ");
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledOnce();
    expect(operations).toEqual([]);
    expect(h.input()).not.toHaveAttribute("aria-disabled", "true");
  },
);

it.each([
  { outcome: "send", visibility: "private" },
  { outcome: "unmount", visibility: "public" },
  { outcome: "disabled", visibility: "private" },
  { outcome: "denied", visibility: "public" },
])(
  "waits for agent admission before saved $visibility Solo chat messages with a Guest default: $outcome",
  async ({ outcome, visibility }) => {
    const view = mount();
    const list = {
      status: "ready",
      channels: [
        {
          id: "channel",
          channelType: "solo",
          visibility,
          joinRole: "guest",
          members: [] as string[],
        },
      ],
    };
    const library = { status: "ready", definitions: [], identities: [first] };
    let release = () => {};
    const addAgents = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          release = () => {
            if (outcome === "denied") reject(new Error("Cannot add agents"));
            else {
              list.channels[0]?.members.push(first.pubkey);
              resolve();
            }
          };
        }),
    );
    const session = {
      ...view.session,
      channels: { list: () => list, subscribeList: () => () => {} },
      agentLibrary: {
        snapshot: () => library,
        subscribe: () => () => {},
        refresh: async () => {},
        retain: () => () => {},
      },
      channelWrites: {
        addAgents,
        refreshMembership: vi.fn(async () => list.channels[0]),
      },
    } as unknown as RelaySession;
    view.retarget({ session, soloConversation: true });
    expect(view.commands().inviteAgents).toBe(true);
    await view.user.click(screen.getByRole("button", { name: "First Honey" }));
    expect(addAgents).not.toHaveBeenCalled();
    expect(session.channelWrites.refreshMembership).not.toHaveBeenCalled();
    expect(view.messages.send).not.toHaveBeenCalled();
    view.submit();
    await waitFor(() =>
      expect(addAgents).toHaveBeenCalledWith(
        "channel",
        [first.pubkey],
        expect.any(Function),
      ),
    );
    expect(view.messages.send).not.toHaveBeenCalled();
    if (outcome === "unmount") view.unmount();
    if (outcome === "disabled") view.retarget({ disabled: true });
    await act(async () => release());
    if (outcome === "send") {
      await waitFor(() => expect(view.messages.send).toHaveBeenCalledOnce());
      expect(addAgents).toHaveBeenCalledOnce();
    } else expect(view.messages.send).not.toHaveBeenCalled();
    if (outcome === "denied") {
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Cannot add agents",
      );
      expect(view.input()).toHaveTextContent("Honey");
    }
  },
);

it.each([
  { root: undefined, removeMention: true },
  { root: "root", removeMention: true },
])(
  "seeds a Solo chat's only agent into the pill and sends to it untagged:  root=$root, removed=$removeMention",
  async ({ root, removeMention }) => {
    const view = mount();
    const channel = {
      id: "channel",
      channelType: "solo" as const,
      members: [first.pubkey],
    };
    const list = { status: "ready" as const, channels: [channel] };
    const library = {
      status: "ready" as const,
      definitions: [],
      identities: [first],
    };
    const session = {
      ...view.session,
      viewer: "viewer",
      channels: {
        ...view.session.channels,
        list: () => list,
        subscribeList: () => () => {},
      },
      agentLibrary: {
        snapshot: () => library,
        subscribe: () => () => {},
        refresh: vi.fn(async () => {}),
      },
      channelWrites: {
        refreshMembership: vi.fn(async () => channel),
        addAgents: vi.fn(async () => {}),
      },
    } as unknown as RelaySession;
    view.retarget({
      session,
      soloConversation: true,
      ...(root ? { threadRootId: root } : {}),
    });
    view.fill("Keep going ");
    // The chat's only agent seeds the pill, so no tag is needed. A thread
    // reply is never seeded: it starts empty until an agent is picked or named.
    const sendingTo = () =>
      screen.getByRole("status", {
        name: `Sending to ${root ? "" : "Honey"}. Change agents`,
      });
    expect(sendingTo()).toBeInTheDocument();
    if (removeMention) {
      // A mention is inline text, not an explicit-mentions chip row.
      await view.user.click(
        screen.getByRole("button", { name: "First Honey" }),
      );
      expect(view.input().querySelector(".inline-chip")).not.toBeNull();
      expect(
        screen.queryByRole("region", { name: "Explicit mentions" }),
      ).not.toBeInTheDocument();
      // Deleting it brings the fallback back (nobody, in a thread).
      view.fill("Keep going ");
      expect(view.input().querySelector(".inline-chip")).toBeNull();
      expect(sendingTo()).toBeInTheDocument();
    }
    view.submit();
    const sent = root ? view.messages.reply : view.messages.send;
    if (root) {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Choose an agent to send",
      );
      expect(view.messages.reply).not.toHaveBeenCalled();
      expect(view.messages.send).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(sent).toHaveBeenCalled());
      expect(sent.mock.calls.at(-1)?.[2]).toEqual([first.pubkey]);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    }
    expect(session.channelWrites.addAgents).not.toHaveBeenCalled();
  },
);

it("an empty Solo chat with two agents waits for the Bestie's read before seeding, then sends to the Bestie alone", async () => {
  const view = mount();
  const channel = {
    id: "channel",
    channelType: "solo" as const,
    members: [first.pubkey, second.pubkey],
  };
  const list = { status: "ready" as const, channels: [channel] };
  const library = {
    status: "ready" as const,
    definitions: [],
    identities: [first, { ...second, name: "Bee" }],
  };
  let finishRead!: (agent: string) => void;
  const session = {
    ...view.session,
    viewer: "viewer",
    channels: {
      ...view.session.channels,
      list: () => list,
      subscribeList: () => () => {},
    },
    agentLibrary: {
      snapshot: () => library,
      subscribe: () => () => {},
      refresh: vi.fn(async () => {}),
    },
    channelWrites: {
      refreshMembership: vi.fn(async () => channel),
      addAgents: vi.fn(async () => {}),
    },
    mainAgent: {
      read: () => new Promise<string>((resolve) => (finishRead = resolve)),
      write: vi.fn(async () => {}),
    },
  } as unknown as RelaySession;
  // The agent last started with is the other member.
  rememberStartedAgent("scope", first.pubkey);
  view.retarget({ session, soloConversation: true });
  // Nothing seeds while the Bestie is being read: not the agent last started
  // with, nor every member.
  expect(
    screen.queryByRole("status", { name: /^Sending to .+\. Change agents$/ }),
  ).toBeNull();
  await act(async () => finishRead(second.pubkey));
  view.fill("Keep going ");
  expect(
    screen.getByRole("status", { name: "Sending to Bee. Change agents" }),
  ).toBeInTheDocument();
  view.submit();
  await waitFor(() => expect(view.messages.send).toHaveBeenCalled());
  expect(view.messages.send.mock.calls.at(-1)?.[2]).toEqual([second.pubkey]);
});

it("an empty Solo chat whose Bestie can't be read seeds from this device's cached Bestie", async () => {
  const view = mount();
  const channel = {
    id: "channel",
    channelType: "solo" as const,
    members: [first.pubkey, second.pubkey],
  };
  const list = { status: "ready" as const, channels: [channel] };
  const library = {
    status: "ready" as const,
    definitions: [],
    identities: [first, { ...second, name: "Bee" }],
  };
  let failRead!: () => void;
  const session = {
    ...view.session,
    viewer: "viewer",
    channels: {
      ...view.session.channels,
      list: () => list,
      subscribeList: () => () => {},
    },
    agentLibrary: {
      snapshot: () => library,
      subscribe: () => () => {},
      refresh: vi.fn(async () => {}),
    },
    channelWrites: {
      refreshMembership: vi.fn(async () => channel),
      addAgents: vi.fn(async () => {}),
    },
    mainAgent: {
      read: () =>
        new Promise<string>(
          (_, reject) => (failRead = () => reject(new Error("offline"))),
        ),
      write: vi.fn(async () => {}),
    },
  } as unknown as RelaySession;
  setDefaultAgent("scope", second.pubkey);
  rememberStartedAgent("scope", first.pubkey);
  view.retarget({ session, soloConversation: true });
  await act(async () => failRead());
  view.fill("Keep going ");
  expect(
    screen.getByRole("status", { name: "Sending to Bee. Change agents" }),
  ).toBeInTheDocument();
  view.submit();
  await waitFor(() => expect(view.messages.send).toHaveBeenCalled());
  expect(view.messages.send.mock.calls.at(-1)?.[2]).toEqual([second.pubkey]);
});

it("requires explicit recipients when an ordinary Solo chat has multiple agents", async () => {
  const view = mount();
  const list = {
    status: "ready",
    channels: [
      {
        id: "channel",
        channelType: "solo",
        members: [first.pubkey, second.pubkey],
      },
    ],
  };
  const session = {
    ...view.session,
    channels: { list: () => list, subscribeList: () => () => {} },
    channelWrites: {
      refreshMembership: vi.fn(async () => list.channels[0]),
      addAgents: vi.fn(async () => {}),
    },
  } as unknown as RelaySession;
  view.retarget({ session, soloConversation: true });
  expect(screen.queryByRole("button", { name: "Choose an agent" })).toBeNull();
  await view.user.click(screen.getByRole("button", { name: "First Honey" }));
  view.submit();
  await waitFor(() =>
    expect(view.messages.send).toHaveBeenLastCalledWith(
      "channel",
      expect.any(String),
      [first.pubkey],
      [],
    ),
  );
  expect(session.channelWrites.addAgents).not.toHaveBeenCalled();
});

it.each(["ready", "failed", "unmounted"])(
  "refreshes cached membership before sending an existing mention: %s",
  async (outcome) => {
    const view = mount();
    const channel = {
      id: "channel",
      channelType: "solo",
      members: [first.pubkey],
    };
    const list = { status: "ready", channels: [channel] };
    const library = { status: "ready", identities: [first] };
    let release = () => {};
    const refreshMembership = vi.fn(
      () =>
        new Promise<typeof channel>((resolve, reject) => {
          release = () =>
            outcome === "failed"
              ? reject(new Error("Could not refresh channel membership"))
              : resolve(channel);
        }),
    );
    const addAgents = vi.fn();
    const session = {
      ...view.session,
      channels: { list: () => list, subscribeList: () => () => {} },
      agentLibrary: { snapshot: () => library, subscribe: () => () => {} },
      channelWrites: { refreshMembership, addAgents },
    } as unknown as RelaySession;
    view.retarget({ session, soloConversation: true });
    await view.user.click(screen.getByRole("button", { name: "First Honey" }));
    view.submit();
    await waitFor(() =>
      expect(refreshMembership).toHaveBeenCalledWith("channel"),
    );
    expect(view.messages.send).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    if (outcome === "unmounted") view.unmount();
    await act(async () => release());
    expect(addAgents).not.toHaveBeenCalled();
    if (outcome === "ready") expect(view.messages.send).toHaveBeenCalledOnce();
    else expect(view.messages.send).not.toHaveBeenCalled();
    if (outcome === "failed") {
      expect(screen.getByRole("alert")).toHaveTextContent("Could not refresh");
      expect(view.input()).toHaveTextContent("Honey");
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeEnabled();
    }
  },
);

it("keeps retry submission available while a new Solo draft is locked", () => {
  const submit = vi.fn();
  const h = mount({
    submission: {
      draftKey: "solo-retry",
      initialDraft: "Keep this operation",
      locked: true,
      disabled: false,
      submit,
    },
  });
  expect(document.querySelector("[data-reserve-typing]")).toBeNull();
  expect(h.input()).toHaveAttribute("aria-disabled", "true");
  const send = screen.getByRole("button", { name: "Send message" });
  expect(send).toBeEnabled();
  fireEvent.click(send);
  expect(submit).toHaveBeenCalledWith(
    {
      text: "Keep this operation",
      recipients: [],
    },
    expect.objectContaining({ prepareForSend: expect.any(Function) }),
    // Outside Solo-with-agents no recipients are held apart from the text.
    undefined,
    undefined,
    undefined,
    undefined,
  );
  expect(h.messages.send).not.toHaveBeenCalled();
});

it.each([undefined, "root"])(
  "prefills only exact selected agents after an accepted send in %s",
  (threadRootId) => {
    const viewer = "e".repeat(64);
    const h = mount(threadRootId ? { threadRootId } : {}, undefined, viewer);
    vi.spyOn(h.session.profiles, "snapshot").mockReturnValue(
      new Map([[second.pubkey, { name: "Honey", isAgent: true }]]),
    );
    act(() => {
      h.commands().insertMention(first);
      h.commands().insertMention(second);
      h.commands().insertMention(second);
      h.commands().insertText("hello");
    });
    const send = threadRootId ? h.messages.reply : h.messages.send;
    send.mockImplementationOnce(() => {
      throw new Error("outbox full");
    });
    h.submit();
    expect(h.input()).toHaveValue("@Honey @Honey @Honey hello");
    h.submit();
    expect(send.mock.calls.at(-1)?.[threadRootId ? 3 : 2]).toEqual([
      first.pubkey,
      second.pubkey,
      second.pubkey,
    ]);
    expect(h.input()).toHaveValue("@Honey ");
    const recipients = screen.getByRole("region", {
      name: "Explicit mentions",
    });
    expect(within(recipients).getAllByRole("button")).toHaveLength(1);
    expect(
      within(recipients).getByRole("button", {
        name: `Remove mention Honey ${second.pubkey}`,
      }),
    ).toBeVisible();
    expect(
      within(h.input()).getAllByRole("img", { name: "Agent Honey" }),
    ).toHaveLength(1);
    // Nothing in the draft takes a tab stop or a tooltip; a chip's remove
    // button is pointer-only.
    expect(
      h
        .input()
        .querySelector(
          "button:not(.inline-chip-remove), a, [tabindex]:not(.inline-chip-remove), [title]",
        ),
    ).toBeNull();
    h.retarget({ channelId: "other" });
    expect(h.input()).toHaveValue("");
    // Nothing was saved: on return the composer seeds from the sent message
    // once it lands, in the thread (ThreadPanel) or the channel window.
    const sent = editableMessage({
      id: "5".repeat(64),
      authorId: viewer,
      mentions: [first.pubkey, second.pubkey, second.pubkey],
    });
    h.retarget({
      channelId: "channel",
      ...(threadRootId ? { threadSeed: sent } : {}),
    });
    if (!threadRootId) {
      expect(h.input()).toHaveValue("");
      h.setRows([sent]);
    }
    expect(h.input()).toHaveValue("@Honey ");
    h.submit();
    expect(send.mock.calls.at(-1)?.[threadRootId ? 3 : 2]).toEqual([
      second.pubkey,
    ]);
    h.input().setSelectionRange(0, 6);
    act(() => {
      h.commands().insertText("Honey");
    });
    expect(h.input()).toHaveValue("Honey ");
    expect(within(h.input()).queryByRole("img")).not.toBeInTheDocument();
    h.submit();
    expect(send.mock.calls.at(-1)?.[threadRootId ? 3 : 2]).toEqual([]);
    expect(h.input()).toHaveValue("");
  },
);

it("remembers agents in memory at the root and in the thread the send started, saving neither", () => {
  const h = mount();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertText("hello");
  });
  h.submit();
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
  // The root keeps the follow-up in memory; the send saves only the empty stub.
  expect(h.input()).toHaveValue("@Honey ");
  expect(readView("scope", "draft:channel", "")).toEqual(emptied);
  // The thread has no draft until the user acts there.
  expect(viewRevision("scope", "draft:channel:thread:channel-id")).toBeNull();
  h.retarget({
    threadRootId: "channel-id",
    threadSeed: startedSeed([first.pubkey]),
  });
  expect(h.input()).toHaveValue("@Honey ");
  expect(
    within(screen.getByRole("region", { name: "Explicit mentions" })).getByRole(
      "button",
      { name: `Remove mention Honey ${first.pubkey}` },
    ),
  ).toBeVisible();
  expect(viewRevision("scope", "draft:channel:thread:channel-id")).toBeNull();
  // A reply there keeps its follow-up in memory too, and saves only the stub.
  h.submit();
  expect(h.messages.reply.mock.calls[0]?.[3]).toEqual([first.pubkey]);
  expect(h.input()).toHaveValue("@Honey ");
  expect(readView("scope", "draft:channel:thread:channel-id", "")).toEqual(
    emptied,
  );
});

it("seeds a channel composer from the viewer's latest top-level message once its window is ready, without saving", () => {
  const viewer = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  const own = (id: string, mentions: readonly string[], extra = {}) =>
    editableMessage({
      id: id.repeat(64),
      authorId: viewer,
      mentions,
      ...extra,
    });
  expect(h.input()).toHaveValue("");
  h.setRows([
    own("1", [second.pubkey]),
    own("2", [first.pubkey]),
    // Neither another author's message nor the viewer's thread reply counts,
    // nor the Huddle and membership rows the viewer signs.
    editableMessage({ id: "3".repeat(64), mentions: [second.pubkey] }),
    own("4", [second.pubkey], { threadRootId: "1".repeat(64) }),
    own("5", [], { huddle: { room: "room", state: "started" } }),
    own("6", [], {
      membership: { type: "member_joined", actor: viewer, target: viewer },
    }),
  ]);
  expect(h.input()).toHaveValue("@Honey ");
  expect(viewRevision("scope", "draft:channel")).toBeNull();
  // Typing saves an ordinary draft with the seeded recipient.
  h.fill("@Honey please");
  act(() => h.input().blur());
  expect(readView("scope", "draft:channel", "")).toMatchObject({
    text: "@Honey please",
  });
});

it("ends the remembered chain at the root when the viewer's latest message tagged no agent, replacing its own prefill", () => {
  const viewer = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  const own = (id: string, mentions: readonly string[]) =>
    editableMessage({ id: id.repeat(64), authorId: viewer, mentions });
  h.setRows([own("1", [first.pubkey])]);
  expect(h.input()).toHaveValue("@Honey ");
  // An untagged later message of the viewer's lands, e.g. sent elsewhere.
  h.setRows([own("1", [first.pubkey]), own("2", [])]);
  expect(h.input()).toHaveValue("");
  expect(viewRevision("scope", "draft:channel")).toBeNull();
  // A removed chip stays removed until the composer is shown again.
  h.setRows([own("1", [first.pubkey]), own("2", []), own("3", [first.pubkey])]);
  expect(h.input()).toHaveValue("@Honey ");
  act(() => h.input().removeRecipient(first.pubkey));
  expect(h.input()).toHaveValue("");
  h.present(false);
  h.present(true);
  expect(h.input()).toHaveValue("@Honey ");
});

/** A plugin default that answers `current` for the "channel" conversation. */
function pluginDefault(initial?: string) {
  let current = initial;
  const listeners = new Set<() => void>();
  const entry: Contribution<ComposerDefault> = {
    id: "default",
    key: "test/default",
    pluginId: "test",
    revision: "1",
    recipient: (channelId) => (channelId === "channel" ? current : undefined),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const none: readonly never[] = [];
  const entries = [entry];
  return {
    extensions: {
      tools: { snapshot: () => none, subscribe: () => () => {} },
      inline: { snapshot: () => none, subscribe: () => () => {} },
      composerDefaults: { snapshot: () => entries, subscribe: () => () => {} },
    },
    answer(next: string | undefined) {
      act(() => {
        current = next;
        for (const listener of listeners) listener();
      });
    },
  };
}

it("starts a channel composer addressed to a plugin's default, whoever the viewer's latest message tagged", () => {
  const viewer = "e".repeat(64);
  const defaults = pluginDefault();
  const h = mount({ extensions: defaults.extensions }, undefined, viewer);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  const own = (id: string, mentions: readonly string[]) =>
    editableMessage({ id: id.repeat(64), authorId: viewer, mentions });
  // Before the plugin answers, the history seeds as before.
  h.setRows([own("1", [first.pubkey])]);
  expect(h.input()).toHaveValue("@Honey ");
  // Its answer, arriving later (its records load), replaces that prefill.
  defaults.answer(second.pubkey);
  expect(h.input()).toHaveValue("@Bea ");
  // The viewer's latest top-level message tagged no one: the default stays.
  h.setRows([own("1", [first.pubkey]), own("2", [])]);
  expect(h.input()).toHaveValue("@Bea ");
  expect(viewRevision("scope", "draft:channel")).toBeNull();
  h.present(false);
  h.present(true);
  expect(h.input()).toHaveValue("@Bea ");
  // A send that tagged no one leaves the next message addressed to it again.
  act(() => h.input().removeRecipient(second.pubkey));
  h.fill("FYI pushed back the sync");
  h.submit();
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([]);
  expect(h.input()).toHaveValue("@Bea ");
  // A saved draft keeps its own recipients, even with no tag.
  act(() => h.input().removeRecipient(second.pubkey));
  h.fill("Just for people");
  act(() => h.input().blur());
  h.present(false);
  h.present(true);
  expect(h.input()).toHaveValue("Just for people");
  // Thread replies seed from their thread, never from the default.
  h.retarget({
    threadRootId: "channel-id",
    threadSeed: startedSeed([first.pubkey]),
  });
  expect(h.input()).toHaveValue("@Honey ");
});

it("tags a plugin's default only once it is a member with a known name", () => {
  const outsider = "f".repeat(64);
  const defaults = pluginDefault(outsider);
  const h = mount({ extensions: defaults.extensions });
  h.setProfiles(
    new Map([
      [outsider, { name: "Outsider", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(h.input()).toHaveValue("");
  defaults.answer(second.pubkey);
  expect(h.input()).toHaveValue("@Bea ");
});

it("tags a plugin's default only into a draft holding nothing the viewer put in or edited", () => {
  const viewer = "e".repeat(64);
  const defaults = pluginDefault();
  const h = mount({ extensions: defaults.extensions }, undefined, viewer);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  h.setRows([
    editableMessage({
      id: "1".repeat(64),
      authorId: viewer,
      mentions: [first.pubkey],
    }),
  ]);
  expect(h.input()).toHaveValue("@Honey ");
  // The viewer clears the history seed before the plugin answers.
  h.fill("");
  defaults.answer(second.pubkey);
  expect(h.input()).toHaveValue("");
  // Shown again, the empty draft takes the default.
  h.present(false);
  h.present(true);
  expect(h.input()).toHaveValue("@Bea ");
});

it("keeps a plugin's default out of a draft holding only a GIF", () => {
  writeView("scope", "draft:channel", {
    text: "",
    recipients: [],
    gifs: ["![Party](https://example.org/party.gif)"],
  });
  const defaults = pluginDefault(second.pubkey);
  const h = mount({ extensions: defaults.extensions });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(h.input()).toHaveValue("");
  defaults.answer(first.pubkey);
  h.present(false);
  h.present(true);
  expect(h.input()).toHaveValue("");
  expect(readView("scope", "draft:channel", "")).toMatchObject({
    recipients: [],
  });
});

it("keeps a plugin's default out of a draft holding only an attachment", async () => {
  const key = keypair();
  const defaults = pluginDefault(key.pubkey);
  const h = await mountUploadComposer({
    members: [key.pubkey],
    profiles: [
      signed(key, {
        kind: 0,
        content: JSON.stringify({ name: "Honey", is_agent: true }),
        tags: [],
      }),
    ],
    extensions: defaults.extensions,
  });
  await act(() => h.owner.session.profiles.ensure([key.pubkey]));
  await waitFor(() => expect(h.input()).toHaveValue("@Honey "));
  act(() => h.input().removeRecipient(key.pubkey));
  attachByPaste(h.input(), attachmentFile());
  await waitFor(() =>
    expect(within(h.form()).getByText("notes.txt")).toBeVisible(),
  );
  h.present(false);
  h.present(true);
  defaults.answer(key.pubkey);
  expect(h.input()).toHaveValue("");
});

it("follows a plugin's later answers in its own untouched prefill", () => {
  const defaults = pluginDefault(second.pubkey);
  const h = mount({ extensions: defaults.extensions });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(h.input()).toHaveValue("@Bea ");
  // The default changes while the channel stays open.
  defaults.answer(first.pubkey);
  expect(h.input()).toHaveValue("@Honey ");
  // The plugin no longer answers: its prefill is withdrawn.
  defaults.answer(undefined);
  expect(h.input()).toHaveValue("");
  defaults.answer(second.pubkey);
  expect(h.input()).toHaveValue("@Bea ");
  expect(viewRevision("scope", "draft:channel")).toBeNull();
  // Once the viewer edits the draft, it is theirs.
  h.fill("@Bea thanks");
  defaults.answer(first.pubkey);
  expect(h.input()).toHaveValue("@Bea thanks");
});

it("starts a workspace's thread composer addressed to its composerDefault, whoever the viewer's latest reply tagged", () => {
  const h = mount({
    threadRootId: "channel-id",
    threadSeed: startedSeed([first.pubkey]),
  });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  // Outside a workspace, a thread seeds from the viewer's latest reply.
  expect(h.input()).toHaveValue("@Honey ");
  h.setWorkspaceDefault(second.pubkey);
  expect(h.input()).toHaveValue("@Bea ");
  expect(viewRevision("scope", "draft:channel:thread:channel-id")).toBeNull();
  // The viewer's latest reply tagged no one: the default stays.
  h.retarget({ threadSeed: startedSeed([]) });
  expect(h.input()).toHaveValue("@Bea ");
  // The page's task gets another agent while the page stays open.
  h.setWorkspaceDefault(first.pubkey);
  expect(h.input()).toHaveValue("@Honey ");
  // The page clears its default while the workspace stays: the untouched
  // prefill is withdrawn, and a later default tags again.
  h.holdReplies(false);
  h.setWorkspaceDefault(undefined);
  expect(h.input()).toHaveValue("");
  h.setWorkspaceDefault(first.pubkey);
  expect(h.input()).toHaveValue("@Honey ");
  // A reply that tagged no one leaves the next one addressed to it again.
  act(() => h.input().removeRecipient(first.pubkey));
  h.fill("FYI for people");
  h.submit();
  expect(h.messages.reply.mock.calls.at(-1)?.[3]).toEqual([]);
  expect(h.input()).toHaveValue("@Honey ");
  // Once the viewer edits the draft, it is theirs.
  h.fill("@Honey thanks");
  h.setWorkspaceDefault(second.pubkey);
  expect(h.input()).toHaveValue("@Honey thanks");
});

it("tags a workspace's composerDefault only once it is a member with a known name", () => {
  const outsider = "f".repeat(64);
  const h = mount({ threadRootId: "channel-id" });
  h.setProfiles(
    new Map([
      [outsider, { name: "Outsider", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  h.setWorkspaceDefault(outsider);
  expect(h.input()).toHaveValue("");
  h.setWorkspaceDefault(second.pubkey);
  expect(h.input()).toHaveValue("@Bea ");
});

it("puts a workspace's composerDefault in its own Solo chat's pill", () => {
  const { h } = mountSoloChat([first.pubkey, second.pubkey]);
  // Outside a workspace, the pill takes the chat's usable agents.
  expect(pillNamed("Ada, Bea")).toBeInTheDocument();
  h.setWorkspaceDefault(second.pubkey);
  expect(pillNamed("Bea")).toBeInTheDocument();
  expect(h.input()).toHaveValue("");
});

it("prefers a workspace's composerDefault to a plugin's in its channel composer", () => {
  const defaults = pluginDefault(first.pubkey);
  const h = mount({ extensions: defaults.extensions });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(h.input()).toHaveValue("@Honey ");
  h.setWorkspaceDefault(second.pubkey);
  expect(h.input()).toHaveValue("@Bea ");
});

it("keeps a plugin's later answers out of a scheduled message being edited", () => {
  const defaults = pluginDefault(second.pubkey);
  const h = mount({ extensions: defaults.extensions });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(h.input()).toHaveValue("@Bea ");
  // The scheduled message reads exactly as the plugin's prefill did.
  const at = Math.floor(Date.now() / 1000) + 3600;
  act(() =>
    requestScheduledEdit({
      id: "a".repeat(32),
      eventId: "e",
      createdAt: at - 3600,
      generation: 1,
      state: "pending",
      sendAt: at,
      channelId: "channel",
      message: {
        id: "m",
        pubkey: "p",
        created_at: at,
        kind: 9,
        tags: [
          ["h", "channel"],
          ["p", second.pubkey],
        ],
        content: "@Bea ",
      },
    }),
  );
  expect(screen.getByText(/Editing message scheduled for/)).toBeInTheDocument();
  const scheduled = h.input().value;
  defaults.answer(first.pubkey);
  expect(h.input()).toHaveValue(scheduled);
  defaults.answer(undefined);
  expect(h.input()).toHaveValue(scheduled);
});

it("keeps following a plugin's default after a scheduled edit is changed and cancelled", () => {
  const defaults = pluginDefault(second.pubkey);
  const h = mount({ extensions: defaults.extensions });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(h.input()).toHaveValue("@Bea ");
  const issue = {
    kind: "plugin" as const,
    id: "i",
    label: "#123: Draft",
    owner: "example/docs",
  };
  const at = Math.floor(Date.now() / 1000) + 3600;
  act(() =>
    requestScheduledEdit({
      id: "a".repeat(32),
      eventId: "e",
      createdAt: at - 3600,
      generation: 1,
      state: "pending",
      sendAt: at,
      channelId: "channel",
      message: {
        id: "m",
        pubkey: "p",
        created_at: at,
        kind: 9,
        tags: [["h", "channel"], ...messageTokenTags([issue])],
        content: "See #123&#58; Draft now",
      },
    }),
  );
  expect(h.input()).toHaveValue("See #123: Draft now");
  // Changing the scheduled message, as a plugin's chip update or the viewer
  // does, edits it, not the draft.
  h.fill("See #123: Draft now, revised");
  fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
  expect(h.input()).toHaveValue("@Bea ");
  // So the draft's prefill still follows the plugin.
  defaults.answer(first.pubkey);
  expect(h.input()).toHaveValue("@Honey ");
});

it("saves a scheduled edit that comes to read exactly as the draft's prefill", async () => {
  const defaults = pluginDefault(second.pubkey);
  const edit = vi.fn(async (..._args: unknown[]) => {});
  const schedules = { schedules: [] };
  const viewer = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  // The fixture tool beside the plugin's default.
  h.retarget({
    extensions: {
      ...h.extensions(),
      composerDefaults: defaults.extensions.composerDefaults,
    },
    session: {
      ...h.session,
      messages: {
        ...h.session.messages,
        sendTemplate: (channelId: string, content: string) => ({
          kind: 9,
          content,
          tags: [["h", channelId]],
        }),
      },
      scheduledSends: {
        edit,
        snapshot: () => schedules,
        subscribe: () => () => {},
        refresh: async () => {},
        limits: { accepting: true },
      },
    } as unknown as RelaySession,
  });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(h.input()).toHaveValue("@Bea ");
  const at = Math.floor(Date.now() / 1000) + 3600;
  act(() =>
    requestScheduledEdit({
      id: "a".repeat(32),
      eventId: "e",
      createdAt: at - 3600,
      generation: 1,
      state: "pending",
      sendAt: at,
      channelId: "channel",
      message: {
        id: "m",
        pubkey: "p",
        created_at: at,
        kind: 9,
        tags: [["h", "channel"]],
        content: "old copy",
      },
    }),
  );
  act(() =>
    expect(
      h.commands().replaceRecipients([{ pubkey: second.pubkey, name: "Bea" }]),
    ).toBe(true),
  );
  expect(h.input().value).toContain("old copy");
  // Deleting the rest leaves exactly the draft's prefill, which is still this
  // edit's own change.
  const end = h.input().value.length;
  act(() => h.input().setSelectionRange(end, end));
  await userEvent.keyboard("{Backspace}".repeat("old copy".length));
  expect(h.input()).toHaveValue("@Bea ");
  // The edit holds a recipient, so ↑ stays in it rather than leaving for the
  // newest message.
  h.setRows([editableMessage({ authorId: viewer })]);
  expect(fireEvent.keyDown(h.input(), { key: "ArrowUp" })).toBe(true);
  h.submit();
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  expect(edit.mock.calls[0]?.[1]).toMatchObject({ content: "@Bea " });
  // Saving brings back the draft set aside for the edit, still following the
  // plugin's default.
  await waitFor(() => expect(h.input()).toHaveValue("@Bea "));
  defaults.answer(first.pubkey);
  expect(h.input()).toHaveValue("@Honey ");
});

it.each([
  ["the default first", [first.pubkey, second.pubkey]],
  ["the default second", [second.pubkey, first.pubkey]],
])(
  "replaces a history seed that tags others too with a plugin's default (%s)",
  (_order, mentions) => {
    const viewer = "e".repeat(64);
    const defaults = pluginDefault();
    const h = mount({ extensions: defaults.extensions }, undefined, viewer);
    h.setProfiles(
      new Map([
        [first.pubkey, { name: "Honey", isAgent: true }],
        [second.pubkey, { name: "Bea", isAgent: true }],
      ]),
    );
    h.setRows([
      editableMessage({ id: "1".repeat(64), authorId: viewer, mentions }),
    ]);
    expect(h.input().value).toMatch(/^@(Honey @Bea|Bea @Honey) $/);
    defaults.answer(first.pubkey);
    expect(h.input()).toHaveValue("@Honey ");
  },
);

it("ends the remembered chain when the viewer's latest message tagged only people, once their profiles are known", () => {
  const viewer = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  const own = (id: string, mentions: readonly string[]) =>
    editableMessage({ id: id.repeat(64), authorId: viewer, mentions });
  h.setRows([own("1", [first.pubkey])]);
  expect(h.input()).toHaveValue("@Honey ");
  // A later message tagging an unknown key waits for its profile.
  h.setRows([own("1", [first.pubkey]), own("2", [second.pubkey])]);
  expect(h.input()).toHaveValue("@Honey ");
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Pat" }],
    ]),
  );
  expect(h.input()).toHaveValue("");
  expect(viewRevision("scope", "draft:channel")).toBeNull();
});

it("completes a seed taken from partial agent evidence as the other agents' names arrive", () => {
  const viewer = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  h.setRows([
    editableMessage({
      id: "1".repeat(64),
      authorId: viewer,
      mentions: [first.pubkey, second.pubkey],
    }),
  ]);
  expect(h.input()).toHaveValue("@Honey ");
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(h.input()).toHaveValue("@Honey @Bea ");
  // Settled evidence seeds once: the user's edit is kept afterwards.
  h.fill("@Honey @Bea hi");
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(h.input()).toHaveValue("@Honey @Bea hi");
});

it("keeps a partial-evidence seed the user cleared, and seeds from a newer message", () => {
  const viewer = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  const both = new Map<string, Profile>([
    [first.pubkey, { name: "Honey", isAgent: true }],
    [second.pubkey, { name: "Bea", isAgent: true }],
  ]);
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  const sent = editableMessage({
    id: "1".repeat(64),
    authorId: viewer,
    mentions: [first.pubkey, second.pubkey],
  });
  h.setRows([sent]);
  expect(h.input()).toHaveValue("@Honey ");
  // One edit to empty (Select All → Delete) settles this message's seed.
  h.fill("");
  expect(h.input()).toHaveValue("");
  h.setProfiles(both);
  expect(h.input()).toHaveValue("");
  // A newer message of the viewer's, sent from another device, still seeds.
  h.setRows([
    sent,
    editableMessage({
      id: "2".repeat(64),
      authorId: viewer,
      mentions: [second.pubkey],
    }),
  ]);
  expect(h.input()).toHaveValue("@Bea ");
});

it("seeds over the follow-up a send leaves once a newer message of the viewer's lands", () => {
  const viewer = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  const own = (id: string, mentions: readonly string[]) =>
    editableMessage({ id: id.repeat(64), authorId: viewer, mentions });
  h.setRows([own("1", [first.pubkey])]);
  expect(h.input()).toHaveValue("@Honey ");
  // Typing closes seeding for this showing, including for a message of the
  // viewer's that lands from another device meanwhile.
  act(() => {
    h.input().setSelectionRange(7, 7);
    h.commands().insertText("hello");
  });
  expect(h.input()).toHaveValue("@Honey hello");
  h.setRows([own("1", [first.pubkey]), own("2", [second.pubkey])]);
  expect(h.input()).toHaveValue("@Honey hello");
  // The send replaces the typed draft with the composer's own follow-up,
  // which holds over that message until the sent one lands.
  h.submit();
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
  expect(h.input()).toHaveValue("@Honey ");
  h.setRows([
    own("1", [first.pubkey]),
    own("2", [second.pubkey]),
    own("3", [first.pubkey]),
  ]);
  expect(h.input()).toHaveValue("@Honey ");
  // A newer message of the viewer's, sent elsewhere, seeds over that follow-up.
  h.setRows([
    own("1", [first.pubkey]),
    own("2", [second.pubkey]),
    own("3", [first.pubkey]),
    own("4", [second.pubkey]),
  ]);
  expect(h.input()).toHaveValue("@Bea ");
  expect(readView("scope", "draft:channel", "")).toEqual(emptied);
});

it("seeds from history over a follow-up an earlier release saved as the draft, until the first save replaces it", () => {
  const viewer = "e".repeat(64);
  const legacy = followupDraft([{ pubkey: first.pubkey, name: "Honey" }]);
  writeView("scope", "draft:channel", legacy);
  const h = mount({}, undefined, viewer);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  const own = (id: string, mentions: readonly string[]) =>
    editableMessage({ id: id.repeat(64), authorId: viewer, mentions });
  // The chain ended on another device: the saved follow-up is not restored.
  h.setRows([own("1", [])]);
  expect(h.input()).toHaveValue("");
  h.setRows([own("1", []), own("2", [second.pubkey])]);
  expect(h.input()).toHaveValue("@Bea ");
  expect(readView("scope", "draft:channel", "")).toEqual(legacy);
  act(() => {
    h.input().setSelectionRange(5, 5);
    h.commands().insertText("hello");
  });
  expect(h.input()).toHaveValue("@Bea hello");
  act(() => h.input().blur());
  expect(readView("scope", "draft:channel", "")).toMatchObject({
    text: "@Bea hello",
    recipients: [{ pubkey: second.pubkey, name: "Bea", start: 0, end: 4 }],
  });
  // A tag the user typed, saved with its editor snapshot, is their draft.
  h.unmount();
  writeView("scope", "draft:channel", typedDraft(legacy));
  const typed = mount({}, undefined, viewer);
  typed.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  typed.setRows([own("1", []), own("2", [second.pubkey])]);
  expect(typed.input()).toHaveValue("@Honey ");
});

it("places the caret after a seed that lands while the composer is unfocused", () => {
  const viewer = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  // The composer was focused once, so a later focus request keeps its caret.
  act(() => h.input().focus());
  act(() => h.input().blur());
  h.setRows([
    editableMessage({
      id: "1".repeat(64),
      authorId: viewer,
      mentions: [first.pubkey],
    }),
  ]);
  expect(h.input()).toHaveValue("@Honey ");
  expect(h.input()).not.toHaveFocus();
  h.retarget({ focusRequest: 1 });
  expect(h.input()).toHaveFocus();
  expect([h.input().selectionStart, h.input().selectionEnd]).toEqual([7, 7]);
});

it("does not seed a channel composer until its window is ready", () => {
  const viewer = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  const rows = [
    editableMessage({
      id: "1".repeat(64),
      authorId: viewer,
      mentions: [first.pubkey],
    }),
  ];
  const withStatus = (status: "loading" | "ready") =>
    h.retarget({
      session: {
        ...h.session,
        channels: {
          ...h.session.channels,
          window: () => ({ status, rows }),
        },
      } as unknown as RelaySession,
    });
  withStatus("loading");
  expect(h.input()).toHaveValue("");
  withStatus("ready");
  expect(h.input()).toHaveValue("@Honey ");
});

const honeyAgent: ReadonlyMap<string, Profile> = new Map([
  [first.pubkey, { name: "Honey", isAgent: true }],
]);
const removeHoney = () =>
  fireEvent.click(
    screen.getByRole("button", {
      name: `Remove mention Honey ${first.pubkey}`,
    }),
  );

it("seeds an untouched thread composer from the viewer's latest message without saving", () => {
  const stored = localStorage.length;
  const h = mount({
    threadRootId: "root",
    threadSeed: editableMessage({ mentions: [first.pubkey, second.pubkey] }),
  });
  h.setProfiles(
    new Map<string, Profile>([...honeyAgent, [second.pubkey, { name: "Pat" }]]),
  );
  expect(h.input()).toHaveValue("@Honey ");
  const recipients = screen.getByRole("region", { name: "Explicit mentions" });
  expect(within(recipients).getAllByRole("button")).toHaveLength(1);
  expect(
    within(recipients).getByRole("button", {
      name: `Remove mention Honey ${first.pubkey}`,
    }),
  ).toBeVisible();
  expect(viewRevision("scope", "draft:channel:thread:root")).toBeNull();
  expect(localStorage.length).toBe(stored);
  const editor = h.input();
  act(() => {
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
    h.commands().insertText("hi");
  });
  expect(h.input()).toHaveValue("@Honey hi");
  act(() => editor.blur());
  expect(readView("scope", "draft:channel:thread:root", "")).toMatchObject({
    text: "@Honey hi",
    recipients: [{ pubkey: first.pubkey, name: "Honey", start: 0, end: 6 }],
  });
});

it("keeps a saved thread draft over the viewer's latest mentions", () => {
  writeView("scope", "draft:channel:thread:root", "Already typed");
  const h = mount({
    threadRootId: "root",
    threadSeed: editableMessage({ mentions: [first.pubkey] }),
  });
  h.setProfiles(honeyAgent);
  expect(h.input()).toHaveValue("Already typed");
  expect(screen.queryByRole("button", { name: /^Remove mention/ })).toBeNull();
});

it("does not seed a thread when Remember mentioned agents is off", () => {
  setRememberAgentsPreference(false);
  try {
    const h = mount({
      threadRootId: "root",
      threadSeed: editableMessage({ mentions: [first.pubkey] }),
    });
    h.setProfiles(honeyAgent);
    expect(h.input()).toHaveValue("");
  } finally {
    setRememberAgentsPreference(true);
  }
});

it("seeds when the thread finishes loading after the composer mounted", () => {
  const h = mount({ threadRootId: "root" });
  h.setProfiles(honeyAgent);
  expect(h.input()).toHaveValue("");
  h.retarget({ threadSeed: editableMessage({ mentions: [first.pubkey] }) });
  expect(h.input()).toHaveValue("@Honey ");
  expect(viewRevision("scope", "draft:channel:thread:root")).toBeNull();
});

it("seeds when the profiles arrive after the thread loaded into a mounted composer", async () => {
  // The profile subscription goes live with `threadSeed`, not at mount.
  const h = mount({ threadRootId: "root" });
  h.retarget({ threadSeed: editableMessage({ mentions: [first.pubkey] }) });
  expect(h.input()).toHaveValue("");
  h.setProfiles(honeyAgent);
  await waitFor(() => expect(h.input()).toHaveValue("@Honey "));
  expect(viewRevision("scope", "draft:channel:thread:root")).toBeNull();
});

it("keeps a partial-evidence thread seed the user cleared as the names arrive", () => {
  const h = mount({
    threadRootId: "root",
    threadSeed: editableMessage({ mentions: [first.pubkey, second.pubkey] }),
  });
  h.setProfiles(honeyAgent);
  expect(h.input()).toHaveValue("@Honey ");
  h.fill("");
  expect(h.input()).toHaveValue("");
  h.setProfiles(
    new Map<string, Profile>([
      ...honeyAgent,
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(h.input()).toHaveValue("");
});

it("does not seed a thread whose message notified only people", () => {
  const h = mount({
    threadRootId: "root",
    threadSeed: editableMessage({ mentions: [second.pubkey] }),
  });
  h.setProfiles(new Map([[second.pubkey, { name: "Pat" }]]));
  expect(h.input()).toHaveValue("");
  expect(screen.queryByRole("button", { name: /^Remove mention/ })).toBeNull();
});

it("seeds once the agent inventory classifies the agent, and never after the composer is touched", async () => {
  const h = mount({
    threadRootId: "root",
    threadSeed: editableMessage({ mentions: [first.pubkey] }),
  });
  h.setLibrary([], "idle");
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  expect(h.input()).toHaveValue("");
  h.setLibrary([{ pubkey: first.pubkey, name: "Honey" }]);
  await waitFor(() => expect(h.input()).toHaveValue("@Honey "));
  expect(viewRevision("scope", "draft:channel:thread:root")).toBeNull();
  removeHoney();
  // Focus returns to the draft, so typing and undo reach it.
  expect(h.input()).toHaveFocus();
  expect(screen.queryByRole("button", { name: /^Remove mention/ })).toBeNull();
  h.setLibrary([], "idle");
  h.setLibrary([{ pubkey: first.pubkey, name: "Honey" }]);
  expect(h.input()).toHaveValue("");
  expect(screen.queryByRole("button", { name: /^Remove mention/ })).toBeNull();
});

it("opt-out changes future prefills, not the current draft, and re-enable revives nothing", () => {
  const h = mount();
  vi.spyOn(h.session.profiles, "snapshot").mockReturnValue(
    new Map([[second.pubkey, { name: "Honey", isAgent: true }]]),
  );
  act(() => {
    h.commands().insertMention(second);
  });
  h.submit();
  expect(h.input()).toHaveValue("@Honey ");
  setRememberAgentsPreference(false);
  expect(h.input()).toHaveValue("@Honey ");
  h.submit();
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([second.pubkey]);
  expect(h.input()).toHaveValue("");
  setRememberAgentsPreference(true);
  expect(h.input()).toHaveValue("");
});

function mountBerdDraft(defaultMention?: { pubkey: string; name: string }) {
  const submit = vi.fn();
  const h = mount({
    submission: {
      draftKey: "new-chat",
      locked: false,
      disabled: false,
      submit,
    },
    ownSoloConversation: true,
    soloConversation: true,
    requireMention: true,
    ...(defaultMention ? { defaultMention } : {}),
  });
  h.setLibrary([
    { pubkey: first.pubkey, name: "Explicit" },
    { pubkey: second.pubkey, name: "Selected" },
  ]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Explicit", isAgent: true }],
      [second.pubkey, { name: "Selected", isAgent: true }],
    ]),
  );
  // A Solo chat: personal sends are admitted while its label holds.
  Object.assign(h.session, {
    channels: {
      ...h.session.channels,
      list: () => soloList,
    },
  });
  return { h, submit };
}

it("seeds a Berd draft's pill with the default agent once, never its text", async () => {
  const { h, submit } = mountBerdDraft({
    pubkey: second.pubkey,
    name: "Selected",
  });
  // The default agent arrives in the pill; the draft text stays empty.
  expect(
    await screen.findByRole("status", {
      name: "Sending to Selected. Change agents",
    }),
  ).toBeInTheDocument();
  expect(h.input()).toHaveValue("");
  expect(h.commands().recipients).toEqual([]);
  // Typing and clearing leaves it alone: it was seeded once and stays held.
  h.fill("hello");
  h.fill("");
  expect(h.input()).toHaveValue("");
  expect(
    screen.getByRole("status", { name: "Sending to Selected. Change agents" }),
  ).toBeInTheDocument();
  h.fill("hello");
  await choicesLoaded();
  h.submit();
  expect(submit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ text: "hello", recipients: [] }),
    expect.objectContaining({ prepareForSend: expect.any(Function) }),
    [{ pubkey: second.pubkey, name: "Selected" }],
    {},
    {},
    await modelStorage.transactModelPicks(
      "scope",
      ["solo:model-picks:channel"],
      (tx) => tx.version("solo:model-picks:channel"),
    ),
  );
});

it("a Berd draft with nobody addressed needs a tag to send", async () => {
  const { h, submit } = mountBerdDraft();
  const send = screen.getByRole("button", { name: "Send message" });
  // Nothing seeds the pill, and Enter explains even an empty draft.
  expect(h.input()).toHaveValue("");
  fireEvent.keyDown(h.input(), { key: "Enter" });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Choose an agent to send",
  );
  h.fill("no agent here");
  expect(h.input()).toHaveValue("no agent here");
  // Enter and native form submission obey the same rule, not just the button.
  fireEvent.keyDown(h.input(), { key: "Enter" });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Choose an agent to send",
  );
  h.submit();
  expect(submit).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue("no agent here");
  // Still focusable, so its tooltip explains why.
  expect(send).toHaveAttribute("aria-disabled", "true");
  await userEvent.hover(send);
  expect(await screen.findByRole("tooltip")).toHaveTextContent(
    "Choose an agent to send",
  );
  await userEvent.unhover(send);
  // An inline mention addresses the agent and enables sending.
  act(() => {
    h.commands().insertMention(first);
  });
  expect(send).not.toHaveAttribute("aria-disabled");
  // Picking an agent in the pill does too, once the mention is gone.
  h.fill("no agent here");
  expect(send).toHaveAttribute("aria-disabled", "true");
  act(() => h.commands().audience?.only([second]));
  expect(send).not.toHaveAttribute("aria-disabled");
});

const pillSendingTo = (names: string) =>
  screen.getByRole("status", { name: `Sending to ${names}. Change agents` });

function mountNewSoloChat(name: string, pubkey: string) {
  const h = mount({
    submission: {
      draftKey: "new-chat",
      locked: false,
      disabled: false,
      submit: vi.fn(),
    },
    ownSoloConversation: true,
    soloConversation: true,
    requireMention: true,
    defaultMention: { pubkey, name },
  });
  h.setLibrary([
    { pubkey: first.pubkey, name: "Cached" },
    { pubkey: second.pubkey, name: "Saved" },
  ]);
  Object.assign(h.session, {
    channels: { ...h.session.channels, list: () => soloList },
  });
  return h;
}

it("puts the default agent in a new chat's pill, never the text or a saved draft", async () => {
  const h = mountNewSoloChat("Cached", first.pubkey);
  await waitFor(() => expect(pillSendingTo("Cached")).toBeInTheDocument());
  expect(h.input()).toHaveValue("");
  expect(readView("scope", "new-chat", null)).toBeNull();
  // A new default doesn't swap the pill on screen.
  h.retarget({ defaultMention: { pubkey: second.pubkey, name: "Saved" } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(pillSendingTo("Cached")).toBeInTheDocument();
  // Shown again untouched, it holds the current default.
  h.retarget({ shown: false });
  h.retarget({ shown: true });
  await waitFor(() => expect(pillSendingTo("Saved")).toBeInTheDocument());
  expect(readView("scope", "new-chat", null)).toBeNull();
});

it("keeps an agent the viewer picked in a new chat's pill across showing again and remounting", async () => {
  const h = mountNewSoloChat("Cached", first.pubkey);
  await waitFor(() => expect(pillSendingTo("Cached")).toBeInTheDocument());
  act(() =>
    h.commands().audience?.only([{ pubkey: second.pubkey, name: "Saved" }]),
  );
  h.retarget({ defaultMention: { pubkey: first.pubkey, name: "Cached" } });
  h.retarget({ shown: false });
  h.retarget({ shown: true });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(pillSendingTo("Saved")).toBeInTheDocument();
  expect(h.input()).toHaveValue("");
  h.unmount();
  mountNewSoloChat("Cached", first.pubkey);
  await waitFor(() => expect(pillSendingTo("Saved")).toBeInTheDocument());
});

it("an untouched new chat's pill holds the current default after a remount", async () => {
  const before = mountNewSoloChat("Cached", first.pubkey);
  await waitFor(() => expect(pillSendingTo("Cached")).toBeInTheDocument());
  // The viewer leaves before the account's main agent arrives.
  before.unmount();
  mountNewSoloChat("Saved", second.pubkey);
  await waitFor(() => expect(pillSendingTo("Saved")).toBeInTheDocument());
});

it.each([{}])(
  "disables a nonmember channel composer and follows membership changes: %j",
  (destination) => {
    const h = mount(destination);
    const rows: readonly never[] = [];
    const listeners = new Set<() => void>();
    let list: ReturnType<RelaySession["channels"]["list"]> = {
      status: "ready",
      channels: [],
    };
    h.retarget({
      session: {
        ...h.session,
        channels: {
          window: () => ({
            channelId: "channel",
            status: "idle",
            rows,
            hasMore: true,
            loadingOlder: false,
            error: undefined,
          }),
          subscribeWindow: () => () => {},
          ensureList() {},
          ensure() {},
          loadOlder() {},
          list: () => list,
          get: () => ({ id: "channel", name: "Public", readOnly: true }),
          subscribeList: (listener) => {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
            };
          },
        } as RelaySession["channels"],
      },
    });
    expect(h.input()).toHaveAttribute("aria-disabled", "true");
    fireEvent.keyDown(h.input(), { key: "Enter" });
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(h.messages.reply).not.toHaveBeenCalled();
    act(() => {
      list = { status: "ready", channels: [{ id: "channel", name: "Joined" }] };
      for (const listener of listeners) listener();
    });
    expect(h.input()).not.toHaveAttribute("aria-disabled", "true");
    act(() => {
      list = { status: "ready", channels: [] };
      for (const listener of listeners) listener();
    });
    expect(h.input()).toHaveAttribute("aria-disabled", "true");
  },
);

it("keeps inline recipient identity and source stable through directory collision changes", async () => {
  const h = mount();
  const listeners = new Set<() => void>();
  let identities = [first, second];
  const provider = createAgentDirectory();
  const names = bindNames(
    {
      profiles: h.session.profiles,
      agentLibrary: {
        snapshot: () => ({ status: "ready", definitions: [], identities }),
        subscribe: (listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        refresh: async () => {},
        retain: () => () => {},
      },
    },
    { snapshot: () => [provider], subscribe: () => () => {} },
  );
  h.retarget({ session: { ...h.session, names } });
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(screen.getByRole("button", { name: "Second Honey" }));
  const chips = () => within(h.input()).getAllByRole("img");
  const labels = () => chips().map((chip) => chip.textContent);
  expect(labels()).toEqual(["@Honey · rcaj", "@Honey · 04hu"]);
  const source = h.input().value;
  act(() => {
    identities = [first, { ...second, name: "Renamed Honey" }];
    for (const notify of listeners) notify();
  });
  // Labels follow live facts; authored source and recipients do not change.
  expect(names.resolve(second.pubkey)).toBe("Renamed Honey");
  expect(labels()).toEqual(["@Honey", "@Renamed Honey"]);
  expect(h.input()).toHaveValue(source);
  act(() => {
    identities = [first, second];
    for (const notify of listeners) notify();
  });
  expect(names.lookup(first.pubkey)?.qualifier).toBeTruthy();
  expect(labels()).toEqual(["@Honey · rcaj", "@Honey · 04hu"]);
  h.input().setSelectionRange(7, 13);
  act(() => h.commands().insertText(""));
  // Removing a selected chip does not remove the other channel member from naming scope.
  expect(labels()).toEqual(["@Honey · rcaj"]);
  h.submit();
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
  h.unmount();
  names.dispose();
});

it.each([false, true])(
  "names a removed person outside an untyped channel without enrolling anyone (mixed native=%s)",
  async (mixed) => {
    const viewer = keypair(),
      relay = keypair();
    const scope = `https://relay.example.test:${viewer.pubkey}`;
    const native = localAgentsFixture([
      { ...localAgent, pubkey: second.pubkey, owner: viewer.pubkey },
    ]);
    let members = [viewer.pubkey, first.pubkey];
    let time = 1700000000;
    const sign = vi.fn(async (template: EventTemplate) =>
      signed(viewer, template),
    );
    const publish = vi.fn(async () => {});
    const readLibrary = vi.fn(async () => ({
      definitions: [],
      identities: [],
    }));
    const owner = createRelaySession(
      {
        viewer: viewer.pubkey,
        relayAuthor: relay.pubkey,
        scope: "https://relay.example.test",
        media: () => undefined,
        query: async (filters) =>
          filters.flatMap((filter) =>
            filter.kinds?.includes(39002)
              ? [roster(relay, "channel", members, time)]
              : filter.kinds?.includes(39000)
                ? [metadata(relay, "channel", "General")]
                : [],
          ),
        readAgentLibrary: readLibrary,
        writer: { kinds: [9, 9000], sign, publish },
      },
      { outboxStorage: { load: () => [], save() {} }, agentChoices: native },
    );
    const refresh = () =>
      owner.session.read(
        [
          { kinds: [39002], "#d": ["channel"], limit: 1 },
          { kinds: [39000], "#d": ["channel"], limit: 1 },
        ],
        { fresh: true },
      );
    await refresh();
    const h = mount({ session: owner.session, scope }, native);
    try {
      fireEvent.click(screen.getByRole("button", { name: "First Honey" }));
      if (mixed)
        fireEvent.click(screen.getByRole("button", { name: "Second Honey" }));
      const draft = h.input().value;
      members = [viewer.pubkey];
      time++;
      await act(refresh);
      // An untyped channel is an ordinary channel: a removed recipient is now
      // outside it, and the strip says so. This viewer can't add members, so
      // the agent is named there too. Nothing enrolls or sends meanwhile.
      expect(
        [
          ...outsideNotice().querySelectorAll<HTMLElement>(
            "[data-outside-person]",
          ),
        ].map((row) => row.dataset.outsidePerson),
      ).toEqual(mixed ? [first.pubkey, second.pubkey] : [first.pubkey]);
      expect(h.input()).toHaveValue(draft);
      expect(sign).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
      expect(readLibrary).not.toHaveBeenCalled();
    } finally {
      h.unmount();
      owner.dispose();
    }
  },
);

it("retargets within a thread without losing its draft and sends the selected parent", () => {
  const h = mount({ threadRootId: "root" });
  h.fill("keep this draft");
  const input = h.input();
  h.retarget({ threadRootId: "root", replyParentId: "parent" });
  expect(h.input()).toBe(input);
  expect(h.input()).toHaveValue("keep this draft");
  fireEvent.keyDown(h.input(), { key: "Enter" });
  expect(h.messages.reply).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "root",
    "keep this draft",
    [],
    [],
    "parent",
  );
});

it("toggles the whole draft spoiler with a collapsed caret and preserves selection/history", () => {
  const h = mount();
  h.fill("secret");
  act(() => h.input().toggleFormat("spoiler"));
  expect(h.input().querySelector("[data-spoiler]")).toHaveTextContent("secret");
  expect(h.input().selectionStart).toBe(6);
  expect(h.input().selectionEnd).toBe(6);
  act(() => h.input().undo(false));
  expect(h.input().querySelector("[data-spoiler]")).toBeNull();
  act(() => h.input().undo(true));
  h.submit();
  expect(h.messages.send).toHaveBeenCalledWith("channel", "||secret||", [], []);
});

const editableMessage = (
  overrides: Partial<ChannelMessage> = {},
): ChannelMessage => ({
  id: "c".repeat(64),
  channelId: "channel",
  authorId: first.pubkey,
  createdAt: 10,
  content: "Original message",
  replyCount: 0,
  participants: [],
  mentions: [],
  attachments: [],
  reactions: [],
  ...overrides,
});

it("edits in the same composer, cancels without persisting edit text, and restores draft undo history", () => {
  const h = mount({}, undefined, first.pubkey);
  h.setRows([editableMessage()]);
  h.fill("Unsent draft");
  h.fill("");
  const input = h.input();
  fireEvent.keyDown(input, { key: "ArrowUp" });
  expect(h.input()).toBe(input);
  expect(input).toHaveAccessibleName("Edit message");
  expect(input).toHaveValue("Original message");
  h.fill("Temporary edit");
  expect(readView("scope", "draft:channel", null)).toMatchObject({ text: "" });
  // Only this editor holds the edit, so it holds an automatic restart.
  expect(unsavedEditsHeld()).toBe(true);
  fireEvent.keyDown(input, { key: "Escape", keyCode: 27 });
  expect(input).toHaveValue("");
  expect(input).toHaveFocus();
  expect(unsavedEditsHeld()).toBe(false);
  fireEvent.keyDown(input, { key: "z", ctrlKey: true });
  expect(input).toHaveValue("Unsent draft");
  expect(h.messages.edit).not.toHaveBeenCalled();
});

it.each([
  { enabled: false, metaKey: false, eligible: true },
  { enabled: false, metaKey: true, eligible: true },
  { enabled: true, metaKey: false, eligible: true },
  { enabled: true, metaKey: false, eligible: false },
])(
  "uses the Up Arrow preference with a message list: %j",
  ({ enabled, metaKey, eligible }) => {
    setEditWithUpArrowPreference(enabled);
    const base = mount({}, undefined, first.pubkey);
    base.unmount();
    const row = editableMessage();
    let scope: ReturnType<typeof useMessageEditScope>;
    function Probe() {
      scope = useMessageEditScope();
      return null;
    }
    const list = document.createElement("ol");
    list.innerHTML =
      '<li data-message-id="older"><div data-layout="timeline">Older</div></li>' +
      '<li data-message-id="newest"><div data-layout="timeline">Newest</div></li>';
    document.body.append(list);
    const unregister = registerMessageList(list, {
      row: (id) => ({ id }) as ChannelMessage,
      newest: () => "newest",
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
      render(
        <MessageEditScope>
          <Probe />
          <MessageComposer
            session={base.session}
            scope="scope"
            channelId="channel"
            channelName="General"
            editMessages={eligible ? [row] : []}
          />
        </MessageEditScope>,
        { wrapper: ToastProvider },
      );
      if (scope) scope.list.current = list;
      const input = screen.getByRole("textbox");
      act(() => input.focus());
      fireEvent.keyDown(input, { key: "ArrowUp", metaKey });
      if (enabled || metaKey) {
        expect(input).toHaveFocus();
        expect(input).toHaveAccessibleName(
          eligible ? "Edit message" : "Message #General",
        );
        expect(input).toHaveValue(eligible ? row.content : "");
        return;
      }
      expect(
        list.querySelector('[data-message-id="newest"] > div'),
      ).toHaveFocus();
      expect(input).not.toHaveAccessibleName("Edit message");
      // Without a connected list, Up keeps editing the last own message.
      list.remove();
      act(() => input.focus());
      fireEvent.keyDown(input, { key: "ArrowUp" });
      expect(input).toHaveAccessibleName("Edit message");
    } finally {
      unregister();
      list.remove();
    }
  },
);

it.each(["cancel", "submitted"])(
  "restores rich draft history and mention provenance after an edit is %s",
  async (finish) => {
    const h = mount({}, undefined, first.pubkey);
    h.setRows([editableMessage()]);
    act(() => h.commands().insertMention(second));
    act(() => {
      h.input().setSelectionRange(0, 6);
      h.input().toggleFormat("bold");
    });
    const formatted = h.input().innerHTML;
    h.fill("");
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    // The temporary editor must not inherit the unsent draft's undo stack.
    act(() => h.input().undo(false));
    expect(h.input()).toHaveValue("Original message");
    h.fill("Temporary edit");
    if (finish === "cancel") fireEvent.keyDown(h.input(), { key: "Escape" });
    else {
      h.submit();
      await waitFor(() =>
        expect(screen.queryByText("Editing message")).not.toBeInTheDocument(),
      );
    }
    act(() => h.input().undo(false));
    expect(h.input().innerHTML).toBe(formatted);
    expect(
      screen.getByRole("region", { name: "Explicit mentions" }),
    ).toBeVisible();
    h.submit();
    expect(h.messages.send).toHaveBeenCalledWith(
      "channel",
      "**@Honey** ",
      [second.pubkey],
      [],
    );
  },
);

it.each([["bold", "**Revised**"]] as const)(
  "serializes %s formatting when saving an edit",
  (format, markdown) => {
    const h = mount({}, undefined, first.pubkey);
    h.setRows([editableMessage()]);
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    h.fill("Revised");
    act(() => {
      h.input().setSelectionRange(0, 7);
      h.input().toggleFormat(format);
    });
    h.submit();
    expect(h.messages.edit).toHaveBeenCalledExactlyOnceWith(
      "c".repeat(64),
      markdown,
      "c".repeat(64),
    );
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(readView("scope", "draft:channel", "")).toBe("");
  },
);

it("continues a list while editing and saves through Save changes", async () => {
  const h = mount({}, undefined, first.pubkey);
  h.setRows([editableMessage()]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  h.fill("Revised");
  act(() => {
    h.input().setSelectionRange(7, 7);
    h.input().toggleFormat("bullet_list");
  });
  await h.user.keyboard("{Enter}Added");
  expect(h.input().querySelectorAll("ul > li")).toHaveLength(2);
  expect(h.messages.edit).not.toHaveBeenCalled();
  await h.user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(h.messages.edit).toHaveBeenCalledExactlyOnceWith(
    "c".repeat(64),
    "- Revised\n- Added",
    "c".repeat(64),
  );
});

it.each(["bullet_list", "ordered_list", "code_block"] as const)(
  "does not save a whitespace-only %s edit through Enter",
  (format) => {
    const h = mount({}, undefined, first.pubkey);
    h.setRows([editableMessage()]);
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    h.fill(" ");
    act(() => h.input().toggleFormat(format));
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.keyDown(h.input(), { key: "Enter", keyCode: 13 });
    expect(h.messages.edit).not.toHaveBeenCalled();
    expect(screen.getByText("Editing message")).toBeVisible();
  },
);

it("saves an edited fenced message on Enter instead of opening a block from its closing fence", () => {
  const h = mount({}, undefined, first.pubkey);
  h.setRows([editableMessage({ content: "```js\ncode\n```" })]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).toHaveValue("```js\ncode\n```");
  act(() => {
    h.input().setSelectionRange(10, 10);
    h.input().insertText("!");
    const end = h.input().value.length;
    h.input().setSelectionRange(end, end);
  });
  fireEvent.keyDown(h.input(), { key: "Enter", keyCode: 13 });
  expect(h.input().querySelector("pre")).toBeNull();
  expect(h.messages.edit).toHaveBeenCalledExactlyOnceWith(
    "c".repeat(64),
    "```js\ncode!\n```",
    "c".repeat(64),
  );
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("saves only once and restores the new-message composer without waiting for delivery", async () => {
  const h = mount({}, undefined, first.pubkey);
  const row = editableMessage();
  h.setRows([row]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  h.fill("Revised message");
  act(() => {
    h.submit();
    h.submit();
  });
  expect(h.messages.edit).toHaveBeenCalledExactlyOnceWith(
    row.id,
    "Revised message",
    row.id,
  );
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(h.input()).toHaveAttribute("contenteditable", "false");
  expect(screen.getByRole("button", { name: "Close edit" })).toBeDisabled();
  // The row shows the edit already; the editor closes a frame later.
  await waitFor(() =>
    expect(screen.queryByText("Editing message")).not.toBeInTheDocument(),
  );
  expect(h.input()).toHaveValue("");
  expect(h.input()).toHaveFocus();
  expect(h.onSend).not.toHaveBeenCalled();
});

it.each(["failed", "unknown"] as const)(
  "keeps a %s edit and retries the same operation, not a new message",
  async (delivery) => {
    const h = mount({}, undefined, first.pubkey);
    h.setRows([editableMessage()]);
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    h.fill("Revised");
    h.submit();
    // A failure before the editor closes keeps it open with Retry.
    h.setDelivery(delivery);
    expect(h.input()).toHaveValue("Revised");
    expect(h.input()).toHaveAttribute("contenteditable", "false");
    fireEvent.click(screen.getByRole("button", { name: "Retry edit" }));
    expect(h.session.outbox?.retry).toHaveBeenCalledExactlyOnceWith("edit-id");
    expect(h.messages.edit).toHaveBeenCalledTimes(1);
    h.setDelivery("seen");
    await waitFor(() => expect(h.input()).toHaveValue(""));
  },
);

it.each(["changed", "deleted"])(
  "preserves text and refuses to overwrite a %s target",
  (state) => {
    const h = mount({}, undefined, first.pubkey);
    const row = editableMessage();
    h.setRows([row]);
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    h.fill("My changes");
    h.setRows(
      state === "deleted"
        ? []
        : [{ ...row, content: "Another client edited this" }],
    );
    h.submit();
    expect(screen.getByRole("alert")).toHaveTextContent(
      state === "deleted"
        ? "no longer available"
        : "changed while you were editing",
    );
    expect(h.input()).toHaveValue("My changes");
    expect(h.messages.edit).not.toHaveBeenCalled();
  },
);

it("keeps edit errors visible when saved Solo choices cannot be read", async () => {
  const storage = vi
    .spyOn(modelStorage, "transactModelPicks")
    .mockRejectedValue(new Error("IDB unavailable"));
  onTestFinished(() => storage.mockRestore());
  const h = mount({ ownSoloConversation: true }, undefined, first.pubkey);
  expect(
    await screen.findByText(/Could not read saved model and effort/),
  ).toBeVisible();
  const row = editableMessage();
  h.setRows([row]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  h.fill("My changes");
  h.setRows([{ ...row, content: "Another client edited this" }]);
  expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  h.submit();
  expect(
    screen.getByText(/This message changed while you were editing/),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Retry saved choices" }),
  ).toBeEnabled();
  expect(h.input()).toHaveValue("My changes");
  expect(h.messages.edit).not.toHaveBeenCalled();
});

it.each([false, true])(
  "does not publish blank or unchanged content and preserves attachment source (mention: %s)",
  (mention) => {
    const h = mount({}, undefined, first.pubkey);
    h.setProfiles(
      new Map([[second.pubkey, { id: second.pubkey, name: "Honey" }]]),
    );
    const caption = mention ? "@Honey Caption" : "Caption";
    const sourceContent = `${caption}\n\n[report.pdf](https://files.test/report.pdf)`;
    h.setRows([
      editableMessage({
        content: caption,
        sourceContent,
        mentions: mention ? [second.pubkey] : [],
      }),
    ]);
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    const seed = h.input().value;
    expect(seed).toBe(
      mention
        ? sourceContent.replace(
            "@Honey",
            `[@Honey](${profileTarget(second.pubkey)})`,
          )
        : sourceContent,
    );
    h.fill(" ");
    h.submit();
    expect(screen.getByText("Editing message")).toBeVisible();
    h.fill(seed);
    fireEvent.keyDown(h.input(), { key: "Enter", keyCode: 13 });
    expect(screen.queryByText("Editing message")).not.toBeInTheDocument();
    expect(h.input()).toHaveValue("");
    expect(h.messages.edit).not.toHaveBeenCalled();
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it.each(["changed", "deleted"])(
  "keeps an unchanged mention edit open when the target is %s",
  (state) => {
    const h = mount({}, undefined, first.pubkey);
    h.setProfiles(
      new Map([[second.pubkey, { id: second.pubkey, name: "Honey" }]]),
    );
    const row = editableMessage({
      content: "@Honey hello",
      mentions: [second.pubkey],
    });
    h.setRows([row]);
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    const seed = h.input().value;
    h.setRows(
      state === "deleted"
        ? []
        : [{ ...row, content: "Another client edited this" }],
    );
    h.submit();
    expect(screen.getByRole("alert")).toHaveTextContent(
      state === "deleted"
        ? "no longer available"
        : "changed while you were editing",
    );
    expect(screen.getByText("Editing message")).toBeVisible();
    expect(h.input()).toHaveValue(seed);
    expect(h.messages.edit).not.toHaveBeenCalled();
  },
);

it.each([
  { shiftKey: true },
  { altKey: true },
  { ctrlKey: true },
  { repeat: true },
  { isComposing: true },
  { keyCode: 229 },
])("does not take over modified/repeated/composing ArrowUp: %j", (keys) => {
  setEditWithUpArrowPreference(true);
  const h = mount({}, undefined, first.pubkey);
  h.setRows([editableMessage()]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp", ...keys });
  expect(h.input()).toHaveValue("");
  expect(screen.queryByText("Editing message")).not.toBeInTheDocument();
});

it("does not replace a nonempty draft and confines channel/thread targets to their owner", () => {
  setEditWithUpArrowPreference(true);
  const h = mount({}, undefined, first.pubkey);
  const channelRow = editableMessage();
  const reply = editableMessage({
    id: "d".repeat(64),
    content: "Thread reply",
    threadRootId: channelRow.id,
  });
  h.setRows([channelRow, reply]);
  h.fill("Draft");
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).toHaveValue("Draft");
  h.fill("");
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).toHaveValue(channelRow.content);
  h.retarget({
    threadRootId: channelRow.id,
    editMessages: [channelRow, reply],
  });
  expect(h.input()).toHaveValue("");
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).toHaveValue(reply.content);
  h.fill("Unsubmitted edit");
  h.retarget({ channelId: "other", threadRootId: "another", editMessages: [] });
  expect(h.input()).toHaveValue("");
  expect(h.messages.edit).not.toHaveBeenCalled();
});

describe.each([true])(
  "empty rich drafts with Up Arrow editing enabled: %s",
  (enabled) => {
    it.each(["code_block", "bullet_list", "blockquote"] as const)(
      "preserves an empty-looking rich %s draft on Up Arrow",
      (format) => {
        setEditWithUpArrowPreference(enabled);
        const h = mount({}, undefined, first.pubkey);
        h.setRows([editableMessage()]);
        act(() => h.input().toggleFormat(format));
        expect(h.input()).toHaveValue("");
        for (const metaKey of [false, true]) {
          fireEvent.keyDown(h.input(), { key: "ArrowUp", metaKey });
          expect(screen.queryByText("Editing message")).not.toBeInTheDocument();
        }
      },
    );
  },
);

it.each([false, true])(
  "renders preserved mention links as chips when editing (already edited: %s)",
  (edited) => {
    const h = mount({}, undefined, first.pubkey);
    h.setProfiles(
      new Map([[second.pubkey, { id: second.pubkey, name: "Honey" }]]),
    );
    const link = `[@Honey](${profileTarget(second.pubkey)})`;
    const content = `${edited ? link : "@Honey"} whats your name`;
    h.setRows([
      editableMessage({
        content,
        mentions: [second.pubkey],
        ...(edited ? { edited: true as const } : {}),
      }),
    ]);
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    expect(h.input()).toHaveTextContent("Honey whats your name");
    expect(h.input().textContent).not.toContain("nostr:");
    expect(h.input().value).toBe(`${link} whats your name`);
    expect(
      screen.queryByRole("region", { name: "Explicit mentions" }),
    ).not.toBeInTheDocument();
    act(() => h.commands().insertText("?"));
    h.submit();
    expect(h.messages.edit).toHaveBeenCalledWith(
      "c".repeat(64),
      `${link} whats your name?`,
      "c".repeat(64),
    );
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it.each([
  (link: string) => `\`${link}\``,
  (link: string) => `\`\`\`\n${link}\n\`\`\``,
  () => "[@Honey](nostr:npub1invalid)",
])("keeps literal or unbound edit text unchanged", (source) => {
  const h = mount({}, undefined, first.pubkey);
  const content = source(`[@Honey](${profileTarget(second.pubkey)})`);
  h.setRows([editableMessage({ content })]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input().textContent).toBe(content);
  expect(h.input().querySelector(".inline-chip")).toBeNull();
});

it("inserts readable literal mention links without new notification recipients during edits", () => {
  const h = mount({}, undefined, first.pubkey);
  h.setRows([editableMessage()]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  const target = profileTarget(second.pubkey);
  const names = [
    "Bee [x]",
    "A *B*",
    "A `B`",
    "A &amp; B",
    "Sam\n[Details](https://example.test/)",
  ];
  act(() => {
    h.commands().insertMention(second);
  });
  act(() => {
    h.commands().insertMentions(
      names.map((name, index) => ({ pubkey: `${index}`.repeat(64), name })),
    );
  });
  const labels = ["@Honey", ...names.map((name) => `@${name}`)].map((label) =>
    label.replace(/[\r\n]+/g, " "),
  );
  // Each selection stays one literal label on its own exact identity link.
  const readable = (body: string) => {
    expect(h.input().textContent).toBe(`Original message${labels.join(" ")} `);
    expect(h.input().querySelectorAll(".inline-chip")).toHaveLength(6);
    type Node = {
      type: string;
      url?: string;
      value?: string;
      children?: Node[];
    };
    const text = (node: Node): string =>
      node.value ?? node.children?.map(text).join("") ?? "";
    const links: { url: string | undefined; label: string }[] = [];
    const visit = (node: Node) => {
      if (node.type === "link")
        links.push({ url: node.url, label: text(node) });
      node.children?.forEach(visit);
    };
    visit(fromMarkdown(body));
    expect(links).toEqual([
      { url: target, label: "@Honey" },
      ...labels.slice(1).map((label, index) => ({
        url: profileTarget(`${index}`.repeat(64)),
        label,
      })),
    ]);
  };
  readable(h.input().value);
  expect(
    screen.queryByRole("region", { name: "Explicit mentions" }),
  ).not.toBeInTheDocument();
  h.submit();
  expect(h.messages.edit).toHaveBeenCalledOnce();
  const saved = h.messages.edit.mock.calls[0]?.[1] as string;
  expect(saved).toBe(h.input().value);
  expect(saved).not.toContain("\n");
  readable(saved);
  expect(h.messages.send).not.toHaveBeenCalled();
  // Reopening the saved edit keeps the same readable identity links.
  h.setRows([editableMessage({ content: saved, edited: true })]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input().value).toBe(saved);
  readable(saved);
});

const pasteText = (input: ComposerInputElement, text: string, html = "") =>
  act(() => {
    input.focus();
    fireEvent.paste(input, {
      clipboardData: {
        items: [],
        getData: (type: string) =>
          type === "text/plain" ? text : type === "text/html" ? html : "",
      },
    });
  });

it("notifies a pasted identity link for a member under their current name, not an unknown key", () => {
  const h = mount();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey Bee" }]]));
  const eve = `[@Eve](${profileTarget("e".repeat(64))})`;
  pasteText(
    h.input(),
    `Ask [@Honey](${profileTarget(first.pubkey)}) and ${eve} `,
  );
  expect(h.input()).toHaveValue(`Ask @Honey Bee and ${eve} `);
  expect(
    within(
      screen.getByRole("region", { name: "Explicit mentions" }),
    ).getAllByRole("button"),
  ).toHaveLength(1);
  h.submit();
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    `Ask @Honey Bee and ${eve} `,
    [first.pubkey],
    [],
  );
});

it("turns pasted release-note handles into member mentions, with one undo step", async () => {
  const h = mount();
  h.setProfiles(
    new Map([
      [
        first.pubkey,
        {
          name: "Honey Bee",
          verified: {
            username: "honey",
            fullName: "Honey Bee",
            displayName: "Honey Bee",
            issuerLabel: "Example",
            verifiedAt: 1,
            status: "checked",
            multipleIssuers: false,
          },
        },
      ],
      [second.pubkey, { name: "Robin" }],
    ]),
  );
  const text =
    "**Changes**\n+++ [abc123](https://example.com/commit/abc123) Fix search @honey (Tuesday)\n+++ Fix layout @Robin\nAgain @honey; unknown @nobody\n`@Robin` user@Robin.test https://example.com/@Robin example.com/search?authors=(@Robin)\n> @Robin";
  pasteText(h.input(), text);
  await waitFor(() => expect(h.input().value).toContain("@Honey Bee"));
  const promoted = text.replaceAll("@honey", "@Honey Bee");
  expect(h.input()).toHaveValue(promoted);
  expect(h.input().querySelectorAll(".inline-chip")).toHaveLength(3);
  act(() => h.input().undo(false));
  expect(h.input()).toHaveValue("");
  act(() => h.input().undo(true));
  await waitFor(() => expect(h.input()).toHaveValue(promoted));
  expect(h.input().selectionStart).toBe(promoted.length);
  expect(h.input().selectionEnd).toBe(promoted.length);
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  const sent = h.messages.send.mock.calls[0];
  expect(sent?.[1]).toBe(promoted);
  expect(new Set(sent?.[2])).toEqual(new Set([first.pubkey, second.pubkey]));
});

it.each(["namesake", "missing profile", "outside"])(
  "does not guess a pasted handle with %s evidence",
  async (reason) => {
    const h = mount();
    const profiles = new Map<string, Profile>([
      [first.pubkey, { name: "Honey" }],
    ]);
    if (reason !== "missing profile")
      profiles.set(second.pubkey, {
        name: reason === "namesake" ? "Honey" : "Robin",
      });
    if (reason === "outside") profiles.set("e".repeat(64), { name: "Outside" });
    h.setProfiles(profiles);
    const text = reason === "outside" ? "Hi @Outside" : "Hi @Honey";
    pasteText(h.input(), text);
    await act(async () => {});
    expect(h.input()).toHaveValue(text);
    h.submit();
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
  },
);

it.each(["resolved", "unknown", "member left"])(
  "waits for pasted member names before sending (%s)",
  async (outcome) => {
    const h = mount();
    const lookup = deferred<void>();
    vi.mocked(h.session.profiles.ensure).mockReturnValue(lookup.promise);
    pasteText(h.input(), "Hi @Honey");
    try {
      h.submit();
      expect(h.messages.send).not.toHaveBeenCalled();
      h.setProfiles(
        new Map([
          [first.pubkey, { name: outcome === "unknown" ? "Other" : "Honey" }],
          [second.pubkey, { name: "Robin" }],
        ]),
      );
      if (outcome === "member left") {
        const list = h.session.channels.list();
        vi.spyOn(h.session.channels, "list").mockReturnValue({
          ...list,
          channels: list.channels.map((channel) => ({
            ...channel,
            members: (channel.members ?? []).filter(
              (key) => key !== first.pubkey,
            ),
          })),
        });
      }
    } finally {
      await act(async () => lookup.resolve());
    }
    if (outcome === "resolved") {
      await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
      expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
    } else {
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "@Honey could not be confirmed",
      );
      expect(h.messages.send).not.toHaveBeenCalled();
      expect(h.input()).toHaveValue("Hi @Honey");
      h.submit();
      await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
      expect(h.messages.send.mock.calls[0]?.[1]).toBe("Hi @Honey");
      expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
    }
  },
);

it.each(["namesake", "no verified alias"])(
  "waits for verified aliases before resolving pasted handles (%s)",
  async (outcome) => {
    const h = mount();
    let checked: ReadonlySet<string> = new Set();
    h.session.profiles.verifiedAuthority = () => ({
      pubkey: "f".repeat(64),
      multipleIssuers: false,
    });
    h.session.profiles.verifiedChecked = () => checked;
    h.session.profiles.verifiedEvidence = () => ({
      authority: h.session.profiles.verifiedAuthority?.(),
      checked,
    });
    const profiles = new Map<string, Profile>([
      [first.pubkey, { name: "Honey" }],
      [second.pubkey, { name: "Robin" }],
    ]);
    h.setProfiles(profiles);
    pasteText(h.input(), "Hi @Honey");
    await act(async () => {});
    expect(
      within(h.input()).getByRole("img", { name: "Resolving mention Honey" }),
    ).toBeInTheDocument();
    h.submit();
    expect(h.messages.send).not.toHaveBeenCalled();
    checked = new Set([first.pubkey, second.pubkey]);
    if (outcome === "namesake")
      profiles.set(second.pubkey, {
        name: "Robin",
        verified: {
          username: "honey",
          displayName: "Robin",
          issuerLabel: "Example",
          verifiedAt: 1,
          status: "checked",
          multipleIssuers: false,
        },
      });
    h.setProfiles(new Map(profiles));
    if (outcome === "namesake") {
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "@Honey could not be confirmed",
      );
      expect(h.messages.send).not.toHaveBeenCalled();
      h.submit();
    }
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual(
      outcome === "namesake" ? [] : [first.pubkey],
    );
  },
);

it.each(["completion"])(
  "keeps pasted handles literal when verified-read %s evidence is unavailable",
  async () => {
    const h = mount();
    h.session.profiles.verifiedAuthority = () => ({
      pubkey: "f".repeat(64),
      multipleIssuers: false,
    });
    delete h.session.profiles.verifiedEvidence;
    h.setProfiles(
      new Map([
        [first.pubkey, { name: "Honey" }],
        [second.pubkey, { name: "Robin" }],
      ]),
    );
    pasteText(h.input(), "Hi @Honey");
    await act(async () => {});
    h.submit();
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
  },
);

it.each(["member joins", "alias changes"])(
  "rechecks pasted handles after undo and redo (%s)",
  async (change) => {
    const h = mount();
    const lookup = deferred<void>();
    vi.mocked(h.session.profiles.ensure).mockReturnValueOnce(lookup.promise);
    const profiles = new Map<string, Profile>([
      [first.pubkey, { name: "Honey" }],
      [second.pubkey, { name: "Robin" }],
    ]);
    h.setProfiles(profiles);
    pasteText(h.input(), "Hi @Honey");
    act(() => h.input().undo(false));
    await act(async () => lookup.resolve());
    if (change === "member joins") {
      const newcomer = "e".repeat(64);
      const list = h.session.channels.list();
      vi.spyOn(h.session.channels, "list").mockReturnValue({
        ...list,
        channels: list.channels.map((channel) => ({
          ...channel,
          members: [...(channel.members ?? []), newcomer],
        })),
      });
      profiles.set(newcomer, { name: "Honey" });
    } else profiles.set(second.pubkey, { name: "Honey" });
    h.setProfiles(new Map(profiles));
    act(() => h.input().undo(true));
    await waitFor(() =>
      expect(
        within(h.input()).queryByRole("img", { name: /^Resolving mention / }),
      ).toBeNull(),
    );
    h.submit();
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(h.messages.send.mock.calls[0]?.[1]).toBe("Hi @Honey");
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
  },
);

it.each([
  "code",
  "pre",
  "blockquote",
  "a",
  "unaligned flavors",
  "partial handle",
  "removed code",
])("keeps external clipboard %s handles literal", async (tag) => {
  const h = mount();
  h.setProfiles(
    new Map([
      [
        first.pubkey,
        { name: tag === "partial handle" ? "release-owner" : "Honey" },
      ],
      [second.pubkey, { name: "Robin" }],
    ]),
  );
  const examples: Record<string, [string, string]> = {
    "unaligned flavors": ["Label\n@Honey", "<blockquote>Label</blockquote>"],
    "partial handle": ["Ask @release-owner", "Ask <code>@release</code>-owner"],
    "removed code": ["Ask @Honey", "Ask <button><code>@Honey</code></button>"],
  };
  const [plain, html] = examples[tag] ?? [
    "Hi @Honey",
    `Hi <${tag}>@Honey</${tag}>`,
  ];
  pasteText(h.input(), plain, html);
  await act(async () => {});
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.[1]).toBe(plain);
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
});

it.each([
  [
    "a quote containing a matching email fragment",
    "support@example.com\n\nAsk @Example",
    "<blockquote>support@example.com</blockquote><p>Ask @Example</p>",
    "Example",
    "support@example.com\n\nAsk @Example",
  ],
  [
    "an emoji image and a link",
    "Ship 🚀 guide Ask @Honey",
    'Ship <img data-stringify-type="emoji" alt="🚀"> <a href="https://example.com">guide</a> Ask @Honey',
    "Honey",
    "Ship 🚀 [guide](https://example.com/) Ask @Honey",
  ],
  [
    "a Slack emoji shortcode and a link",
    "Ship :rocket: guide Ask @Honey",
    'Ship <img alt="🚀" data-stringify-emoji=":rocket:"> <a href="https://example.com">guide</a> Ask @Honey',
    "Honey",
    "Ship :rocket: [guide](https://example.com/) Ask @Honey",
  ],
])(
  "resolves a pasted prose handle beside %s",
  async (_context, plain, html, name, sent) => {
    const h = mount();
    h.setProfiles(
      new Map([
        [first.pubkey, { name }],
        [second.pubkey, { name: "Robin" }],
      ]),
    );
    pasteText(h.input(), plain, html);
    h.submit();
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(h.messages.send.mock.calls[0]?.[1]).toBe(sent);
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
  },
);

it.each(["@Robin @unknown", "@unknown @Robin @Honey"])(
  "applies the pasted recipient cap after resolving %s",
  async (text) => {
    const h = mount();
    h.setProfiles(
      new Map([
        [first.pubkey, { name: "Honey" }],
        [second.pubkey, { name: "Robin" }],
      ]),
    );
    act(() => {
      for (let i = 0; i < 31; i++) h.commands().insertMention(first);
    });
    pasteText(h.input(), text);
    await waitFor(() =>
      expect(
        within(h.input()).queryByRole("img", { name: /^Resolving mention / }),
      ).toBeNull(),
    );
    expect(h.input().querySelectorAll(".inline-chip")).toHaveLength(32);
    h.submit();
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(new Set(h.messages.send.mock.calls[0]?.[2])).toEqual(
      new Set([first.pubkey, second.pubkey]),
    );
  },
);

for (const channelType of ["stream"] as const)
  it(`offers a pasted nonmember with a known profile like the picker in ${channelType}`, async () => {
    const h = mount();
    const list = {
      status: "ready",
      channels: [{ id: "channel", channelType, members: ["d".repeat(64)] }],
    };
    Object.assign(h.session, {
      viewer: "d".repeat(64),
      channels: { list: () => list, subscribeList: () => () => {} },
      memberAdditions: { add: vi.fn() },
    });
    h.setProfiles(new Map([[first.pubkey, { name: "Honey Bee" }]]));
    // The pasted label never names the recipient; an uncached key stays display-only.
    const eve = `[@Eve](${profileTarget("e".repeat(64))})`;
    pasteText(
      h.input(),
      `Ask [@Jane](${profileTarget(first.pubkey)}) and ${eve} `,
    );
    expect(h.input()).toHaveValue(`Ask @Honey Bee and ${eve} `);
    expect(
      within(
        screen.getByRole("region", { name: "Explicit mentions" }),
      ).getAllByRole("button"),
    ).toHaveLength(1);
    expect(outsideNotice()).toHaveTextContent(
      "Honey Bee isn't in this channel and won't be notified.",
    );
    fireEvent.submit(screen.getByRole("form"));
    await act(async () => {});
    expect(h.messages.send).toHaveBeenCalledOnce();
    expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
      "channel",
      `Ask @Honey Bee and ${eve} `,
      [],
    ]);
    expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([first.pubkey]);
  });

it("keeps pasted identity links display-only during edits", () => {
  const h = mount({}, undefined, first.pubkey);
  h.setRows([editableMessage()]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  const link = `[@Honey](${profileTarget(second.pubkey)})`;
  pasteText(h.input(), ` ${link} `);
  expect(h.input()).toHaveValue(`Original message ${link} `);
  expect(
    screen.queryByRole("region", { name: "Explicit mentions" }),
  ).not.toBeInTheDocument();
  h.submit();
  expect(h.messages.edit).toHaveBeenCalledExactlyOnceWith(
    "c".repeat(64),
    `Original message ${link} `,
    "c".repeat(64),
  );
});

it.each([
  { authorId: second.pubkey },
  { agentEnvelope: true as const },
  { diff: { filePath: "a.ts", truncated: false } },
  {
    membership: {
      type: "member_joined" as const,
      actor: first.pubkey,
      target: second.pubkey,
    },
  },
  { delivery: "sending" as const },
])("skips a newer ineligible row: %j", (overrides) => {
  const h = mount({}, undefined, first.pubkey);
  h.setRows([
    editableMessage(),
    editableMessage({
      ...overrides,
      id: "d".repeat(64),
      content: "Ineligible",
    }),
  ]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).toHaveValue("Original message");
});

it("does not start editing without a viewer or edit capability", () => {
  const h = mount();
  h.setRows([editableMessage()]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).toHaveValue("");
  const outbox = h.session.outbox;
  if (!outbox) throw new Error("Missing fixture outbox");
  h.retarget({
    session: {
      ...h.session,
      viewer: first.pubkey,
      outbox: { ...outbox, supports: (kind) => kind === 9 },
    },
  });
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).toHaveValue("");
});

it("does not reopen a target with an unresolved edit after closing it", () => {
  const h = mount({}, undefined, first.pubkey);
  h.setRows([editableMessage()]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  h.fill("Waiting for delivery");
  h.submit();
  h.setDelivery("unknown");
  fireEvent.click(screen.getByRole("button", { name: "Close edit" }));
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).toHaveValue("");
  expect(screen.queryByText("Editing message")).not.toBeInTheDocument();
});

it("keeps the draft but blocks new messages while archived, then re-enables it on restore", async () => {
  const h = mount();
  let channel: ChannelSummary = { id: "channel", name: "General" };
  let list = { status: "ready" as const, channels: [channel] };
  const listeners = new Set<() => void>();
  h.retarget({
    session: {
      ...h.session,
      channels: {
        ...h.session.channels,
        get: () => channel,
        list: () => list,
        subscribeList: (listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      },
    },
  });
  h.fill("Draft survives archive");
  const archive = (archived: true | undefined) =>
    act(() => {
      channel = {
        id: "channel",
        name: "General",
        ...(archived ? { archived } : {}),
      };
      list = { ...list, channels: [channel] };
      for (const listener of listeners) listener();
    });
  archive(true);
  expect(h.input()).toHaveAttribute("aria-disabled", "true");
  expect(h.input()).toHaveValue("Draft survives archive");
  expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  h.submit();
  expect(h.messages.send).not.toHaveBeenCalled();
  archive(undefined);
  expect(h.input()).not.toHaveAttribute("aria-disabled", "true");
  expect(h.input()).toHaveValue("Draft survives archive");
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
});

it.each(["archived", "readOnly"] as const)(
  "blocks edit entry and save when channel becomes %s",
  (flag) => {
    const h = mount({}, undefined, first.pubkey);
    h.setRows([editableMessage()]);
    let channel = {
      id: "channel",
      name: "General",
      members: [first.pubkey],
      [flag]: true,
    };
    let list = { status: "ready" as const, channels: [channel] };
    const listeners = new Set<() => void>();
    h.retarget({
      session: {
        ...h.session,
        channels: {
          ...h.session.channels,
          get: () => channel,
          list: () => list,
          subscribeList: (listener) => {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
            };
          },
        },
      },
    });
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    expect(h.input()).toHaveValue("");
    act(() => {
      channel = { ...channel, [flag]: false };
      list = { ...list, channels: [channel] };
      for (const listener of listeners) listener();
    });
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    h.fill("Changes");
    act(() => {
      channel = { ...channel, [flag]: true };
      list = { ...list, channels: [channel] };
      for (const listener of listeners) listener();
    });
    h.submit();
    expect(h.messages.edit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.keyDown(h.input(), { key: "Escape" });
    expect(h.input()).toHaveValue("");
  },
);

it("uses the full channel choice set for one selected chip and follows membership and policy changes", () => {
  const h = mount();
  const profiles = new Map([
    [first.pubkey, { name: "Honey" }],
    [second.pubkey, { name: "Honey", isAgent: true as const }],
  ]);
  let list = {
    status: "ready" as const,
    channels: [
      {
        id: "channel",
        name: "General",
        members: [first.pubkey, second.pubkey],
      },
    ],
  };
  const listeners = new Set<() => void>();
  let policyChanged = () => {};
  let providers = [createAgentDirectory()];
  const session = {
    ...h.session,
    profiles: { ...h.session.profiles, snapshot: () => profiles },
    channels: {
      ...h.session.channels,
      list: () => list,
      subscribeList: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  };
  const names = bindNames(session, {
    snapshot: () => providers,
    subscribe: (listener) => {
      policyChanged = listener;
      return () => {};
    },
  });
  h.retarget({ session: { ...session, names } });
  act(() => h.commands().insertMention(second));
  const label = () => within(h.input()).getByRole("img").textContent;
  expect(label()).toBe("@Honey (agent)");
  const source = h.input().value;
  act(() => {
    list = {
      ...list,
      channels: [{ id: "channel", name: "General", members: [second.pubkey] }],
    };
    for (const notify of listeners) notify();
  });
  expect(label()).toBe("@Honey");
  act(() => {
    providers = [
      {
        ...createAgentDirectory(),
        scope: () => () => ({ name: "Alternative" }),
      },
    ];
    policyChanged();
  });
  expect(label()).toBe("@Alternative");
  act(() => {
    providers = [];
    policyChanged();
  });
  expect(label()).toBe("@Honey");
  expect(h.input()).toHaveValue(source);
  h.submit();
  expect(h.messages.send).toHaveBeenCalledWith(
    "channel",
    source,
    [second.pubkey],
    [],
  );
  h.unmount();
  names.dispose();
});

it("sends someone outside a DM as a reference without asking", async () => {
  const h = mount();
  const add = vi.fn();
  const list = {
    status: "ready",
    channels: [
      {
        id: "channel",
        channelType: "dm",
        members: ["d".repeat(64), second.pubkey],
        participants: [second.pubkey],
      },
    ],
  };
  Object.assign(h.session, {
    channels: { list: () => list, subscribeList: () => () => {} },
    memberAdditions: { add },
    // A writer that could add members still cannot add anyone to a DM.
    outbox: { ...h.session.outbox, supports: () => true },
  });
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertMention(second);
  });
  // The draft already says who is only named: a muted chip and a notice with
  // nothing to decide. The member's chip is not muted.
  expect(
    within(h.input()).getByRole("img", {
      name: /^Person Honey, .*not in this DM, won't be notified$/,
    }),
  ).toBeInTheDocument();
  expect(
    within(h.input()).getAllByRole("img", { name: /won't be notified/ }),
  ).toHaveLength(1);
  const notice = screen.getByRole("status", { name: "People outside this DM" });
  expect(notice).toHaveTextContent(
    `${first.name} isn't in this DM and won't be notified.`,
  );
  expect(within(notice).queryByRole("switch")).toBeNull();
  fireEvent.submit(screen.getByRole("form"));
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(h.messages.send).toHaveBeenCalledOnce();
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([second.pubkey]);
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([first.pubkey]);
  expect(add).not.toHaveBeenCalled();
});

function mountGrowableDm(
  members: string[],
  directMessages: object,
  agentsInPlace = true,
  control?: LocalAgents,
) {
  const h = mount(
    control ? { scope: `https://relay.example.test:${"d".repeat(64)}` } : {},
    control,
  );
  const memberAdd = vi.fn();
  const list = {
    status: "ready",
    channels: [{ id: "channel", channelType: "dm", members }],
  };
  Object.assign(h.session, {
    viewer: "d".repeat(64),
    channels: { list: () => list, subscribeList: () => () => {} },
    memberAdditions: { add: memberAdd },
    outbox: { ...h.session.outbox, supports: () => true },
    directMessages: { available: true, agentsInPlace, ...directMessages },
  });
  return { ...h, memberAdd };
}

const dmStrip = () =>
  screen.getByRole("group", { name: "Agents outside this DM" });

it("gives an agent tagged in a DM a switch, never a person, and adds the agent once before sending", async () => {
  const add = vi.fn(async () => "channel");
  const person = { pubkey: "c".repeat(64), name: "Sam" };
  const h = mountGrowableDm(["d".repeat(64), second.pubkey], { add });
  // Insert unflagged mentions before their profiles load so the switch must
  // appear reactively when isAgent arrives, without another edit.
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertMention(person);
    h.commands().insertMention(first);
  });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [person.pubkey, { name: "Sam" }],
    ]),
  );
  // The agent's row decides; the person is only named, in the notice.
  expect(dmStrip()).toHaveTextContent(
    "Honey isn't in this DM and won't be notified.",
  );
  expect(within(dmStrip()).getAllByRole("switch")).toHaveLength(1);
  const notice = screen.getByRole("status", { name: "People outside this DM" });
  expect(notice).toHaveTextContent("Sam isn't in this DM");
  expect(notice).not.toHaveTextContent("Honey");
  expect(
    within(h.input()).getAllByRole("img", {
      name: /^Agent Honey, .*won't be notified$/,
    }),
  ).toHaveLength(2);
  await h.user.click(addSwitch("Honey"));
  expect(dmStrip()).toHaveTextContent(
    "Honey will be added to this DM when you send. It will see the DM's full history.",
  );
  expect(
    within(h.input()).queryAllByRole("img", {
      name: /^Agent Honey, .*won't be notified$/,
    }),
  ).toHaveLength(0);
  fireEvent.submit(screen.getByRole("form"));
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  // The DM's own add, agents only and once, then the message notifies it.
  expect(add).toHaveBeenCalledExactlyOnceWith(
    "channel",
    [first.pubkey],
    "agents",
    expect.any(AbortSignal),
  );
  expect(h.memberAdd).not.toHaveBeenCalled();
  expect(h.messages.send.mock.calls[0]?.[1]).toBe("@Honey @Sam @Honey ");
  expect(new Set(h.messages.send.mock.calls[0]?.[2])).toEqual(
    new Set([first.pubkey]),
  );
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([person.pubkey]);
});

it("Enter twice sends an agent tagged in a DM as a reference and adds no one", async () => {
  const add = vi.fn(async () => "channel");
  const h = mountGrowableDm(["d".repeat(64), second.pubkey], { add });
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  act(() => h.commands().insertMention(first));
  h.input().focus();
  await h.user.keyboard("{Enter}{Enter}");
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(add).not.toHaveBeenCalled();
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([first.pubkey]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("holds a DM's switches while its add runs, so a second Enter neither adds nor sends again", async () => {
  const added = deferred<string>();
  const add = vi.fn(() => added.promise);
  const h = mountGrowableDm(["d".repeat(64), second.pubkey], { add });
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  act(() => h.commands().insertMention(first));
  await h.user.click(addSwitch("Honey"));
  h.input().focus();
  await h.user.keyboard("{Enter}");
  await waitFor(() => expect(add).toHaveBeenCalledOnce());
  expect(addSwitch("Honey")).toHaveAttribute("aria-disabled", "true");
  await h.user.keyboard("{Enter}");
  expect(add).toHaveBeenCalledOnce();
  await act(async () => added.resolve("channel"));
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
});

it.each([
  [
    "finds a tagged agent is a person",
    () => Promise.reject(new Error(ONLY_AGENTS_JOIN)),
  ],
  ["moves the add to another DM", () => Promise.resolve("elsewhere")],
] as const)(
  "keeps the draft and the switch on when the relay %s, and Send retries",
  async (_, refuse) => {
    const add = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(refuse)
      .mockResolvedValue("channel");
    const h = mountGrowableDm(["d".repeat(64), second.pubkey], { add });
    h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
    act(() => h.commands().insertMention(first));
    await h.user.click(addSwitch("Honey"));
    fireEvent.submit(screen.getByRole("form"));
    // A DM's add changes everyone or no one.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't add Honey: Only agents can be added to a DM by mentioning them. Your draft is kept.",
    );
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(h.input()).toHaveValue("@Honey ");
    expect(addSwitch("Honey")).toBeChecked();
    fireEvent.submit(screen.getByRole("form"));
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(add).toHaveBeenCalledTimes(2);
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
  },
);

it("gives the viewer's own agent a switch in a DM, since its add has no Undo", async () => {
  const control = localAgentsFixture([
    { ...localAgent, pubkey: first.pubkey, owner: "d".repeat(64) },
  ]);
  const add = vi.fn(async () => "channel");
  const h = mountGrowableDm(
    ["d".repeat(64), second.pubkey],
    { add },
    true,
    control,
  );
  Object.assign(h.session, { memberAdministration: {} });
  pick(h, first);
  expect(addSwitch(first.name)).not.toBeChecked();
  fireEvent.submit(screen.getByRole("form"));
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(add).not.toHaveBeenCalled();
});

it.each([
  ["a relay that doesn't add agents in place", "unsupported"],
  ["the relay's moderation DM", "moderation"],
  ["Bestie's one-to-one chat", "bestie"],
] as const)(
  "says an agent tagged in %s can't be added, and adds none",
  async (_, kind) => {
    const relay = "e".repeat(64);
    const add = vi.fn(async () => "channel");
    const h = mountGrowableDm(
      ["d".repeat(64), kind === "moderation" ? relay : second.pubkey],
      { add },
      kind !== "unsupported",
    );
    if (kind === "moderation") Object.assign(h.session, { relayAuthor: relay });
    if (kind === "bestie") h.fixDirectMessage("channel");
    h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
    act(() => h.commands().insertMention(first));
    expect(dmStrip()).toHaveTextContent(
      "Honey isn't in this DM and won't be notified. You can't add members here.",
    );
    expect(within(dmStrip()).queryByRole("switch")).toBeNull();
    fireEvent.submit(screen.getByRole("form"));
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(add).not.toHaveBeenCalled();
    expect(h.memberAdd).not.toHaveBeenCalled();
    expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([first.pubkey]);
  },
);

/** A DM with the owner's agent Honey in another community; `ensure` is its
 * signing in here, which the DM's add must wait for. */
function bringIntoDirectMessage(ensure: (pubkey: string) => Promise<void>) {
  const calls: string[] = [];
  const join = vi.fn(async () => {
    calls.push("join");
    return { agent: {} as never, notes: [] };
  });
  const snapshot = { agents: [] };
  const types: never[] = [];
  const agents = {
    snapshot: () => snapshot,
    subscribe: () => () => {},
    find: () => undefined,
    types: () => types,
    joinable: () => [
      {
        key: first.pubkey,
        pubkey: first.pubkey,
        name: "Honey",
        relay: "wss://oss.example.com",
      },
    ],
    join,
    ensure: vi.fn((pubkey: string) => {
      calls.push("ensure");
      return ensure(pubkey);
    }),
  } as unknown as Agents;
  const h = mount({}, undefined, undefined, agents);
  const add = vi.fn(async () => {
    calls.push("add");
    return "channel";
  });
  const list = {
    status: "ready",
    channels: [
      {
        id: "channel",
        channelType: "dm",
        members: ["d".repeat(64), second.pubkey],
      },
    ],
  };
  Object.assign(h.session, {
    viewer: "d".repeat(64),
    scope: `https://relay.example.test:${"d".repeat(64)}`,
    channels: { list: () => list, subscribeList: () => () => {} },
    directMessages: { available: true, agentsInPlace: true, add },
  });
  h.messages.send.mockImplementation(() => {
    calls.push("send");
    return "channel-id";
  });
  return { h, calls, join, add, ensure: agents.ensure };
}

it("brings the owner's agent from another community into a DM, then adds it there", async () => {
  const signedIn = deferred<void>();
  const { h, calls, join, add, ensure } = bringIntoDirectMessage(
    () => signedIn.promise,
  );
  act(() => h.commands().insertMention(first));
  fireEvent.submit(screen.getByRole("form"));
  expect(await screen.findByRole("dialog")).toHaveTextContent(
    "Bring Honey into relay.example.test?",
  );
  expect(screen.getByRole("dialog")).not.toHaveTextContent("will not be added");
  // Said before anything joins: bringing it also lets it read this DM.
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "It also joins this DM and can read its earlier messages.",
  );
  expect(join).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Bring it here" }));
  // The relay takes it into the DM only once it has signed in here.
  await waitFor(() => expect(ensure).toHaveBeenCalledWith(first.pubkey));
  expect(calls).toEqual(["join", "ensure"]);
  expect(add).not.toHaveBeenCalled();
  signedIn.resolve();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(calls).toEqual(["join", "ensure", "add", "send"]);
  expect(add).toHaveBeenCalledWith(
    "channel",
    [first.pubkey],
    "agents",
    expect.any(AbortSignal),
  );
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
});

it("keeps a brought agent that could not sign in, and Retry adds it without joining again", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  let attempts = 0;
  const { h, calls, join, add } = bringIntoDirectMessage(async () => {
    if (++attempts === 1) throw new Error("offline");
  });
  act(() => h.commands().insertMention(first));
  fireEvent.submit(screen.getByRole("form"));
  fireEvent.click(await screen.findByRole("button", { name: "Bring it here" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn't reach Honey in relay.example.test. Retry. Your draft is kept. Honey is now in relay.example.test.",
  );
  expect(add).not.toHaveBeenCalled();
  expect(h.messages.send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Bring it here" }));
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(join).toHaveBeenCalledOnce();
  expect(calls).toEqual(["join", "ensure", "ensure", "add", "send"]);
});

it("does not ask about outside recipients in a Solo chat media-comment composer", async () => {
  // Media comments mount the composer with a thread root but without Solo
  // mode, so the Solo rule must come from the channel type.
  const h = mount({ threadRootId: "f".repeat(64) });
  const add = vi.fn();
  const channel = {
    id: "channel",
    channelType: "solo",
    members: [first.pubkey, second.pubkey],
  };
  const list = { status: "ready", channels: [channel] };
  Object.assign(h.session, {
    channels: { list: () => list, subscribeList: () => () => {} },
    memberAdditions: { add },
    outbox: { ...h.session.outbox, supports: () => true },
  });
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertMention(second);
  });
  // The first person leaves the chat after being named.
  channel.members = [second.pubkey];
  fireEvent.submit(screen.getByRole("form"));
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(h.messages.reply).toHaveBeenCalledOnce();
  expect(h.messages.reply.mock.calls[0]?.[3]).toEqual([
    first.pubkey,
    second.pubkey,
  ]);
  expect(add).not.toHaveBeenCalled();
});

it("keeps the draft and requires explicit Retry when an eager upload fails while sending to a nonmember", async () => {
  const h = mount();
  const result = deferred<ReturnType<typeof uploadDescriptor>>();
  const upload = vi.fn(() => result.promise);
  const list = {
    status: "ready",
    channels: [
      { id: "channel", channelType: "stream", members: [second.pubkey] },
    ],
  };
  Object.assign(h.session, {
    attachments: { upload },
    channels: {
      ...h.session.channels,
      list: () => list,
    },
    memberAdditions: { add: vi.fn() },
  });
  h.retarget({});
  h.fill("Keep my draft");
  act(() => h.commands().insertMention(first));
  attachByPaste(h.input(), attachmentFile());
  await waitFor(() => expect(upload).toHaveBeenCalledOnce());
  fireEvent.submit(screen.getByRole("form"));
  await act(async () => result.reject(new Error("relay down")));
  expect(upload).toHaveBeenCalledOnce();
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(h.input().value).toContain("Keep my draft");
  expect(
    screen.getByRole("button", { name: "Retry notes.txt" }),
  ).toBeInTheDocument();
});

for (const channelType of ["stream"] as const)
  it.each([undefined, "f".repeat(64)])(
    `sends mixed nonmember mentions as references without add permission in ${channelType}, root=%s`,
    async (threadRootId) => {
      const h = mount(threadRootId ? { threadRootId } : {});
      const add = vi.fn();
      const list = {
        status: "ready",
        channels: [
          {
            id: "channel",
            channelType,
            members: ["d".repeat(64), second.pubkey],
          },
        ],
      };
      Object.assign(h.session, {
        channels: { list: () => list, subscribeList: () => () => {} },
        memberAdditions: { add },
        outbox: { ...h.session.outbox, supports: (kind: number) => kind === 9 },
      });
      act(() => {
        h.commands().insertMention(first);
        h.commands().insertMention(second);
      });
      // Without permission there is nothing to switch on, only the notice.
      expect(outsideNotice()).toHaveTextContent(
        "Honey isn't in this channel and won't be notified. You can't add members here.",
      );
      expect(screen.queryByRole("switch")).toBeNull();
      fireEvent.submit(screen.getByRole("form"));
      await act(async () => {});
      const send = threadRootId ? h.messages.reply : h.messages.send;
      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0]?.[threadRootId ? 3 : 2]).toEqual([
        second.pubkey,
      ]);
      expect(send.mock.calls[0]?.at(-1)).toEqual([first.pubkey]);
      expect(add).not.toHaveBeenCalled();
    },
  );

it.each(["off", "on"])(
  "with its switch %s, the next draft carries an outside agent only if it was notified",
  async (action) => {
    const h = mount();
    h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
    const list = {
      status: "ready",
      channels: [
        { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
      ],
    };
    const add = vi.fn(async (_channel: string, pubkey: string) => {
      list.channels[0]?.members.push(pubkey);
    });
    // A managed agent outside the channel, offered because the viewer can add it.
    const real = h.session.agentChoices;
    const offered = {
      ...real.snapshot(),
      identities: [{ ...first, managed: true }],
    };
    Object.assign(h.session, {
      viewer: "d".repeat(64),
      channels: { list: () => list, subscribeList: () => () => {} },
      memberAdditions: { add },
      agentChoices: { ...real, snapshot: () => offered },
    });
    act(() => {
      h.commands().insertMention(first);
    });
    // Listed by the viewer's agents but not selectable here, so it is
    // decided like a person.
    if (action === "on") fireEvent.click(addSwitch("Honey"));
    fireEvent.submit(screen.getByRole("form"));
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    // The sent message started a thread; its follow-up continues there. With
    // the switch off the agent is a reference, not a notified mention.
    h.retarget({
      threadRootId: "channel-id",
      threadSeed: startedSeed(action === "on" ? [first.pubkey] : []),
    });
    const editor = h.input();
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
    await h.user.type(editor, "again", { skipClick: true });
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    // A reference is not addressed again, so the send needs no second prompt.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.messages.reply).toHaveBeenCalledOnce();
    expect(h.messages.reply.mock.calls[0]?.[3]).toEqual(
      action === "on" ? [first.pubkey] : [],
    );
  },
);

it("Enter sends an outside person as a reference and never adds them, even twice", async () => {
  const h = mount();
  const add = vi.fn(async () => {});
  const list = {
    status: "ready",
    channels: [
      { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
    ],
  };
  Object.assign(h.session, {
    viewer: "d".repeat(64),
    channels: { list: () => list, subscribeList: () => () => {} },
    memberAdditions: { add },
  });
  act(() => h.commands().insertMention(first));
  // The chip is muted until the switch is on.
  expect(
    within(h.input()).getByRole("img", {
      name: "Person Honey, not in this channel, won't be notified",
    }),
  ).toBeInTheDocument();
  expect(addSwitch("Honey")).not.toBeChecked();
  h.input().focus();
  await h.user.keyboard("{Enter}{Enter}");
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(add).not.toHaveBeenCalled();
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([first.pubkey]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("reaches each outside person's switch by keyboard: Space toggles it, Enter never does", async () => {
  const h = mount();
  const list = {
    status: "ready",
    channels: [
      {
        id: "channel",
        channelType: "stream",
        private: true,
        members: ["d".repeat(64)],
      },
    ],
  };
  Object.assign(h.session, {
    viewer: "d".repeat(64),
    channels: { list: () => list, subscribeList: () => () => {} },
    memberAdditions: { add: vi.fn() },
  });
  act(() => h.commands().insertMention(first));
  const toggle = addSwitch("Honey");
  act(() => toggle.focus());
  await h.user.keyboard("{Enter}");
  expect(toggle).not.toBeChecked();
  await h.user.keyboard(" ");
  expect(toggle).toBeChecked();
  expect(toggle).toHaveFocus();
  // Switched on, the chip reads as a mention and the strip warns about history.
  expect(outsideNotice()).toHaveTextContent(
    "Honey will be added to this channel when you send. This channel is private, so they'll see its full history.",
  );
  expect(
    within(h.input()).getByRole("img", { name: "Person Honey" }),
  ).toBeInTheDocument();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("adds the outside people switched on together so they share one addition", async () => {
  const h = mount();
  const held = deferred<void>();
  const add = vi.fn(() => held.promise);
  const list = {
    status: "ready",
    channels: [
      { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
    ],
  };
  Object.assign(h.session, {
    viewer: "d".repeat(64),
    channels: { list: () => list, subscribeList: () => () => {} },
    memberAdditions: { add },
  });
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertMention(second);
  });
  const [one, two] = screen.getAllByRole("switch");
  if (!one || !two) throw new Error("Expected a switch per person");
  fireEvent.click(one);
  fireEvent.click(two);
  fireEvent.submit(screen.getByRole("form"));
  // Both are requested before either finishes.
  await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
  expect(add.mock.calls).toEqual([
    ["channel", first.pubkey],
    ["channel", second.pubkey],
  ]);
  held.resolve();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
});

it("adds only the outside person switched on and references the other", async () => {
  const h = mount();
  const add = vi.fn(async () => {});
  const list = {
    status: "ready",
    channels: [
      { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
    ],
  };
  Object.assign(h.session, {
    viewer: "d".repeat(64),
    channels: { list: () => list, subscribeList: () => () => {} },
    memberAdditions: { add },
  });
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertMention(second);
  });
  const rows = outsideNotice().querySelectorAll("[data-outside-person]");
  expect(rows).toHaveLength(2);
  const chosen = within(rows[1] as HTMLElement).getByRole("switch");
  fireEvent.click(chosen);
  fireEvent.submit(screen.getByRole("form"));
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(add.mock.calls).toEqual([["channel", second.pubkey]]);
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([second.pubkey]);
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([first.pubkey]);
});

it.each([
  ["", false],
  [", taking it out of its archive here after a Remove", true],
])(
  "asks before bringing another community's agent in, then adds it and sends%s",
  async (_, archived) => {
    const calls: string[] = [];
    const join = vi.fn(async () => {
      calls.push("join");
      return { agent: {} as never, notes: [] };
    });
    const snapshot = { agents: [] };
    const types: never[] = [];
    const agents = {
      snapshot: () => snapshot,
      subscribe: () => () => {},
      find: () => undefined,
      types: () => types,
      joinable: () => [
        {
          key: first.pubkey,
          pubkey: first.pubkey,
          name: "Honey",
          relay: "wss://oss.example.com",
        },
      ],
      join,
    } as unknown as Agents;
    const h = mount({}, undefined, undefined, agents);
    const add = vi.fn(async () => {
      calls.push("add");
    });
    const list = {
      status: "ready",
      channels: [
        { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
      ],
    };
    Object.assign(h.session, {
      viewer: "d".repeat(64),
      scope: `https://relay.example.test:${"d".repeat(64)}`,
      channels: { list: () => list, subscribeList: () => () => {} },
      memberAdditions: { add },
      ...(archived && {
        archives: {
          state: (key: string) =>
            key === first.pubkey ? "archived" : "not-archived",
          snapshot: () => firstArchived,
        },
      }),
    });
    h.messages.send.mockImplementation(() => {
      calls.push("send");
      return "channel-id";
    });
    act(() => h.commands().insertMention(first));
    fireEvent.submit(screen.getByRole("form"));
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Bring Honey into relay.example.test?",
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Honey is in oss.example.com. Bringing it here adds the same agent",
    );
    // Enter on the focused Don't bring declines: nothing joins, sends, or is lost.
    const safe = screen.getByRole("button", { name: "Don't bring" });
    await waitFor(() => expect(safe).toHaveFocus());
    await userEvent.setup().keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(join).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(h.input()).toHaveValue("@Honey ");
    // Confirming joins first, then adds to the channel, then sends.
    fireEvent.submit(screen.getByRole("form"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Bring it here" }),
    );
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(join).toHaveBeenCalledWith(first.pubkey);
    expect(calls).toEqual(["join", "add", "send"]);
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
    expect(screen.queryByRole("dialog")).toBeNull();
  },
);

it("brings several agents in, then adds them together", async () => {
  const calls: string[] = [];
  const join = vi.fn(async (key: string) => {
    calls.push(`join ${key}`);
    return { agent: {} as never, notes: [] };
  });
  const snapshot = { agents: [] };
  const types: never[] = [];
  const agents = {
    snapshot: () => snapshot,
    subscribe: () => () => {},
    find: () => undefined,
    types: () => types,
    joinable: () =>
      [first, second].map((person, index) => ({
        key: person.pubkey,
        pubkey: person.pubkey,
        name: ["Honey", "Pollen"][index],
        relay: "wss://oss.example.com",
      })),
    join,
  } as unknown as Agents;
  const h = mount({}, undefined, undefined, agents);
  const held = deferred<void>();
  const add = vi.fn((_channel: string, key: string) => {
    calls.push(`add ${key}`);
    return held.promise;
  });
  const list = {
    status: "ready",
    channels: [
      { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
    ],
  };
  Object.assign(h.session, {
    viewer: "d".repeat(64),
    scope: `https://relay.example.test:${"d".repeat(64)}`,
    channels: { list: () => list, subscribeList: () => () => {} },
    memberAdditions: { add },
  });
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertMention(second);
  });
  fireEvent.submit(screen.getByRole("form"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Bring them here" }),
  );
  // Both are requested before either finishes, after every join.
  await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
  expect(calls).toEqual([
    `join ${first.pubkey}`,
    `join ${second.pubkey}`,
    `add ${first.pubkey}`,
    `add ${second.pubkey}`,
  ]);
  held.resolve();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
});

it.each(["retry", "unmount", "retarget", "disabled", "suspended"])(
  "waits for confirmed addition and handles %s without duplicate sends",
  async (outcome) => {
    const h = mount();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const list = {
      status: "ready",
      channels: [
        { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
      ],
    };
    const add = vi.fn(async () => {
      await gate;
    });
    if (outcome === "retry")
      add.mockRejectedValueOnce(new Error("Membership not confirmed"));
    Object.assign(h.session, {
      viewer: "d".repeat(64),
      channels: { list: () => list, subscribeList: () => () => {} },
      memberAdditions: { add },
    });
    act(() => {
      h.commands().insertMention(first);
    });
    fireEvent.click(addSwitch("Honey"));
    fireEvent.submit(screen.getByRole("form"));
    try {
      if (outcome === "retry") {
        // The failed addition keeps the draft and its choice.
        expect(await screen.findByRole("alert")).toHaveTextContent(
          "Couldn't add Honey: Membership not confirmed. Your draft is kept.",
        );
        expect(h.messages.send).not.toHaveBeenCalled();
        expect(addSwitch("Honey")).toBeChecked();
        fireEvent.submit(screen.getByRole("form"));
      }
      await waitFor(() =>
        expect(add).toHaveBeenCalledTimes(outcome === "retry" ? 2 : 1),
      );
      // The send read the switches; they hold still until it ends.
      expect(addSwitch("Honey")).toHaveAttribute("aria-disabled", "true");
      if (outcome === "unmount") h.unmount();
      else if (outcome === "retarget") h.retarget({ channelId: "other" });
      else if (outcome === "disabled") h.retarget({ disabled: true });
      else if (outcome === "suspended") h.present(false);
    } finally {
      await act(async () => release());
    }
    if (outcome === "suspended") {
      h.present(true);
      expect(h.input()).toHaveValue("@Honey ");
    }
    expect(add).toHaveBeenCalledTimes(outcome === "retry" ? 2 : 1);
    expect(h.messages.send).toHaveBeenCalledTimes(outcome === "retry" ? 1 : 0);
  },
);

it("disabled completion keeps the highlighted key and consumes Enter without sending", async () => {
  const h = mount();
  h.input().focus();
  h.fill("!Honey");
  const publish = h.completionRequests.at(-1);
  if (!publish) throw new Error("No completion request");
  act(() => {
    publish({
      items: [
        { id: first.pubkey, label: "First Honey", edit: { mention: first } },
        { id: second.pubkey, label: "Second Honey", edit: { mention: second } },
      ],
    });
  });
  fireEvent.keyDown(h.input(), { key: "ArrowDown" });
  act(() => {
    publish({
      items: [
        { id: first.pubkey, label: "First Honey", edit: { mention: first } },
        {
          id: second.pubkey,
          label: "Second Honey",
          edit: { mention: second },
          disabled: "Archived",
        },
      ],
    });
  });
  expect(screen.getByRole("option", { name: "Second Honey" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByRole("option", { name: "Second Honey" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  fireEvent.keyDown(h.input(), { key: "Enter" });
  expect(h.input()).toHaveValue("!Honey");
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("rejects a known archived recipient at send entry without clearing the draft", () => {
  const h = mount();
  let archived = false;
  h.retarget({
    session: {
      ...h.session,
      archives: {
        snapshot: () => (archived ? firstArchived : noArchives),
        subscribe: () => () => {},
        state: () => (archived ? "archived" : "not-archived"),
        ensure: async () => {},
        refresh: async () => {},
        writable: false,
        supported: true,
        consent: vi.fn(),
        request: vi.fn(),
      },
    },
  });
  act(() => {
    expect(h.commands().insertMention(first)).toBe(true);
  });
  archived = true;
  h.submit();
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue(`@${first.name} `);
  expect(
    screen.getByText(
      "A selected recipient is archived or being deleted. Remove it before sending.",
    ),
  ).toBeVisible();
});

it("refuses a recipient selected before its Delete started, at send", () => {
  const viewer = localAgent.owner;
  const control = localAgentsFixture();
  const agent = { ...localAgent, ...first };
  control.set({ agents: [agent] });
  const h = mount(
    { scope: `https://relay.example.test:${viewer}` },
    control,
    viewer,
  );
  act(() => {
    expect(h.commands().insertMention(first)).toBe(true);
  });
  act(() => control.set({ agents: [{ ...agent, deleting: true }] }));
  h.submit();
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue(`@${first.name} `);
  expect(
    screen.getByText(
      "A selected recipient is archived or being deleted. Remove it before sending.",
    ),
  ).toBeVisible();
});

it("sends a resource between mentions and keeps both after a failed send", () => {
  const h = mount();
  act(() => {
    const { insertMention, insertResource } = h.commands();
    expect(insertMention(first)).toBe(true);
    expect(insertResource(resource)).toBe(true);
    expect(insertMention(second)).toBe(true);
  });
  h.messages.send.mockImplementationOnce(() => {
    throw new Error("outbox full");
  });
  h.submit();
  expect(h.input()).toHaveTextContent("Resource: Fix login");
  h.submit();
  expect(h.messages.send.mock.calls.at(-1)?.slice(1, 3)).toEqual([
    `@Honey (${first.pubkey}) [Fix login](${resource.uri}) @Honey (${second.pubkey}) `,
    [first.pubkey, second.pubkey],
  ]);
});

describe("repository resource picker", () => {
  const empty: readonly never[] = [];
  const repository = {
    type: "repo",
    owner: resourceOwner,
    dtag: "game",
    address: `30617:${resourceOwner}:game`,
    name: "Game repo",
    description: "",
    event: {} as never,
  } satisfies Entity;
  const item = {
    id: resourceRoute.id,
    kind: 1621,
    pubkey: resourceOwner,
    created_at: 5,
    content: "Fix login",
    tags: [
      ["a", repository.address],
      ["subject", "Fix login"],
    ],
  };
  const row = /^Fix login, Issue in Game repo$/;
  function picker(
    home: (channelId: string, signal: AbortSignal) => Promise<unknown> = () =>
      Promise.resolve({ status: "home", repositories: [repository] }),
    issues: readonly (typeof item)[] = [item],
    cached?: RepositoryHome,
  ) {
    const h = mount({ extensions: undefined });
    let release: (() => void) | undefined;
    let fail: (() => void) | undefined;
    const validations: AbortSignal[] = [];
    const load = vi.fn(
      (route: { type: string; tab?: string }, signal: AbortSignal) => {
        if (route.type === "repo")
          return Promise.resolve({
            items: route.tab === "prs" ? [] : issues,
            truncated: route.tab === "prs",
          });
        validations.push(signal);
        return new Promise((resolve, reject) => {
          release = () => resolve({});
          fail = () => reject(new Error("offline"));
        });
      },
    );
    const homes = vi.fn(home);
    const recovery = createRecovery([]);
    Object.assign(h.session as object, {
      recovery,
      repositories: {
        home: homes,
        load,
        peekHome: (channelId: string) =>
          channelId === "channel" ? cached : undefined,
      },
    });
    const tools: readonly Contribution<ComposerTool>[] = [
      {
        id: "resources",
        key: "repos/resources",
        pluginId: "repos",
        revision: "1",
        title: "Issues and pull requests",
        component: ResourcePicker,
      },
    ];
    h.retarget({
      extensions: {
        tools: { snapshot: () => tools, subscribe: () => () => {} },
        inline: { snapshot: () => empty, subscribe: () => () => {} },
        completions: { snapshot: () => empty, subscribe: () => () => {} },
      },
    });
    return {
      h,
      homes,
      load,
      recovery,
      validations,
      release: async () => {
        await act(async () => {
          release?.();
        });
      },
      fail: async () => {
        await act(async () => {
          fail?.();
        });
      },
      async open() {
        const trigger = await screen.findByRole("button", {
          name: "Add issue or pull request",
        });
        await waitFor(() => expect(trigger).not.toBeDisabled());
        await h.user.click(trigger);
        return trigger;
      },
    };
  }

  it("searches every channel repository and deduplicates shared items", async () => {
    const second = {
      ...repository,
      dtag: "other",
      address: `30617:${resourceOwner}:other`,
    };
    const p = picker(
      () =>
        Promise.resolve({ status: "home", repositories: [repository, second] }),
      [{ ...item, tags: [...item.tags, ["a", second.address]] }],
    );
    await p.open();
    await screen.findByRole("button", { name: row });
    expect(screen.getAllByRole("button", { name: row })).toHaveLength(1);
    expect(
      p.load.mock.calls.filter(([route]) => route.type === "repo"),
    ).toHaveLength(4);
    expect(p.homes).toHaveBeenCalledWith("channel", expect.any(AbortSignal));
  });

  it("validates the chosen row, inserts it, closes and leaves focus in the draft", async () => {
    const p = picker();
    await p.open();
    expect(
      await screen.findByText(/Some issues or pull requests may be missing/),
    ).toBeVisible();
    const choice = await screen.findByRole("button", { name: row });
    expect(choice).toHaveTextContent("Issue · Game repo");
    // Synthetic coverage checks the guard, not native IME behavior.
    const search = screen.getByRole("searchbox");
    await waitFor(() => expect(search).toHaveFocus());
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      fireEvent.keyDown(search, { key: "ArrowDown", ...composition });
      expect(search).toHaveFocus();
      // fireEvent returns false when a handler cancelled the default.
      expect(fireEvent.keyDown(search, { key: "Enter", ...composition })).toBe(
        true,
      );
      expect(p.validations).toHaveLength(0);
    }
    // Keyboard: focus stays in search with the row highlighted; Enter
    // chooses it.
    expect(search).toHaveAttribute("aria-activedescendant", choice.id);
    await p.h.user.keyboard("{ArrowDown}");
    expect(search).toHaveFocus();
    expect(choice).toHaveAttribute("data-selected");
    await p.h.user.keyboard("{Enter}");
    expect(p.validations).toHaveLength(1);
    expect(choice).toHaveTextContent("Checking…");
    await p.release();
    expect(screen.queryByRole("button", { name: row })).toBeNull();
    expect(p.h.input()).toHaveTextContent("Resource: Fix login");
    expect(p.h.input()).toHaveFocus();
    p.h.submit();
    expect(p.h.messages.send.mock.calls[0]?.[1]).toBe(
      `[Fix login](${resource.uri}) `,
    );
  });

  it("orders titles by match: prefix, then word start, then the rest", async () => {
    const issue = (id: string, title: string, created_at: number) => ({
      ...item,
      id: id.repeat(64),
      created_at,
      content: title,
      tags: [
        ["a", repository.address],
        ["subject", title],
      ],
    });
    const p = picker(undefined, [
      issue("a", "Relogin bug", 9),
      item,
      issue("b", "Login page", 1),
    ]);
    await p.open();
    const titles = async () =>
      (
        await screen.findAllByRole("button", { name: /, Issue in Game repo$/ })
      ).map((choice) => choice.getAttribute("aria-label")?.split(",")[0]);
    expect(await titles()).toEqual(["Relogin bug", "Fix login", "Login page"]);
    const search = screen.getByRole("searchbox");
    await p.h.user.type(search, "login");
    expect(await titles()).toEqual(["Login page", "Fix login", "Relogin bug"]);
    const choice = screen.getByRole("button", { name: /^Login page,/ });
    expect(search).toHaveAttribute("aria-activedescendant", choice.id);
    expect(choice.querySelector("mark")).toHaveTextContent(/^login$/i);
    // Up wraps to the last row; Shift+Enter is not a choice.
    await p.h.user.keyboard("{ArrowUp}");
    expect(search).toHaveAttribute(
      "aria-activedescendant",
      screen.getByRole("button", { name: /^Relogin bug,/ }).id,
    );
    fireEvent.keyDown(search, { key: "Enter", shiftKey: true });
    expect(p.validations).toHaveLength(0);
    await p.h.user.keyboard("{ArrowDown}{Enter}");
    expect(p.validations).toHaveLength(1);
    expect(choice).toHaveTextContent("Checking…");
  });

  it("highlights and announces the row that Tab focuses", async () => {
    const p = picker(undefined, [
      item,
      {
        ...item,
        id: "b".repeat(64),
        created_at: 1,
        content: "Login page",
        tags: [
          ["a", repository.address],
          ["subject", "Login page"],
        ],
      },
    ]);
    await p.open();
    const second = await screen.findByRole("button", { name: /^Login page,/ });
    const search = screen.getByRole("searchbox");
    const list = document.getElementById(
      search.getAttribute("aria-controls") ?? "",
    );
    expect(list).toContainElement(second);
    for (let i = 0; i < 10 && document.activeElement !== second; i += 1)
      await p.h.user.tab();
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute("data-selected");
    expect(screen.getByRole("button", { name: row })).not.toHaveAttribute(
      "data-selected",
    );
    expect(search).toHaveAttribute("aria-activedescendant", second.id);
    expect(
      screen.getByText("Login page. Press Enter to add.", { exact: true }),
    ).toBeInTheDocument();
  });

  it("puts an exact title before a newer title that starts with it", async () => {
    const p = picker(undefined, [
      {
        ...item,
        id: "b".repeat(64),
        created_at: item.created_at + 1,
        content: "Fix login page",
        tags: [
          ["a", repository.address],
          ["subject", "Fix login page"],
        ],
      },
      item,
    ]);
    await p.open();
    const search = screen.getByRole("searchbox");
    await p.h.user.type(search, "fix login");
    const choice = screen.getByRole("button", { name: row });
    expect(
      (
        await screen.findAllByRole("button", { name: /, Issue in Game repo$/ })
      ).map((option) => option.getAttribute("aria-label")?.split(",")[0]),
    ).toEqual(["Fix login", "Fix login page"]);
    expect(search).toHaveAttribute("aria-activedescendant", choice.id);
    await p.h.user.keyboard("{Enter}");
    expect(p.validations).toHaveLength(1);
    expect(choice).toHaveTextContent("Checking…");
  });

  it("keeps focus on the highlighted row after Tab, for arrows and pointer", async () => {
    const p = picker(undefined, [
      item,
      {
        ...item,
        id: "b".repeat(64),
        created_at: 1,
        content: "Login page",
        tags: [
          ["a", repository.address],
          ["subject", "Login page"],
        ],
      },
    ]);
    await p.open();
    const first = await screen.findByRole("button", { name: row });
    const second = screen.getByRole("button", { name: /^Login page,/ });
    for (let i = 0; i < 10 && document.activeElement !== first; i += 1)
      await p.h.user.tab();
    expect(first).toHaveFocus();
    // Down on a focused row moves the highlight and focus together.
    await p.h.user.keyboard("{ArrowDown}");
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute("data-selected");
    expect(first).not.toHaveAttribute("data-selected");
    // A pointer highlight moves focus too, so Enter adds the highlighted row.
    fireEvent.pointerMove(first, { clientX: 1, clientY: 1 });
    fireEvent.pointerMove(first, { clientX: 2, clientY: 2 });
    expect(first).toHaveAttribute("data-selected");
    expect(first).toHaveFocus();
    await p.h.user.keyboard("{Enter}");
    expect(p.validations).toHaveLength(1);
    expect(first).toHaveTextContent("Checking…");
  });

  it("keeps focus in the popover while a clicked row is checked", async () => {
    const p = picker();
    await p.open();
    await p.h.user.click(await screen.findByRole("button", { name: row }));
    expect(screen.getByRole("button", { name: row })).toBeDisabled();
    expect(screen.getByRole("searchbox")).toHaveFocus();
    expect(screen.getByText("Checking the chosen item…")).toHaveAttribute(
      "role",
      "status",
    );
    await p.fail();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not check this item",
    );
    expect(screen.getByRole("searchbox")).toHaveFocus();
    expect(screen.queryByText("Checking the chosen item…")).toBeNull();
  });

  it("keeps a rejected insertion in the popover with the host reason", async () => {
    const p = picker();
    p.h.fill("`ab`");
    p.h.input().setSelectionRange(2, 2);
    await p.open();
    await p.h.user.click(await screen.findByRole("button", { name: row }));
    await p.release();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Links can't be added inside code or other Markdown here",
    );
    expect(screen.getByRole("button", { name: row })).toBeVisible();
    expect(p.h.input()).toHaveValue("`ab`");
  });

  it("drops a pending choice when the composer is disabled and re-enabled", async () => {
    const p = picker();
    await p.open();
    await p.h.user.click(await screen.findByRole("button", { name: row }));
    p.h.retarget({ disabled: true });
    p.h.retarget({ disabled: false });
    expect(p.validations[0]?.aborted).toBe(true);
    expect(screen.queryByRole("button", { name: row })).toBeNull();
    await p.release();
    expect(p.h.input()).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops a pending choice on send instead of landing it in the next draft", async () => {
    const p = picker();
    p.h.fill("first message");
    await p.open();
    await p.h.user.click(await screen.findByRole("button", { name: row }));
    await p.h.user.click(screen.getByRole("button", { name: /^Send/ }));
    expect(p.h.messages.send.mock.calls[0]?.[1]).toBe("first message");
    expect(p.validations[0]?.aborted).toBe(true);
    await p.release();
    expect(p.h.input()).toHaveValue("");
    expect(screen.queryByRole("button", { name: row })).toBeNull();
  });

  it("does not show a PR action while checking a new channel's repository", async () => {
    const pending: {
      channelId: string;
      resolve(value: unknown): void;
    }[] = [];
    const p = picker(
      (channelId) =>
        new Promise((resolve) => pending.push({ channelId, resolve })),
    );
    const trigger = () =>
      screen.queryByRole("button", { name: "Add issue or pull request" });
    const finish = async (channelId: string, result: unknown) => {
      await act(async () => {
        for (const read of pending) {
          if (read.channelId === channelId) read.resolve(result);
        }
      });
    };
    try {
      await waitFor(() => expect(p.homes).toHaveBeenCalled());
      expect(screen.getByText("Loading repositories…")).toBeInTheDocument();
      expect(trigger()).toBeNull();
      await finish("channel", { status: "home", repositories: [repository] });
      expect(trigger()).toBeEnabled();
      p.h.retarget({ channelId: "no-repository", channelName: "Other" });
      await waitFor(() =>
        expect(pending.some((read) => read.channelId === "no-repository")).toBe(
          true,
        ),
      );
      expect(trigger()).toBeNull();
      await finish("no-repository", { status: "none" });
      expect(trigger()).toBeNull();
      p.h.retarget({ channelId: "repository", channelName: "Repository" });
      await waitFor(() =>
        expect(pending.some((read) => read.channelId === "repository")).toBe(
          true,
        ),
      );
      expect(trigger()).toBeNull();
      await finish("repository", {
        status: "home",
        repositories: [repository],
      });
      expect(trigger()).toBeEnabled();
    } finally {
      await act(async () => {
        for (const read of pending) read.resolve({ status: "none" });
      });
    }
  });

  it("keeps a chat without a repository free of the PR button after closing formatting", async () => {
    const pending: ((value: unknown) => void)[] = [];
    const p = picker(() => new Promise((resolve) => pending.push(resolve)));
    await waitFor(() => expect(p.homes).toHaveBeenCalled());
    await act(async () => {
      for (const resolve of pending) resolve({ status: "none" });
    });
    const resourceButton = () =>
      screen.queryByRole("button", { name: "Add issue or pull request" });
    expect(resourceButton()).toBeNull();
    try {
      fireEvent.click(
        screen.getByRole("button", { name: "Toggle formatting" }),
      );
      const close = await screen.findByRole("button", {
        name: "Close formatting",
      });
      await waitFor(() =>
        expect(
          screen.queryByRole("button", {
            name: "Toggle formatting",
            hidden: true,
          }),
        ).toBeNull(),
      );
      expect(resourceButton()).toBeNull();
      fireEvent.click(close);
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Toggle formatting" }),
        ).toBeVisible(),
      );
      expect(resourceButton()).toBeNull();
    } finally {
      await act(async () => {
        for (const resolve of pending) resolve({ status: "none" });
      });
    }
  });

  it("hides only for no repository, and explains failure with a retry", async () => {
    const none = picker(() => Promise.resolve({ status: "none" }));
    await waitFor(() => expect(none.homes).toHaveBeenCalled());
    await act(async () => {});
    expect(
      screen.queryByRole("button", { name: "Add issue or pull request" }),
    ).toBeNull();
    cleanup();
    let resolveHome: ((value: unknown) => void) | undefined;
    const ambiguous = picker(() =>
      resolveHome
        ? new Promise((resolve) => {
            resolveHome = resolve;
          })
        : Promise.reject(new Error("offline")),
    );
    await ambiguous.open();
    expect(
      await screen.findByText(/Could not load this channel’s repositories/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: row })).toBeNull();
    // Failure is recoverable: once the connection is restored, retry rereads.
    resolveHome = () => {};
    await ambiguous.h.user.click(
      screen.getByRole("button", { name: "Retry repositories" }),
    );
    expect(
      await screen.findByText("Loading repositories…"),
    ).toBeInTheDocument();
    await act(async () => {
      resolveHome?.({ status: "home", repositories: [repository] });
    });
    expect(await screen.findByRole("button", { name: row })).toBeVisible();
    expect(
      screen.queryByText(/Could not load this channel’s repositories/),
    ).toBeNull();
    cleanup();
    const failed = picker(() => Promise.reject(new Error("offline")));
    await failed.open();
    const retry = await screen.findByRole("button", {
      name: "Retry repositories",
    });
    const reads = failed.homes.mock.calls.length;
    await failed.h.user.click(retry);
    await waitFor(() =>
      expect(failed.homes.mock.calls.length).toBeGreaterThan(reads),
    );
  });

  it("reads repositories and their lists refused while signed out again once sign-in lands", async () => {
    const refused = () =>
      Promise.reject(new Error("Federated sign-in is required"));
    let signedIn = false;
    const p = picker(() =>
      signedIn
        ? Promise.resolve({ status: "home", repositories: [repository] })
        : refused(),
    );
    const { recovery } = p;
    await screen.findByRole("button", { name: "Add issue or pull request" });
    await act(async () => {});
    const homes = p.homes.mock.calls.length;
    signedIn = true;
    act(() => recovery.retryAll());
    await waitFor(() =>
      expect(p.homes.mock.calls.length).toBeGreaterThan(homes),
    );
    const reread = p.homes.mock.calls.length;
    p.load.mockImplementationOnce(refused);
    signedIn = false;
    await p.open();
    expect(
      await screen.findByText("Could not load issues and pull requests."),
    ).toBeVisible();
    const lists = p.load.mock.calls.length;
    act(() => recovery.retryAll());
    expect(await screen.findByRole("button", { name: row })).toBeVisible();
    expect(p.load.mock.calls.length).toBeGreaterThan(lists);
    // A list refusal rereads the list, not the repositories.
    expect(p.homes.mock.calls.length).toBe(reread);
  });

  it.each(["formatting", "channel"])(
    "keeps a known repository visible but unusable after %s remount, then preserves failure and retry",
    async (action) => {
      const reads: ReturnType<typeof deferred<RepositoryHome>>[] = [];
      const p = picker(
        () => {
          const read = deferred<RepositoryHome>();
          reads.push(read);
          return read.promise;
        },
        undefined,
        { status: "home", repositories: [repository] },
      );
      const trigger = () =>
        screen.getByRole("button", { name: "Add issue or pull request" });
      try {
        await waitFor(() => expect(reads.length).toBeGreaterThan(0));
        expect(trigger()).toBeVisible();
        expect(trigger()).toBeDisabled();
        await act(async () => {
          for (const read of reads)
            read.resolve({ status: "home", repositories: [repository] });
        });
        expect(trigger()).toBeEnabled();
        if (action === "formatting") {
          await p.h.user.click(
            screen.getByRole("button", { name: "Toggle formatting" }),
          );
          const close = await screen.findByRole("button", {
            name: "Close formatting",
          });
          await waitFor(() =>
            expect(
              screen.queryByRole("button", {
                name: "Toggle formatting",
                hidden: true,
              }),
            ).toBeNull(),
          );
          await p.h.user.click(close);
        } else {
          p.h.retarget({ channelId: "other" });
          await waitFor(() =>
            expect(p.homes).toHaveBeenCalledWith(
              "other",
              expect.any(AbortSignal),
            ),
          );
          await act(async () => reads.at(-1)?.resolve({ status: "none" }));
          p.h.retarget({ channelId: "channel" });
        }
        await waitFor(() =>
          expect(
            p.homes.mock.calls.filter(([id]) => id === "channel").length,
          ).toBeGreaterThan(1),
        );
        // Closing formatting fades the toolbar back in; wait for that entrance.
        await waitFor(() => expect(trigger()).toBeVisible());
        expect(trigger()).toBeDisabled();
        fireEvent.click(trigger());
        expect(
          screen.queryByRole("dialog", { name: "Add issue or pull request" }),
        ).toBeNull();
        await act(async () => reads.at(-1)?.reject(new Error("offline")));
        await p.open();
        expect(
          await screen.findByText(/Could not load this channel’s repositories/),
        ).toBeVisible();
        expect(screen.queryByRole("button", { name: row })).toBeNull();
        await p.h.user.click(
          screen.getByRole("button", { name: "Retry repositories" }),
        );
        expect(
          screen.queryByRole("button", { name: "Add issue or pull request" }),
        ).toBeNull();
        await act(async () =>
          reads.at(-1)?.resolve({ status: "home", repositories: [repository] }),
        );
        expect(await screen.findByRole("button", { name: row })).toBeVisible();
        p.h.retarget({ channelId: "other" });
        await waitFor(() => expect(p.homes.mock.lastCall?.[0]).toBe("other"));
        await act(async () => reads.at(-1)?.resolve({ status: "none" }));
        p.h.retarget({ channelId: "channel" });
        await waitFor(() => expect(p.homes.mock.lastCall?.[0]).toBe("channel"));
        expect(trigger()).toBeVisible();
        expect(trigger()).toBeDisabled();
      } finally {
        await act(async () => {
          for (const read of reads) read.resolve({ status: "none" });
        });
      }
    },
  );

  it.each(["none", "error"] as const)(
    "a warm repository is replaced by the completed %s state",
    async (outcome) => {
      const read = deferred<RepositoryHome>();
      const p = picker(() => read.promise, undefined, {
        status: "home",
        repositories: [repository],
      });
      try {
        await waitFor(() => expect(p.homes).toHaveBeenCalled());
        expect(
          screen.getByRole("button", { name: "Add issue or pull request" }),
        ).toBeDisabled();
        await act(async () => {
          if (outcome === "error") read.reject(new Error("offline"));
          else read.resolve({ status: outcome });
        });
        if (outcome === "none") {
          expect(
            screen.queryByRole("button", { name: "Add issue or pull request" }),
          ).toBeNull();
        } else {
          await p.open();
          expect(
            screen.getByText(/Could not load this channel’s repositories/),
          ).toBeVisible();
          expect(
            screen.getByRole("button", { name: "Retry repositories" }),
          ).toBeEnabled();
          expect(screen.queryByRole("button", { name: row })).toBeNull();
        }
      } finally {
        await act(async () => read.resolve({ status: "none" }));
      }
    },
  );
});

it("retires composer transients and revoked insert commands without replacing the editor or draft", async () => {
  const h = mount();
  h.fill("retained draft");
  const editor = h.input();
  const commands = h.commands();
  fireEvent.click(screen.getByRole("button", { name: "Toggle formatting" }));
  fireEvent.click(screen.getByRole("button", { name: /^Link/ }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByRole("dialog")).toContainElement(
      document.activeElement as HTMLElement,
    ),
  );
  const focus = vi.spyOn(editor, "focus");
  h.present(false);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  expect(
    screen.queryByRole("button", { name: "First Honey", hidden: true }),
  ).toBeNull();
  act(() => {
    expect(commands.insertText("late picker selection")).toBe(false);
  });
  h.present(true);
  act(() => {
    expect(commands.insertText("retired command after recovery")).toBe(false);
  });
  expect(h.input()).toBe(editor);
  expect(editor).toHaveValue("retained draft");
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  await act(() => Promise.resolve());
  expect(focus).not.toHaveBeenCalled();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("adds an HTTP link in the dialog and reports unsafe destinations accurately", () => {
  const h = mount();
  h.fill("docs");
  const editor = h.input();
  act(() => editor.setSelectionRange(0, 4));
  fireEvent.click(screen.getByRole("button", { name: "Toggle formatting" }));
  fireEvent.click(screen.getByRole("button", { name: /^Link/ }));
  expect(screen.getByRole("dialog", { name: "Add link" })).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "URL" }), {
    target: { value: "http://user:pw@example.com" },
  });
  // A stray outside click keeps the dialog and the typed URL.
  const backdrop = document.querySelector(".buzz-dialog-backdrop") as Element;
  fireEvent.pointerDown(backdrop);
  fireEvent.mouseDown(backdrop);
  fireEvent.click(backdrop);
  expect(screen.getByRole("textbox", { name: "URL" })).toHaveValue(
    "http://user:pw@example.com",
  );
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Use an HTTP(S) URL or a valid buzz:// link.",
  );
  fireEvent.change(screen.getByRole("textbox", { name: "URL" }), {
    target: { value: "http://example.com/docs" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(editor).toHaveValue("docs");
  expect(h.input().innerHTML).toContain("http://example.com/docs");
});

it("restores the retained editor when the Link dialog closes normally", async () => {
  const h = mount();
  const editor = h.input();
  fireEvent.click(screen.getByRole("button", { name: "Toggle formatting" }));
  fireEvent.click(screen.getByRole("button", { name: /^Link/ }));
  await waitFor(() =>
    expect(screen.getByRole("dialog")).toContainElement(
      document.activeElement as HTMLElement,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(editor).toHaveFocus());
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

it("keeps a local attachment and its editor alive while presentation is suspended", async () => {
  const h = mount();
  let finish!: (value: {
    name: string;
    url: string;
    type: string;
    size: number;
    sha256: string;
  }) => void;
  const gate = new Promise<{
    name: string;
    url: string;
    type: string;
    size: number;
    sha256: string;
  }>((resolve) => {
    finish = resolve;
  });
  let signal!: AbortSignal;
  const upload = vi.fn(
    (_file: File, _channel: string, current: AbortSignal) => {
      signal = current;
      return gate;
    },
  );
  h.retarget({ session: { ...h.session, attachments: { upload } } });
  const editor = h.input();
  h.fill("kept with upload");
  fireEvent.change(screen.getByLabelText("Choose attachments"), {
    target: { files: [new NodeFile(["notes"], "notes.txt")] },
  });
  h.present(false);
  expect(upload).not.toHaveBeenCalled();
  expect(editor.isConnected).toBe(true);
  expect(editor).toHaveValue("kept with upload");

  h.present(true);
  expect(h.input()).toBe(editor);
  fireEvent.submit(
    screen.getByRole("form", { name: "Send a message to General" }),
  );
  await waitFor(() => expect(upload).toHaveBeenCalledOnce());
  try {
    expect(signal.aborted).toBe(false);
  } finally {
    await act(async () =>
      finish({
        name: "notes.txt",
        url: "https://relay.test/media/notes.txt",
        type: "text/plain",
        size: 5,
        sha256: "a".repeat(64),
      }),
    );
  }
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "kept with upload",
    [],
    [
      {
        name: "notes.txt",
        url: "https://relay.test/media/notes.txt",
        type: "text/plain",
        size: 5,
        sha256: "a".repeat(64),
      },
    ],
  );
  expect(signal.aborted).toBe(false);
  expect(upload).toHaveBeenCalledOnce();
});

it("dismisses completion observations without reopening them on recovery", async () => {
  const h = mount();
  act(() => h.input().focus());
  h.fill("!query");
  h.publish(h.completionRequests.length - 1, "Completed choice");
  expect(screen.getByText("Completed choice")).toBeInTheDocument();
  const editor = h.input();
  h.present(false);
  expect(document.body.textContent).not.toContain("Completed choice");
  h.present(true);
  expect(h.input()).toBe(editor);
  expect(editor).toHaveValue("!query");
  expect(document.body.textContent).not.toContain("Completed choice");
});

it.each([undefined, "root"])(
  "notifies draft retirement only after accepted %s cleanup persists, retrying without Send",
  async (threadRootId) => {
    const retired = vi.fn();
    const h = mount({
      ...(threadRootId ? { threadRootId } : {}),
      onDraftSaved: retired,
    });
    h.fill("Accepted once");
    act(() => h.input().blur());
    const key = threadRootId
      ? `draft:channel:thread:${threadRootId}`
      : "draft:channel";
    const stored = `buzz-view.v1:${JSON.stringify(["scope", key])}`;
    const setItem = Storage.prototype.setItem;
    const fail = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, key, value) {
        if (key === stored) throw Error("no space");
        setItem.call(this, key, value);
      });
    try {
      await h.user.click(screen.getByRole("button", { name: "Send message" }));
      expect(h.onSend).toHaveBeenCalledOnce();
      expect(retired).not.toHaveBeenCalled();
      expect(h.input()).toHaveValue("");
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeDisabled();
      fireEvent.submit(screen.getByRole("form"));
      expect(
        threadRootId ? h.messages.reply : h.messages.send,
      ).toHaveBeenCalledOnce();
    } finally {
      fail.mockRestore();
    }
    await h.user.click(
      screen.getByRole("button", { name: "Retry draft cleanup" }),
    );
    // The retried cleanup still names the send it followed.
    expect(retired).toHaveBeenCalledExactlyOnceWith(
      threadRootId ? "reply-id" : "channel-id",
    );
    expect(h.onSend).toHaveBeenCalledOnce();
    expect(readView("scope", key, "")).toMatchObject({ text: "" });
  },
);

it("names a queued Solo send from the retried cleanup of the draft it cleared", async () => {
  localStorage.setItem("buzz-follow-up-behavior.v1", "queue");
  const retired = vi.fn();
  const h = mount({ onDraftSaved: retired });
  h.setLibrary([{ pubkey: first.pubkey, name: "Honey" }]);
  const listeners = new Set<() => void>();
  let state = "working";
  const snapshot = () => ({
    status: "unavailable",
    records: [],
    turns: [],
    typing: [],
    local: [
      {
        agent: first.pubkey,
        channelId: "channel",
        messageId: "previous",
        state,
        scope: "scope",
        threadRootId: "",
        startedAt: 1,
      },
    ],
  });
  let activity = snapshot();
  // A store snapshot keeps its identity until the store changes.
  const channelList = {
    status: "ready",
    channels: [
      {
        id: "channel",
        channelType: "solo",
        creator: "viewer",
        archived: false,
        readOnly: false,
      },
    ],
  };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      viewer: "viewer",
      channels: { ...h.session.channels, list: () => channelList },
      channelWrites: {
        refreshMembership: async () => ({
          id: "channel",
          members: [first.pubkey],
        }),
        addAgents: vi.fn(),
      },
      agentActivity: {
        activate: () => () => {},
        snapshot: () => activity,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    } as unknown as RelaySession,
  });
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertText("Follow up");
  });
  await choicesLoaded();
  await waitFor(() =>
    expect(readView("scope", "draft:channel", "")).toMatchObject({
      text: "@Honey Follow up",
    }),
  );
  const stored = 'buzz-view.v1:["scope","draft:channel"]';
  const setItem = Storage.prototype.setItem;
  const fail = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, key, value) {
      if (key === stored) throw Error("no space");
      setItem.call(this, key, value);
    });
  try {
    h.submit();
    // Queued behind the working agent, with its cleared draft unsaved.
    await screen.findByRole("region", { name: "Queued follow-ups" });
    await screen.findByRole("button", { name: "Retry draft cleanup" });
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(retired).not.toHaveBeenCalled();
    act(() => {
      state = "done";
      activity = snapshot();
      for (const listener of listeners) listener();
    });
    await waitFor(() =>
      expect(h.onSend).toHaveBeenCalledExactlyOnceWith("channel-id"),
    );
    expect(retired).not.toHaveBeenCalled();
  } finally {
    fail.mockRestore();
  }
  await h.user.click(
    screen.getByRole("button", { name: "Retry draft cleanup" }),
  );
  // The cleanup names the send the queue published after the draft cleared.
  expect(retired).toHaveBeenCalledExactlyOnceWith("channel-id");
  expect(readView("scope", "draft:channel", "")).toMatchObject({ text: "" });
});

it.each([false, true])(
  "allows successive sends with no saved revision while writes fail (remembered agent: %s)",
  async (remembered) => {
    const retired = vi.fn();
    const h = mount({ onDraftSaved: retired });
    h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
    const key = 'buzz-view.v1:["scope","draft:channel"]';
    const original = Storage.prototype.setItem;
    const fail = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, name, value) {
        if (name === key) throw Error("full");
        original.call(this, name, value);
      });
    try {
      h.fill("First message");
      if (remembered)
        await h.user.click(screen.getByRole("button", { name: "First Honey" }));
      await h.user.click(screen.getByRole("button", { name: "Send message" }));
      expect(h.messages.send).toHaveBeenCalledOnce();
      expect(h.input()).toHaveValue(remembered ? "@Honey " : "");
      expect(h.input()).not.toHaveAttribute("contenteditable", "false");
      expect(
        screen.queryByRole("button", { name: "Retry draft cleanup" }),
      ).not.toBeInTheDocument();
      expect(localStorage.getItem(key)).toBeNull();
      // Remembered agents are in memory, not a draft, so the failed
      // absence-only cleanup is tolerated either way.
      expect(retired).toHaveBeenCalledTimes(1);
      // Keep the actual inline recipient while appending new work.
      if (remembered) await h.user.keyboard("Second message");
      else h.fill("Second message");
      await h.user.click(screen.getByRole("button", { name: "Send message" }));
      expect(h.messages.send).toHaveBeenCalledTimes(2);
      expect(h.messages.send.mock.calls[1]?.[1]).toContain("Second message");
      expect(h.messages.send.mock.calls[1]?.[2]).toEqual(
        remembered ? [first.pubkey] : [],
      );
      expect(localStorage.getItem(key)).toBeNull();
      expect(retired).toHaveBeenCalledTimes(2);
      // Failed absence-only cleanup must not leave a Solo draft recovery lock.
      h.retarget({ channelId: "other" });
      h.retarget({ channelId: "channel" });
      h.fill("After remount");
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeEnabled();
      expect(
        screen.queryByRole("button", { name: "Retry draft cleanup" }),
      ).not.toBeInTheDocument();
    } finally {
      fail.mockRestore();
    }
  },
);

it.each([false, true])(
  "still saves the replacement of an absent draft when writes recover (remembered: %s)",
  async (remembered) => {
    const retired = vi.fn();
    const h = mount({ onDraftSaved: retired });
    h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
    const fail = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw Error("full");
      });
    try {
      h.fill("Previously unsaved text");
      if (remembered)
        await h.user.click(screen.getByRole("button", { name: "First Honey" }));
      expect(
        localStorage.getItem('buzz-view.v1:["scope","draft:channel"]'),
      ).toBeNull();
      h.messages.send.mockImplementationOnce(() => {
        fail.mockRestore();
        return "accepted";
      });
      await h.user.click(screen.getByRole("button", { name: "Send message" }));
      expect(readView("scope", "draft:channel", "missing")).toMatchObject({
        text: "",
      });
      expect(h.input()).toHaveValue(remembered ? "@Honey " : "");
      expect(retired).toHaveBeenCalledExactlyOnceWith("accepted");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      fail.mockRestore();
    }
  },
);

it.each(["captured", "cleanup"])(
  "retains accepted recovery when the %s saved revision is unreadable",
  async (unreadable) => {
    const key = 'buzz-view.v1:["scope","draft:channel"]';
    let blocked = unreadable === "captured";
    const getItem = Storage.prototype.getItem;
    const read = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(function (this: Storage, name) {
        if (name === key && blocked) throw Error("unreadable");
        return getItem.call(this, name);
      });
    const write = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw Error("full");
      });
    try {
      const retired = vi.fn();
      const h = mount({ onDraftSaved: retired });
      h.fill("Accepted but storage cannot be verified");
      h.messages.send.mockImplementationOnce(() => {
        blocked = true;
        return "accepted";
      });
      await h.user.click(screen.getByRole("button", { name: "Send message" }));
      expect(h.messages.send).toHaveBeenCalledOnce();
      expect(retired).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeDisabled();
      await h.user.click(
        screen.getByRole("button", { name: "Retry draft cleanup" }),
      );
      expect(
        screen.getByRole("button", { name: "Retry draft cleanup" }),
      ).toBeVisible();
      expect(h.messages.send).toHaveBeenCalledOnce();
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  },
);

it.each([false, true])(
  "preserves a newer saved revision when accepted cleanup races a replacement (event: %s)",
  async (notify) => {
    const retired = vi.fn();
    const h = mount({ onDraftSaved: retired });
    h.fill("Send this body");
    h.messages.send.mockImplementationOnce(() => {
      const key = 'buzz-view.v1:["scope","draft:channel"]';
      localStorage.setItem(key, JSON.stringify("Newer saved work"));
      if (notify)
        window.dispatchEvent(
          new StorageEvent("storage", { storageArea: localStorage, key }),
        );
      return "accepted";
    });
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    expect(h.messages.send).toHaveBeenCalledOnce();
    expect(h.onSend).toHaveBeenCalledExactlyOnceWith("accepted");
    expect(retired).not.toHaveBeenCalled();
    expect(readView("scope", "draft:channel", "")).toBe("Newer saved work");
    expect(h.input()).toHaveValue("Newer saved work");
  },
);

it("saves a burst of 20 keystrokes once after 300 ms of quiet", () => {
  const h = mount();
  const write = vi.spyOn(Storage.prototype, "setItem");
  const sidebar = vi.fn();
  const otherDraft = vi.fn();
  const ownDraft = vi.fn();
  const stops = [
    subscribeView("scope", sidebar, "channel-sidebar"),
    subscribeView("scope", otherDraft, "draft:other"),
    subscribeView("scope", ownDraft, "draft:channel"),
  ];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const text = "abcdefghijklmnopqrst";
    for (let length = 1; length <= text.length; length++) {
      h.fill(text.slice(0, length));
      if (length < text.length) act(() => vi.advanceTimersByTime(25));
    }
    expect(h.input()).toHaveValue(text);
    act(() => vi.advanceTimersByTime(299));
    expect(write).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(write).toHaveBeenCalledTimes(1);
    expect(ownDraft).toHaveBeenCalledExactlyOnceWith("draft:channel");
    expect(sidebar).not.toHaveBeenCalled();
    expect(otherDraft).not.toHaveBeenCalled();
    expect(readView("scope", "draft:channel", "")).toMatchObject({ text });
  } finally {
    for (const stop of stops) stop();
    vi.useRealTimers();
    write.mockRestore();
  }
});

it.each(["blur", "hide", "visibilitychange", "pagehide", "unmount", "send"])(
  "flushes a draft before %s",
  (boundary) => {
    const h = mount();
    h.fill("Recover this draft");
    const saved = () => readView("scope", "draft:channel", null);
    expect(saved()).toBeNull();

    if (boundary === "blur") act(() => h.input().blur());
    else if (boundary === "hide") h.present(false);
    else if (boundary === "visibilitychange") {
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden");
      try {
        fireEvent(document, new Event("visibilitychange"));
      } finally {
        visibility.mockRestore();
      }
    } else if (boundary === "pagehide")
      act(() => window.dispatchEvent(new Event("pagehide")));
    else if (boundary === "unmount") h.unmount();
    else {
      h.messages.send.mockImplementationOnce(() => {
        expect(saved()).toMatchObject({ text: "Recover this draft" });
        throw new Error("Outbox rejected the send");
      });
      h.submit();
      expect(h.messages.send).toHaveBeenCalledOnce();
    }

    expect(saved()).toMatchObject({ text: "Recover this draft" });
  },
);

it.each([true, false])(
  "reopens an unflushed edit after another window wins the save (event delivered: %s)",
  (notify) => {
    const h = mount();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      h.fill("Local work");
      const key = 'buzz-view.v1:["scope","draft:channel"]';
      localStorage.setItem(key, JSON.stringify("Saved in another window"));
      if (notify) {
        fireEvent(
          window,
          new StorageEvent("storage", { storageArea: localStorage, key }),
        );
        expect(screen.getByRole("alert")).toHaveTextContent(
          /changed elsewhere/,
        );
      }
      act(() => vi.advanceTimersByTime(300));
      expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
      expect(h.input()).toHaveValue("Local work");
      expect(readView("scope", "draft:channel", "")).toBe(
        "Saved in another window",
      );
      h.remount();
      expect(h.input()).toHaveValue("Local work");
      expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
      h.fill("Local work, revised");
      h.remount();
      expect(h.input()).toHaveValue("Local work, revised");
      expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
      expect(readView("scope", "draft:channel", "")).toBe(
        "Saved in another window",
      );

      const choice = notify ? "Keep my draft" : "Load saved draft";
      fireEvent.click(screen.getByRole("button", { name: choice }));
      h.remount();
      expect(h.input()).toHaveValue(
        notify ? "Local work, revised" : "Saved in another window",
      );
      expect(screen.queryByText(/This draft changed elsewhere/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  },
);

it("retires a conflict backup once the same version becomes canonical", () => {
  const h = mount();
  h.fill("Local work");
  act(() => h.input().blur());
  const key = 'buzz-view.v1:["scope","draft:channel"]';
  const matching = localStorage.getItem(key);
  if (matching === null) throw new Error("Expected a saved draft");

  h.fill("Edit in progress");
  h.fill("Local work");
  localStorage.setItem(key, JSON.stringify("Saved elsewhere"));
  fireEvent(
    window,
    new StorageEvent("storage", { storageArea: localStorage, key }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);

  localStorage.setItem(key, matching);
  h.remount();
  expect(h.input()).toHaveValue("Local work");
  expect(screen.queryByText(/This draft changed elsewhere/)).toBeNull();

  localStorage.setItem(key, JSON.stringify("Newer saved work"));
  h.remount();
  expect(h.input()).toHaveValue("Newer saved work");
  expect(screen.queryByText(/This draft changed elsewhere/)).toBeNull();
});

it.each([
  "storage event",
  "delayed storage event",
  "same-window clear",
  "after reopening a conflict",
  "while composer is closed",
])("does not restore a deleted conflict version (%s)", (path) => {
  const key = 'buzz-view.v1:["scope","draft:channel"]';
  const signal = (oldValue: string | null, newValue: string | null) =>
    fireEvent(
      window,
      new StorageEvent("storage", {
        storageArea: localStorage,
        key,
        oldValue,
        newValue,
      }),
    );
  const h = mount();
  h.fill("Local work");
  saveInFocus(h.input());
  const local = localStorage.getItem(key);
  if (local === null) throw new Error("Expected a saved draft");
  const peer = JSON.stringify("Saved elsewhere");
  localStorage.setItem(key, peer);
  signal(local, peer);
  expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);

  if (path === "after reopening a conflict") h.remount();
  localStorage.setItem(key, local);
  if (path === "while composer is closed") h.unmount();
  if (
    path === "same-window clear" ||
    path === "while composer is closed" ||
    path === "after reopening a conflict"
  )
    act(() => clearDraft({ scope: "scope" }, "draft:channel"));
  else {
    if (path === "storage event") signal(peer, local);
    localStorage.removeItem(key);
    if (path === "delayed storage event") signal(peer, local);
    signal(local, null);
  }

  if (path === "after reopening a conflict") {
    expect(h.input()).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Keep my draft" })).toBeNull();
  }
  if (path !== "while composer is closed") h.remount();
  const reopened = path === "while composer is closed" ? mount() : h;
  expect(reopened.input()).toHaveValue("");
  expect(screen.queryByText(/This draft changed elsewhere/)).toBeNull();
});

it.each([false, true])(
  "reopens an already saved local version after a peer save (cursor read fails: %s)",
  (cursorReadFails) => {
    const h = mount();
    h.fill("Local work");
    const getItem = Storage.prototype.getItem;
    const read = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(function (this: Storage, key: string) {
        if (cursorReadFails && key.startsWith("buzz-ret.v1:"))
          throw new Error("Retirement history unavailable");
        return getItem.call(this, key);
      });
    try {
      saveInFocus(h.input());
    } finally {
      read.mockRestore();
    }
    expect(readView("scope", "draft:channel", null)).toMatchObject({
      text: "Local work",
    });
    act(() => writeView("scope", "draft:channel", "Saved elsewhere"));
    expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);

    h.remount();
    expect(h.input()).toHaveValue("Local work");
    expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
    expect(readView("scope", "draft:channel", "")).toBe("Saved elsewhere");
  },
);

it.each([false, true])(
  "retires a peer's sent draft while preserving a distinct pending edit (%s)",
  async (pending) => {
    const firstWindow = mount();
    firstWindow.fill("Saved to send");
    act(() => firstWindow.input().blur());
    const secondWindow = mount();
    if (pending)
      secondWindow.messages.send.mockImplementationOnce(() => {
        // Another browser window can edit without moving this window's focus.
        const field = firstWindow.input();
        field.value = "My next draft";
        fireEvent.input(field);
        return "accepted-id";
      });

    secondWindow.submit();
    await waitFor(() =>
      expect(secondWindow.messages.send).toHaveBeenCalledOnce(),
    );
    await waitFor(() => expect(secondWindow.input()).toHaveValue(""));
    expect(firstWindow.input()).toHaveValue(pending ? "My next draft" : "");
    firstWindow.remount();
    expect(firstWindow.input()).toHaveValue(pending ? "My next draft" : "");
    const choose = within(firstWindow.container).queryByRole("button", {
      name: "Keep my draft",
    });
    if (pending) expect(choose).toBeInTheDocument();
    else expect(choose).toBeNull();
  },
);

it("can recover text entered again after an earlier deletion", () => {
  const h = mount();
  h.fill("Local work");
  act(() => h.input().blur());
  act(() => clearDraft({ scope: "scope" }, "draft:channel"));
  h.remount();
  expect(h.input()).toHaveValue("");

  h.fill("Local work");
  saveInFocus(h.input());
  act(() => writeView("scope", "draft:channel", "Saved elsewhere"));
  h.remount();
  expect(h.input()).toHaveValue("Local work");
  expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
});

it.each(["storage quota", "history limit"] as const)(
  "recovers a distinct unsent edit after retirement history loses detail (%s)",
  (reason) => {
    const scope = "scope";
    const key = "draft:channel";
    const h = mount();
    h.fill("My unsent work");
    act(() => writeView(scope, key, "x"));
    expect(screen.getByRole("button", { name: "Keep my draft" })).toBeVisible();

    if (reason === "storage quota") {
      const setItem = Storage.prototype.setItem;
      const write = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(function (this: Storage, name, value) {
          if (
            this === localStorage &&
            value.length > JSON.stringify("x").length
          )
            throw new DOMException(
              "Storage quota exceeded",
              "QuotaExceededError",
            );
          setItem.call(this, name, value);
        });
      try {
        act(() => clearDraft({ scope }, key));
        expect(viewRevision(scope, key)).toBeNull();
      } finally {
        write.mockRestore();
      }
      expect(h.input()).toHaveValue("My unsent work");
      h.unmount();
    } else {
      h.unmount();
      for (let index = 0; index < 33; index++) {
        writeView(scope, key, `Other draft ${index}`);
        clearDraft({ scope }, key);
      }
    }

    expect(mount().input()).toHaveValue("My unsent work");
    expect(screen.getByRole("button", { name: "Keep my draft" })).toBeVisible();
  },
);

it("clears a saved draft while storage is full", () => {
  const h = mount();
  h.fill("Local work");
  act(() => h.input().blur());
  const setItem = Storage.prototype.setItem;
  const write = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, key, value) {
      if (
        this === localStorage &&
        viewRevision("scope", "draft:channel") !== null
      )
        throw new DOMException("Storage quota exceeded", "QuotaExceededError");
      setItem.call(this, key, value);
    });
  try {
    act(() => clearDraft({ scope: "scope" }, "draft:channel"));
    expect(viewRevision("scope", "draft:channel")).toBeNull();
  } finally {
    write.mockRestore();
  }
});

it.each([false, true])(
  "does not recover another window's conflict after leaving the community (quota blocked first write: %s)",
  (quotaLimited) => {
    const h = mount();
    h.fill("Local work");
    act(() => writeView("scope", "draft:channel", "Saved elsewhere"));
    expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
    const key = conflictDraftKey("scope", "draft:channel");
    const backup = sessionStorage.getItem(key);
    if (backup === null) throw new Error("Expected a conflict backup");

    h.unmount();
    const setItem = Storage.prototype.setItem;
    const write = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, name, value) {
        if (
          quotaLimited &&
          this === localStorage &&
          readView("scope", "draft:channel", null)
        )
          throw new DOMException(
            "Storage quota exceeded",
            "QuotaExceededError",
          );
        setItem.call(this, name, value);
      });
    try {
      clearViewScope("scope");
    } finally {
      write.mockRestore();
    }
    // Leaving in another window cannot access this window's session storage.
    sessionStorage.setItem(key, backup);
    const reopened = mount();
    expect(reopened.input()).toHaveValue("");
    expect(screen.queryByText(/This draft changed elsewhere/)).toBeNull();
  },
);

it("reports a failed Keep my draft save and leaves both choices available", () => {
  const h = mount();
  h.fill("Local work");
  act(() => writeView("scope", "draft:channel", "Saved elsewhere"));
  const write = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementationOnce(() => {
      throw new DOMException("Storage quota exceeded", "QuotaExceededError");
    });
  try {
    fireEvent.click(screen.getByRole("button", { name: "Keep my draft" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/could not save/i);
    expect(h.input()).toHaveValue("Local work");
    fireEvent.click(screen.getByRole("button", { name: "Load saved draft" }));
    expect(h.input()).toHaveValue("Saved elsewhere");
    expect(screen.queryByText(/could not save/i)).toBeNull();
  } finally {
    write.mockRestore();
  }
});

it("accepts another window's identical draft without an extra write or a conflict", () => {
  const key = 'buzz-view.v1:["scope","draft:channel"]';
  const first = mount();
  first.fill("Same text");
  first.unmount();
  const saved = localStorage.getItem(key);
  if (saved === null)
    throw new Error("The first composer did not save its draft");
  localStorage.removeItem(key);

  const h = mount();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    h.fill("Same text");
    localStorage.setItem(key, saved);
    const write = vi.spyOn(Storage.prototype, "setItem");
    try {
      fireEvent(
        window,
        new StorageEvent("storage", { storageArea: localStorage, key }),
      );
      act(() => vi.advanceTimersByTime(300));
      expect(write).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(h.input()).toHaveValue("Same text");
    } finally {
      write.mockRestore();
    }
  } finally {
    vi.useRealTimers();
  }
});

it("empties for a draft cleared elsewhere, and a stale composer never restores it", () => {
  writeView("scope", "draft:channel", "Saved draft");
  const h = mount();
  expect(h.input()).toHaveValue("Saved draft");
  act(() => clearDraft({ scope: "scope" }, "draft:channel"));
  expect(h.input()).toHaveValue("");

  // Typed and saved here, and the user has left the editor: nothing local is
  // left to protect.
  h.fill("Edited here");
  act(() => h.input().blur());
  act(() => clearDraft({ scope: "scope" }, "draft:channel"));
  expect(h.input()).toHaveValue("");
  h.remount();
  expect(h.input()).toHaveValue("");
  expect(screen.queryByText(/This draft changed elsewhere/)).toBeNull();

  // An edit that has not reached storage is kept behind the conflict.
  h.fill("Saved revision");
  act(() => h.input().blur());
  h.fill("Edited here, still typing");
  act(() => clearDraft({ scope: "scope" }, "draft:channel"));
  h.remount();
  expect(h.input()).toHaveValue("Edited here, still typing");
  expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
  expect(viewRevision("scope", "draft:channel")).toBeNull();
  // Only the user's choice puts the kept text back over the clear.
  fireEvent.click(screen.getByRole("button", { name: "Keep my draft" }));
  expect(readView("scope", "draft:channel", null)).toMatchObject({
    text: "Edited here, still typing",
  });
  expect(h.input()).toHaveValue("Edited here, still typing");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("holds a conflict raised around a failed send until the user resolves it", async () => {
  const h = mount();
  h.fill("Unsent body");
  // Another composer changes the draft while this send is in flight, and the
  // send then fails: the typed text was saved, so only the conflict keeps it.
  h.messages.send.mockImplementationOnce(() => {
    writeView("scope", "draft:channel", "Changed elsewhere");
    throw Error("outbox full");
  });
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).toHaveBeenCalledOnce();
  expect(screen.getByText(/changed elsewhere/)).toBeVisible();
  expect(h.input()).toHaveValue("Unsent body");
  expect(h.input()).not.toHaveFocus();
  // Later notifications for the scope, an unrelated key and the late storage
  // event for this one, leave the choice with the user.
  act(() => writeView("scope", "draft:other", "Unrelated"));
  act(() => {
    window.dispatchEvent(
      new StorageEvent("storage", {
        storageArea: localStorage,
        key: 'buzz-view.v1:["scope","draft:channel"]',
      }),
    );
  });
  expect(screen.getByText(/changed elsewhere/)).toBeVisible();
  expect(h.input()).toHaveValue("Unsent body");
  expect(readView("scope", "draft:channel", "")).toBe("Changed elsewhere");
  await h.user.click(screen.getByRole("button", { name: "Keep my draft" }));
  expect(h.input()).toHaveValue("Unsent body");
  expect(readView("scope", "draft:channel", "")).toMatchObject({
    text: "Unsent body",
  });
  expect(screen.queryByText(/changed elsewhere/)).not.toBeInTheDocument();
});

it("keeps the draft when a failed Solo send's storage event arrives after the failure", async () => {
  const h = mount();
  const channel = {
    id: "channel",
    channelType: "solo",
    members: [first.pubkey],
  };
  const list = { status: "ready", channels: [channel] };
  const library = { status: "ready", identities: [first] };
  let fail = () => {};
  const refreshMembership = vi.fn(
    () =>
      new Promise<typeof channel>((_resolve, reject) => {
        fail = () => reject(new Error("Membership not confirmed"));
      }),
  );
  h.retarget({
    soloConversation: true,
    session: {
      ...h.session,
      channels: { list: () => list, subscribeList: () => () => {} },
      agentLibrary: {
        snapshot: () => library,
        subscribe: () => () => {},
      },
      channelWrites: { refreshMembership, addAgents: vi.fn() },
    } as unknown as RelaySession,
  });
  h.fill("Unsent body");
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  const body = h.input().value;
  expect(body).toContain("Unsent body");
  h.submit();
  await waitFor(() => expect(refreshMembership).toHaveBeenCalledOnce());
  // The user switches windows and edits the shared draft there. This window
  // has not handled the storage event when the membership refresh rejects.
  act(() => (document.activeElement as HTMLElement).blur());
  expect(document.body).toHaveFocus();
  const key = 'buzz-view.v1:["scope","draft:channel"]';
  localStorage.setItem(key, JSON.stringify("Edited in another window"));
  await act(async () => fail());
  expect(await screen.findByText("Membership not confirmed")).toBeVisible();
  expect(h.messages.send).not.toHaveBeenCalled();
  act(() => {
    window.dispatchEvent(
      new StorageEvent("storage", { storageArea: localStorage, key }),
    );
  });
  expect(h.input()).toHaveValue(body);
  expect(screen.getByText(/changed elsewhere/)).toBeVisible();
  expect(readView("scope", "draft:channel", "")).toBe(
    "Edited in another window",
  );
  await h.user.click(screen.getByRole("button", { name: "Keep my draft" }));
  expect(h.input()).toHaveValue(body);
  expect(readView("scope", "draft:channel", "")).toMatchObject({
    text: expect.stringContaining("Unsent body"),
  });
  expect(screen.queryByText(/changed elsewhere/)).not.toBeInTheDocument();
});

it("keeps an open link dialog and the draft under it when the draft changes in another window", () => {
  const h = mount();
  h.fill("docs");
  const editor = h.input();
  act(() => editor.setSelectionRange(0, 4));
  fireEvent.click(screen.getByRole("button", { name: "Toggle formatting" }));
  fireEvent.click(screen.getByRole("button", { name: /^Link/ }));
  const url = screen.getByRole("textbox", { name: "URL" });
  fireEvent.change(url, { target: { value: "http://example.com/docs" } });
  act(() => url.focus());
  expect(url).toHaveFocus();
  const key = 'buzz-view.v1:["scope","draft:channel"]';
  act(() => {
    localStorage.setItem(key, JSON.stringify("Saved in another window"));
    window.dispatchEvent(
      new StorageEvent("storage", { storageArea: localStorage, key }),
    );
  });
  expect(screen.getByRole("dialog", { name: "Add link" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "URL" })).toHaveValue(
    "http://example.com/docs",
  );
  expect(editor).toHaveValue("docs");
  // The link edit finishes on the draft it was opened for; the choice between
  // the two drafts is then the user's.
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(h.input().innerHTML).toContain("http://example.com/docs");
  expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
  expect(readView("scope", "draft:channel", "")).toBe(
    "Saved in another window",
  );
  fireEvent.click(screen.getByRole("button", { name: "Keep my draft" }));
  expect(JSON.stringify(readView("scope", "draft:channel", null))).toContain(
    "http://example.com/docs",
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each([
  ["follows", "the editor is not focused", "blurred"],
  ["follows", "its window is not focused", "background"],
  [
    "keeps its text behind the conflict for",
    "the editor is focused",
    "focused",
  ],
  [
    "keeps its text behind the conflict for",
    "one of its controls is focused",
    "control",
  ],
] as const)(
  "%s a draft saved in another window when %s",
  (_outcome, _when, focus) => {
    const h = mount();
    h.fill("first half");
    if (focus === "blurred") act(() => h.input().blur());
    else if (focus === "control") {
      // Leaving the editor for one of its controls saves the draft.
      const send = screen.getByRole("button", { name: "Send message" });
      act(() => send.focus());
      expect(send).toHaveFocus();
    } else {
      saveInFocus(h.input());
      expect(h.input()).toHaveFocus();
    }
    // Another window keeps its editor as the active element while the user
    // works elsewhere; only the window's own focus tells the two apart.
    const windowFocus = vi
      .spyOn(document, "hasFocus")
      .mockReturnValue(focus !== "background");
    try {
      const key = 'buzz-view.v1:["scope","draft:channel"]';
      act(() => {
        localStorage.setItem(key, JSON.stringify("Finished elsewhere"));
        window.dispatchEvent(
          new StorageEvent("storage", { storageArea: localStorage, key }),
        );
      });
      if (focus === "blurred" || focus === "background") {
        expect(h.input()).toHaveValue("Finished elsewhere");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        return;
      }
      expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
      expect(h.input()).toHaveValue("first half");
      // Typing on does not overwrite the other window's draft.
      h.fill("first half, still here");
      expect(readView("scope", "draft:channel", "")).toBe("Finished elsewhere");
      fireEvent.click(screen.getByRole("button", { name: "Keep my draft" }));
      expect(readView("scope", "draft:channel", "")).toMatchObject({
        text: "first half, still here",
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      windowFocus.mockRestore();
    }
  },
);

it("follows a draft changed elsewhere in a focused editor that was never typed in", () => {
  writeView("scope", "draft:channel", "Saved draft");
  const h = mount();
  act(() => h.input().focus());
  expect(h.input()).toHaveFocus();
  act(() => writeView("scope", "draft:channel", "Saved elsewhere"));
  expect(h.input()).toHaveValue("Saved elsewhere");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("follows a draft changed elsewhere in a focused editor the user emptied", () => {
  const h = mount();
  h.fill("Typed here");
  h.fill("");
  saveInFocus(h.input());
  expect(h.input()).toHaveFocus();
  act(() => writeView("scope", "draft:channel", "Saved elsewhere"));
  expect(h.input()).toHaveValue("Saved elsewhere");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps a staged forward in a focused composer with no typed text when the draft changes elsewhere", () => {
  writeView("scope", "draft:channel", {
    text: "",
    recipients: [],
    forward: {
      version: 1,
      origin: "https://another.example",
      channelId: "private",
      id: "c".repeat(64),
    },
  });
  const h = mount();
  const forward = () =>
    screen.queryByRole("button", { name: "Remove forwarded message" });
  expect(forward()).toBeInTheDocument();
  // Typed in and emptied again: only the forward is left.
  h.fill("note");
  h.fill("");
  saveInFocus(h.input());
  expect(h.input()).toHaveFocus();
  expect(readView("scope", "draft:channel", null)).toMatchObject({
    text: "",
    forward: { id: "c".repeat(64) },
  });
  act(() => writeView("scope", "draft:channel", "Saved elsewhere"));
  expect(forward()).toBeInTheDocument();
  expect(h.input()).toHaveValue("");
  expect(screen.getByText(/changed elsewhere/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Keep my draft" }));
  expect(readView("scope", "draft:channel", null)).toMatchObject({
    text: "",
    forward: { id: "c".repeat(64) },
  });
  expect(forward()).toBeInTheDocument();
});

it("follows a draft changed elsewhere in the focused follow-up a send left with remembered agents", async () => {
  const h = mount();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  h.fill("First message");
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).toHaveBeenCalledOnce();
  // The follow-up holds the remembered agent, which the user did not type.
  expect(h.input()).toHaveValue("@Honey ");
  expect(h.input()).toHaveFocus();
  act(() => writeView("scope", "draft:channel", "Saved elsewhere"));
  expect(h.input()).toHaveValue("Saved elsewhere");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each(["edit", "send", "clear", "clearDraft"] as const)(
  "follows a %s from another composer on the same draft without a conflict",
  async (change) => {
    const a = mount();
    const b = mount({ session: a.session });
    const save = (h: typeof a) => act(() => h.input().blur());
    a.fill("first half");
    save(a);
    expect(b.input()).toHaveValue("first half");
    if (change === "edit") {
      b.fill("first half, second half");
      save(b);
    } else if (change === "clear") {
      b.fill("");
      save(b);
    } else if (change === "clearDraft") {
      // Cleared from a list beside the composers, as Drafts & sent does.
      act(() => b.input().focus());
      act(() => clearDraft({ scope: "scope" }, "draft:channel"));
      expect(b.input()).toHaveValue("");
    } else {
      b.fill("Finished in the other composer");
      await b.user.click(
        within(b.container).getByRole("button", { name: "Send message" }),
      );
      expect(a.messages.send).toHaveBeenCalledOnce();
      expect(b.input()).toHaveValue("");
    }
    expect(a.input()).toHaveValue(
      change === "edit" ? "first half, second half" : "",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      within(a.container).queryByRole("button", { name: "Load saved draft" }),
    ).not.toBeInTheDocument();
    // Neither composer is left stale: the next edit saves and is followed.
    a.fill("Typed next");
    save(a);
    expect(readView("scope", "draft:channel", null)).toMatchObject({
      text: "Typed next",
    });
    expect(b.input()).toHaveValue("Typed next");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  },
);

it("compares before local edits and Send even if the storage event has not arrived", async () => {
  const h = mount();
  h.fill("Local body");
  localStorage.setItem(
    'buzz-view.v1:["scope","draft:channel"]',
    JSON.stringify("Saved elsewhere"),
  );
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
  h.fill("Continue local edits");
  expect(readView("scope", "draft:channel", "")).toBe("Saved elsewhere");
  await h.user.click(screen.getByRole("button", { name: "Load saved draft" }));
  expect(h.input()).toHaveValue("Saved elsewhere");
});

it("holds a conflict raised by the send-start guard through an unrelated write", async () => {
  const h = mount();
  h.fill("Local body");
  localStorage.setItem(
    'buzz-view.v1:["scope","draft:channel"]',
    JSON.stringify("Saved elsewhere"),
  );
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
  // The typed text was saved before the guard ran and focus has left the
  // composer, so only the shown conflict keeps it. The conflict disabled the
  // Send button the click focused: a browser moves focus to the page then,
  // but jsdom keeps it on the button and cannot blur a disabled control.
  act(() => {
    h.input().focus();
    h.input().blur();
  });
  expect(document.body).toHaveFocus();
  act(() => writeView("scope", "draft:other", "Unrelated"));
  expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/);
  expect(h.input()).toHaveValue("Local body");
  expect(readView("scope", "draft:channel", "")).toBe("Saved elsewhere");
  await h.user.click(screen.getByRole("button", { name: "Keep my draft" }));
  expect(h.input()).toHaveValue("Local body");
  expect(readView("scope", "draft:channel", "")).toMatchObject({
    text: "Local body",
  });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("saves a content-free conflict trace and preserves Keep my draft", async () => {
  const h = mount();
  h.fill("Private local body");
  act(() => h.input().blur());
  const invoke = vi.fn().mockRejectedValue(new Error("unavailable"));
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  try {
    localStorage.setItem(
      'buzz-view.v1:["scope","draft:channel"]',
      JSON.stringify("Private saved body"),
    );
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    const [command, payload] = invoke.mock.calls.at(-1) ?? [];
    expect(command).toBe("draft_diagnostics_save");
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toMatch(/Private|scope|channel|text|recipients/);
    expect(payload).toMatchObject({
      records: expect.arrayContaining([
        expect.objectContaining({
          operation: "send-start-conflict",
          expected: "object",
          current: "string",
          sameExpected: false,
          sameNext: false,
        }),
      ]),
    });
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    await h.user.click(screen.getByRole("button", { name: "Keep my draft" }));
    expect(h.input()).toHaveValue("Private local body");
    expect(readView("scope", "draft:channel", "")).toMatchObject({
      text: "Private local body",
    });
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the original draft after synchronous outbox rejection without a persistence callback", async () => {
  const retired = vi.fn();
  const h = mount({ onDraftSaved: retired });
  h.fill("Rejected body");
  h.messages.send.mockImplementationOnce(() => {
    throw Error("outbox full");
  });
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.onSend).not.toHaveBeenCalled();
  expect(retired).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue("Rejected body");
  expect(readView("scope", "draft:channel", "")).toMatchObject({
    text: "Rejected body",
  });
  expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
});

it("does not restore accepted cleanup over a replacement made while the composer was closed", async () => {
  const h = mount();
  h.fill("Already accepted");
  act(() => h.input().blur());
  const fail = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("full");
  });
  try {
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    expect(
      screen.getByRole("button", { name: "Retry draft cleanup" }),
    ).toBeVisible();
  } finally {
    fail.mockRestore();
  }
  const session = h.session;
  h.unmount();
  writeView("scope", "draft:channel", "A replacement draft");
  const reopened = mount({ session });
  expect(reopened.input()).toHaveValue("A replacement draft");
  expect(
    screen.queryByRole("button", { name: "Retry draft cleanup" }),
  ).not.toBeInTheDocument();
});

it("leaves active message-edit content alone and reconciles the draft on return", () => {
  const h = mount({}, undefined, first.pubkey);
  h.setRows([editableMessage()]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  h.fill("An edit, not a draft");
  act(() => writeView("scope", "draft:channel", "Draft saved elsewhere"));
  expect(h.input()).toHaveValue("An edit, not a draft");
  expect(readView("scope", "draft:channel", "")).toBe("Draft saved elsewhere");
  fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
  expect(h.input()).toHaveValue("Draft saved elsewhere");
  expect(h.messages.send).not.toHaveBeenCalled();
});

// The draft was hidden during the edit. Leaving it returns focus to the editor,
// which does not make saved text the user's to keep; unsaved text still is.
it.each([
  ["loads", "saved"],
  ["offers", "unsaved"],
] as const)(
  "%s a draft changed elsewhere when leaving a message edit begun over a typed, %s draft",
  (_outcome, draft) => {
    const { session } = mount({}, undefined, first.pubkey);
    cleanup();
    const row = editableMessage();
    let scope: ReturnType<typeof useMessageEditScope>;
    function Probe() {
      scope = useMessageEditScope();
      return null;
    }
    render(
      <MessageEditScope>
        <Probe />
        <MessageComposer
          session={session}
          scope="scope"
          channelId="channel"
          channelName="General"
          editMessages={[row]}
        />
      </MessageEditScope>,
      { wrapper: ToastProvider },
    );
    const input = screen.getByRole<ComposerInputElement>("textbox");
    const type = (text: string) => {
      act(() => {
        input.focus();
        input.value = text;
      });
      fireEvent.input(input);
    };
    type("Typed and saved");
    act(() => input.blur());
    expect(readView("scope", "draft:channel", null)).toMatchObject({
      text: "Typed and saved",
    });
    if (draft === "unsaved") {
      const fail = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(() => {
          throw Error("full");
        });
      try {
        type("Typed and not saved");
        act(() => input.blur());
      } finally {
        fail.mockRestore();
      }
    }
    act(() => scope?.current?.(row));
    expect(input).toHaveAccessibleName("Edit message");
    act(() => writeView("scope", "draft:channel", "Draft saved elsewhere"));
    expect(input).toHaveValue("Original message");
    fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
    expect(input).toHaveFocus();
    if (draft === "unsaved") {
      expect(input).toHaveValue("Typed and not saved");
      fireEvent.click(screen.getByRole("button", { name: "Load saved draft" }));
    }
    expect(input).toHaveValue("Draft saved elsewhere");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  },
);

it.each([
  ["without", undefined],
  ["with", vi.fn()],
])("saves a submission draft %s an unsaved listener", (_, unsaved) => {
  const h = mount({
    submission: {
      draftKey: "new-draft",
      locked: false,
      disabled: false,
      unsaved,
      submit: vi.fn(),
    },
  });
  h.fill("Not sent yet");
  expect(readView("scope", "new-draft", null)).toMatchObject({
    text: "Not sent yet",
  });
  if (unsaved) expect(unsaved).toHaveBeenLastCalledWith(false);
});

it("holds an automatic restart while a submission draft could not be saved, until a later save succeeds", () => {
  const h = mount({
    submission: {
      draftKey: "new-draft",
      locked: false,
      disabled: false,
      submit: vi.fn(),
    },
  });
  const setItem = Storage.prototype.setItem;
  const full = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(function (this: Storage, key, value) {
      if (key.includes("new-draft"))
        throw new DOMException("Storage is full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
  h.fill("Only here");
  expect(unsavedEditsHeld()).toBe(true);
  full.mockRestore();
  h.fill("Only here, saved");
  expect(readView("scope", "new-draft", null)).toMatchObject({
    text: "Only here, saved",
  });
  expect(unsavedEditsHeld()).toBe(false);
});

it("does not apply ordinary draft reconciliation to submission-owned recovery", () => {
  const submit = vi.fn();
  const h = mount({
    submission: {
      draftKey: "solo-retry",
      recoveredDraft: { text: "Durable operation", recipients: [] },
      locked: true,
      disabled: false,
      submit,
    },
  });
  act(() => writeView("scope", "solo-retry", "Disposable view state"));
  expect(h.input()).toHaveValue("Durable operation");
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  expect(submit).toHaveBeenCalledExactlyOnceWith(
    {
      text: "Durable operation",
      recipients: [],
    },
    expect.objectContaining({ prepareForSend: expect.any(Function) }),
    // Outside Solo-with-agents no recipients are held apart from the text.
    undefined,
    undefined,
    undefined,
    undefined,
  );
  expect(
    screen.queryByRole("button", { name: "Load saved draft" }),
  ).not.toBeInTheDocument();
});

it("rechecks the saved revision after held Solo chat admission before submitting", async () => {
  const h = mount();
  const channel = {
    id: "channel",
    channelType: "solo",
    members: [first.pubkey],
  };
  const list = { status: "ready", channels: [channel] };
  const library = { status: "ready", identities: [first] };
  let release = () => {};
  const refreshMembership = vi.fn(
    () =>
      new Promise<typeof channel>((resolve) => {
        release = () => resolve(channel);
      }),
  );
  h.retarget({
    soloConversation: true,
    session: {
      ...h.session,
      channels: { list: () => list, subscribeList: () => () => {} },
      agentLibrary: {
        snapshot: () => library,
        subscribe: () => () => {},
      },
      channelWrites: { refreshMembership, addAgents: vi.fn() },
    } as unknown as RelaySession,
  });
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  h.submit();
  await waitFor(() => expect(refreshMembership).toHaveBeenCalledOnce());
  try {
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    // Event delivery can lag a synchronous read in another page.
    localStorage.setItem(
      'buzz-view.v1:["scope","draft:channel"]',
      JSON.stringify("New work during admission"),
    );
  } finally {
    await act(async () => release());
  }
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("changed elsewhere");
  expect(readView("scope", "draft:channel", "")).toBe(
    "New work during admission",
  );
});

it("locks the composer until the sent draft's cleanup succeeds, keeping the remembered agents in memory", async () => {
  const retired = vi.fn();
  const h = mount({ onDraftSaved: retired });
  vi.spyOn(h.session.profiles, "snapshot").mockReturnValue(
    new Map([[first.pubkey, { name: "Honey", isAgent: true }]]),
  );
  await h.user.click(screen.getByRole("button", { name: "First Honey" }));
  h.present(false);
  h.present(true);
  const fail = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("full");
  });
  try {
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    expect(h.input()).toHaveValue("@Honey ");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("form"));
    expect(h.messages.send).toHaveBeenCalledOnce();
    expect(retired).not.toHaveBeenCalled();
  } finally {
    fail.mockRestore();
  }
  await h.user.click(
    screen.getByRole("button", { name: "Retry draft cleanup" }),
  );
  expect(readView("scope", "draft:channel", "")).toEqual(emptied);
  expect(h.input()).toHaveValue("@Honey ");
  expect(retired).toHaveBeenCalledOnce();
  expect(h.messages.send).toHaveBeenCalledOnce();
});

it("batch insertion deduplicates exact keys and sends individual recipients", async () => {
  const h = mount();
  act(() =>
    expect(h.commands().insertMentions([first, second, first])).toBe(true),
  );
  expect(h.input()).toHaveValue("@Honey @Honey ");
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalled());
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([
    first.pubkey,
    second.pubkey,
  ]);
});
it("batch insertion rejects an unavailable member atomically and does not send on rejected completion", async () => {
  const h = mount({ inviteAgents: true });
  const unavailable = { pubkey: "c".repeat(64), name: "Missing" };
  h.fill("!Court");
  act(() => {
    h.completionRequests.at(-1)?.({
      items: [
        {
          id: "team",
          label: "Court",
          edit: { mentions: [first, unavailable] },
        },
      ],
    });
  });
  await h.user.keyboard("{Enter}");
  expect(h.input()).toHaveValue("!Court");
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("no longer available");
});
it.each(["disabled", "retarget", "unmount"])(
  "revokes batch commands after %s",
  (transition) => {
    const h = mount();
    const insert = h.commands().insertMentions;
    if (transition === "disabled") h.retarget({ disabled: true });
    else if (transition === "retarget") h.retarget({ channelId: "other" });
    else h.unmount();
    act(() => expect(insert([first, second])).toBe(false));
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it("keeps snapshot paste from taking the attachment slot reserved for a recording", async () => {
  const empty: readonly never[] = [];
  const tools: readonly Contribution<ComposerTool>[] = [
    {
      id: "capture",
      key: "test/capture",
      pluginId: "test",
      revision: "1",
      title: "Capture",
      component: ({ capture }) => (
        <button
          type="button"
          onClick={() =>
            capture?.(({ accept }) => (
              <button
                type="button"
                onClick={() =>
                  accept({
                    file: new File([new Uint8Array(100)], "voice-note.wav", {
                      type: "audio/wav",
                    }),
                    duration: 1,
                    waveform: [0.5],
                  })
                }
              >
                Finish recording
              </button>
            ))
          }
        >
          Start recording
        </button>
      ),
    },
  ];
  const h = await mountUploadComposer({
    media: (url) => `buzz-media://localhost/${encodeURIComponent(url)}`,
    extensions: {
      tools: { snapshot: () => tools, subscribe: () => () => {} },
      inline: { snapshot: () => empty, subscribe: () => () => {} },
      completions: { snapshot: () => empty, subscribe: () => () => {} },
    },
  });
  const picker =
    h.container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!picker) throw new Error("Missing file picker");
  fireEvent.change(picker, {
    target: {
      files: Array.from(
        { length: 9 },
        (_, i) => new File(["draft"], `draft-${i}.txt`, { type: "text/plain" }),
      ),
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
  const finish = screen.getByRole("button", { name: "Finish recording" });
  const descriptor = {
    name: "helper.agent.png",
    url: `https://relay.example.test/media/${"a".repeat(64)}.png`,
    type: "image/png",
    size: 2048,
    sha256: "a".repeat(64),
  };
  fireEvent.paste(finish, {
    clipboardData: {
      items: [],
      getData: (type: string) =>
        type === "text/html"
          ? `<a href="${descriptor.url}">Helper</a>`
          : descriptor.url,
    },
  });
  expect(
    screen.queryByRole("button", { name: "Remove helper.agent.png" }),
  ).toBeNull();
  fireEvent.click(finish);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Remove voice-note.wav" }),
    ).toBeVisible(),
  );
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  expect(h.uploadCalls[0]?.file.name).toBe("draft-0.txt");
  expect(h.publish).not.toHaveBeenCalled();
});

it.each([false, true])(
  "retains a companion draft until owner admission settles (reject=%s)",
  async (reject) => {
    const h = mount();
    const gate = deferred<string>();
    Reflect.deleteProperty(h.session, "unread");
    const send = vi.fn(() => gate.promise);
    Object.assign(h.session.messages, { send });
    h.fill("Keep until acknowledged");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(h.input()).toHaveValue("Keep until acknowledged");
    expect(h.onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    await act(async () => {
      if (reject) gate.reject(new Error("Owner rejected this send"));
      else gate.resolve("admitted");
    });
    if (reject) {
      expect(h.input()).toHaveValue("Keep until acknowledged");
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Owner rejected this send",
      );
      expect(h.onSend).not.toHaveBeenCalled();
    } else {
      expect(h.input()).toHaveValue("");
      expect(h.onSend).toHaveBeenCalledWith("admitted");
    }
  },
);

it("leads the attachments row with a draft's link cards, and a blank card alone takes no place", async () => {
  const web = {
    id: "web",
    key: "test/web",
    pluginId: "test",
    revision: "1",
    title: "Web",
    order: 100,
    drafts: true,
    matches: (url: string) => url.startsWith("https://"),
    component: ({ url }) =>
      url.includes("blank") ? <span hidden /> : <a href={url}>Card {url}</a>,
  } as Contribution<LinkPreviewRenderer>;
  const previews = [web];
  const none: readonly never[] = [];
  const h = await mountUploadComposer({
    extensions: {
      tools: { snapshot: () => none, subscribe: () => () => {} },
      inline: { snapshot: () => none, subscribe: () => () => {} },
      linkPreviews: { snapshot: () => previews, subscribe: () => () => {} },
    },
  });
  h.fill("see https://blank.example/1");
  const section = () =>
    within(h.container).getByRole("region", { hidden: true });
  await waitFor(() =>
    expect(
      h.container.querySelector("[data-link-preview-card]"),
    ).not.toBeNull(),
  );
  expect(section()).not.toBeVisible();
  expect(h.form()).not.toHaveAttribute("data-attachments");

  h.fill("see https://pages.example/1");
  await screen.findByRole("link", { name: "Card https://pages.example/1" });
  expect(section()).toBeVisible();
  expect(h.form()).toHaveAttribute("data-attachments");

  attachByPaste(h.input(), attachmentFile("pending.txt"));
  const rows = await within(
    within(h.container).getByRole("region", { name: "Attachments" }),
  ).findAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual([
    "Card https://pages.example/1",
    expect.stringContaining("pending.txt"),
  ]);
});

it("drops the attachments mark while a row-requested edit holds pending items, and a cancel restores the draft's own link card at once", async () => {
  // Arrow-up refuses to edit over pending items; the row's Edit action does not.
  const h = await mountUploadComposer({ editable: true });
  const viewer = h.owner.session.viewer;
  if (!viewer) throw new Error("Expected upload viewer");
  h.unmount();
  let scope: ReturnType<typeof useMessageEditScope>;
  function Probe() {
    scope = useMessageEditScope();
    return null;
  }
  const web = {
    id: "web",
    key: "test/web",
    pluginId: "test",
    revision: "1",
    title: "Web",
    order: 100,
    drafts: true,
    matches: (url: string) => url.startsWith("https://"),
    component: ({ url }) => <a href={url}>Card {url}</a>,
  } as Contribution<LinkPreviewRenderer>;
  const previews = [web];
  const none: readonly never[] = [];
  const row = editableMessage({
    authorId: viewer,
    content: "see https://edited.example/b",
  });
  const view = render(
    <MessageEditScope>
      <Probe />
      <MessageComposer
        session={h.owner.session}
        scope={h.scope}
        channelId="channel"
        channelName="General"
        editMessages={[row]}
        extensions={{
          tools: { snapshot: () => none, subscribe: () => () => {} },
          inline: { snapshot: () => none, subscribe: () => () => {} },
          linkPreviews: { snapshot: () => previews, subscribe: () => () => {} },
        }}
      />
    </MessageEditScope>,
    { wrapper: ToastProvider },
  );
  const form = within(view.container).getByRole("form");
  const input = within(view.container).getByRole<ComposerInputElement>(
    "textbox",
  );
  fillComposer(input, "see https://draft.example/a");
  await screen.findByRole("link", { name: "Card https://draft.example/a" });
  attachByPaste(input, attachmentFile("pending.txt"));
  await waitFor(() => expect(form).toHaveAttribute("data-attachments"));
  act(() => scope?.current?.(row));
  expect(form).toHaveAttribute("data-editing");
  expect(form).not.toHaveAttribute("data-attachments");
  // Long enough for the edit's own text to settle, were it read.
  await act(() => new Promise((done) => setTimeout(done, SETTLE_MS + 100)));
  fireEvent.click(
    within(view.container).getByRole("button", { name: "Cancel edit" }),
  );
  expect(form).not.toHaveAttribute("data-editing");
  expect(form).toHaveAttribute("data-attachments");
  expect(
    screen.getByRole("link", { name: "Card https://draft.example/a" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Card https://edited.example/b" }),
  ).toBeNull();
  await waitFor(() =>
    expect(within(view.container).getByText("pending.txt")).toBeVisible(),
  );
});

it("keeps chat links inline with their caption, persists them, and sends them in place", async () => {
  const link = "[Session: PR 45 fixes](buzz://channel/session-id)";
  const text = `before ${link} after`;
  writeView("scope", "draft:channel", text);
  const h = mount();
  expect(h.input()).toHaveValue(text);
  expect(screen.queryByRole("region", { name: "Chat attachments" })).toBeNull();
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).toHaveBeenCalledWith("channel", text, [], []);
});

it("keeps pasted chat links editable and restores their position on remount", async () => {
  const link = "[Session: PR 45 fixes](buzz://channel/session-id)";
  const h = mount();
  act(() => h.input().insertText(`${link} Caption`));
  expect(h.input()).toHaveValue(`${link} Caption`);
  h.unmount();
  const restored = mount();
  expect(restored.input()).toHaveValue(`${link} Caption`);
  expect(screen.queryByRole("region", { name: "Chat attachments" })).toBeNull();
  act(() => {
    restored.input().focus();
    restored.input().setSelectionRange(0, link.length);
  });
  await restored.user.keyboard("{Backspace}");
  expect(restored.input()).toHaveValue(" Caption");
  await restored.user.click(
    screen.getByRole("button", { name: "Send message" }),
  );
  expect(restored.messages.send).toHaveBeenCalledWith(
    "channel",
    " Caption",
    [],
    [],
  );
});

it("restores and sends an older chat-link draft with its selected mention intact", async () => {
  const link = "[Session: Fix](buzz://channel/session-id)";
  writeView("scope", "draft:channel", {
    text: `@Honey ${link}`,
    recipients: [{ ...first, start: 0, end: 6 }],
  });
  const h = mount();
  expect(h.input()).toHaveValue(`@Honey ${link}`);
  await h.user.click(screen.getByRole("button", { name: "Send message" }));
  expect(h.messages.send).toHaveBeenCalledWith(
    "channel",
    `@Honey ${link}`,
    [first.pubkey],
    [],
  );
});

it.each(["saved", "recovered", "typed before the default"])(
  "adds the required submission recipient to prose %s without losing rich content",
  async (source) => {
    const draft = {
      text: "Keep this brief",
      recipients: [],
      document: {
        version: 1 as const,
        content: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [
                {
                  type: "text",
                  text: "Keep this brief",
                  marks: [{ type: "bold" }],
                },
              ],
            },
          ],
        },
      },
    };
    if (source === "saved") writeView("scope", "task-brief", draft);
    const submit = vi.fn();
    const h = mount({
      requireMention: true,
      defaultMention: source === "typed before the default" ? undefined : first,
      submission: {
        draftKey: "task-brief",
        recoveredDraft: source === "recovered" ? draft : undefined,
        locked: false,
        disabled: false,
        submit,
      },
    });
    if (source === "typed before the default") {
      h.fill("Keep this brief");
      act(() => {
        h.input().setSelectionRange(0, draft.text.length);
        h.input().toggleFormat("bold");
      });
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toHaveAttribute("aria-disabled", "true");
      h.retarget({ defaultMention: first });
    }
    expect(h.input()).toHaveValue("@Honey Keep this brief");
    expect(h.input().querySelector("strong")).toHaveTextContent(
      "Keep this brief",
    );
    expect(h.commands().recipients).toEqual([first]);
    await h.user.click(screen.getByRole("button", { name: "Send message" }));
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      text: "@Honey Keep this brief",
      recipients: [{ ...first, start: 0, end: 6 }],
      document: { version: 1 },
    });
    expect(h.input().querySelector("strong")).toHaveTextContent(
      "Keep this brief",
    );
  },
);

it.each(["channel", "optional submission", "explicit recipient"])(
  "keeps a saved draft unchanged for %s when a default arrives",
  (mode) => {
    const draft = typedDraft({
      text:
        mode === "explicit recipient"
          ? "@Honey Keep this brief"
          : "Keep this brief",
      recipients:
        mode === "explicit recipient" ? [{ ...second, start: 0, end: 6 }] : [],
    });
    const submission =
      mode === "channel"
        ? undefined
        : {
            draftKey: "task-brief",
            locked: false,
            disabled: false,
            submit: vi.fn(),
          };
    writeView("scope", submission?.draftKey ?? "draft:channel", draft);
    const h = mount({
      ...(submission ? { submission } : {}),
      requireMention: mode !== "optional submission",
    });
    h.retarget({ defaultMention: first });
    expect(h.input()).toHaveValue(draft.text);
    expect(h.commands().recipients).toEqual(
      mode === "explicit recipient" ? [second] : [],
    );
  },
);

it("does not take focus when a default recipient arrives after mount", () => {
  const h = mount();
  const outside = document.createElement("input");
  document.body.append(outside);
  outside.focus();
  try {
    h.retarget({ defaultMention: second });
    expect(h.input()).toHaveValue(`@${second.name} `);
    expect(outside).toHaveFocus();
  } finally {
    outside.remove();
  }
});

it("edits the last message from an untouched automatic tag and restores that tag on cancel", () => {
  const h = mount({ defaultMention: second }, undefined, first.pubkey);
  h.setRows([editableMessage()]);
  expect(h.input()).toHaveValue(`@${second.name} `);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).toHaveAccessibleName("Edit message");
  fireEvent.keyDown(h.input(), { key: "Escape" });
  expect(h.input()).toHaveValue(`@${second.name} `);
  h.fill("my own draft");
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).not.toHaveAccessibleName("Edit message");
});

it("seeds the pill with the agent last tagged in a Solo chat, never the text", () => {
  const viewer = "e".repeat(64);
  const mountSolo = () => {
    const h = mount({}, undefined, viewer);
    h.setHistory("loading");
    h.setLibrary([first, second]);
    h.setProfiles(
      new Map([
        [first.pubkey, { name: "Ada", isAgent: true }],
        [second.pubkey, { name: "Bea", isAgent: true }],
      ]),
    );
    h.retarget({
      ownSoloConversation: true,
      requireMention: true,
      session: {
        ...h.session,
        channels: { ...h.session.channels, list: () => soloList },
      } as unknown as RelaySession,
    });
    return h;
  };
  const sendingTo = (names: string) =>
    screen.getByRole("status", { name: `Sending to ${names}. Change agents` });
  const h = mountSolo();
  expect(h.input()).toHaveValue("");
  expect(sendingTo("")).toBeInTheDocument();
  h.setRows([
    editableMessage({
      id: "1".repeat(64),
      authorId: viewer,
      mentions: [first.pubkey],
    }),
    editableMessage({
      id: "2".repeat(64),
      authorId: viewer,
      mentions: [second.pubkey],
    }),
    // Neither an agent's message nor a thread reply chooses the agent.
    editableMessage({
      id: "3".repeat(64),
      authorId: second.pubkey,
      mentions: [first.pubkey],
    }),
    editableMessage({
      id: "4".repeat(64),
      authorId: viewer,
      mentions: [first.pubkey],
      threadRootId: "1".repeat(64),
    }),
  ]);
  // The history decides before any stand-in: the pill waits while it loads.
  expect(sendingTo("")).toBeInTheDocument();
  h.setHistory("ready");
  expect(sendingTo("Bea")).toBeInTheDocument();
  // The agent is held by the pill, not tagged in the text.
  expect(h.input()).toHaveValue("");
  expect(h.commands().recipients).toEqual([]);
  expect(h.commands().audience?.recipients).toEqual([
    { pubkey: second.pubkey, name: "Bea" },
  ]);
  // The pill is never emptied: picking another agent replaces the last-tagged
  // one, and that choice stays while the chat is shown, however the draft changes.
  act(() =>
    h.commands().audience?.only([{ pubkey: first.pubkey, name: "Ada" }]),
  );
  h.fill("for Ada");
  h.fill("");
  expect(sendingTo("Ada")).toBeInTheDocument();
  h.present(false);
  h.present(true);
  expect(sendingTo("Ada")).toBeInTheDocument();
  h.retarget({ shown: false });
  h.retarget({ shown: true });
  expect(sendingTo("Ada")).toBeInTheDocument();
  expect(h.input()).toHaveValue("");
  // Text is left as written.
  h.fill("for people");
  h.present(false);
  h.present(true);
  expect(h.input()).toHaveValue("for people");
  expect(sendingTo("Ada")).toBeInTheDocument();
  // The pick outlives a remount, over the history and whatever the
  // remember-agents preference says.
  h.unmount();
  setRememberAgentsPreference(false);
  const fresh = mountSolo();
  fresh.setRows([
    editableMessage({
      id: "2".repeat(64),
      authorId: viewer,
      mentions: [second.pubkey],
    }),
  ]);
  fresh.setHistory("ready");
  expect(sendingTo("Ada")).toBeInTheDocument();
  setRememberAgentsPreference(true);
});

it("waits for complete agent choices before seeding the pill with the agent last tagged in a Solo chat", () => {
  const viewer = "e".repeat(64);
  // The local agent is usable before the library holding the latest agent loads.
  const control = localAgentsFixture([
    { ...localAgent, pubkey: first.pubkey, name: "Ada" },
  ]);
  const h = mount(
    { scope: `https://relay.example.test:${"d".repeat(64)}` },
    control,
    viewer,
  );
  h.setLibrary([], "loading");
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      channels: { ...h.session.channels, list: () => soloList },
    } as unknown as RelaySession,
  });
  h.setRows([
    editableMessage({
      id: "1".repeat(64),
      authorId: viewer,
      mentions: [first.pubkey],
    }),
    editableMessage({
      id: "2".repeat(64),
      authorId: viewer,
      mentions: [second.pubkey],
    }),
  ]);
  expect(h.input()).toHaveValue("");
  // Until the choices are complete the members aren't known as agents, so
  // there is no pill and nothing is seeded.
  expect(screen.queryByRole("status", { name: /Change agents/ })).toBeNull();
  h.setLibrary([{ pubkey: second.pubkey, name: "Bea" }]);
  expect(h.input()).toHaveValue("");
  expect(
    screen.getByRole("status", { name: "Sending to Bea. Change agents" }),
  ).toBeInTheDocument();
  expect(h.commands().recipients).toEqual([]);
  expect(h.commands().audience?.recipients).toEqual([
    { pubkey: second.pubkey, name: "Bea" },
  ]);
});

it("keeps remembered agents while typing during upload without taking focus when publication finishes", async () => {
  const key = keypair();
  const agent = { pubkey: key.pubkey, name: "Honey" };
  const h = await mountUploadComposer({
    members: [agent.pubkey],
    profiles: [
      signed(key, {
        kind: 0,
        content: JSON.stringify({ name: "Honey", is_agent: true }),
        tags: [],
      }),
    ],
    defaultMention: agent,
    requireMention: true,
  });
  await waitFor(() => expect(h.input()).toHaveValue("@Honey "));
  await act(() => h.owner.session.profiles.ensure([agent.pubkey]));
  attachByPaste(h.input(), attachmentFile());
  await userEvent.type(h.input(), "caption");
  fireEvent.click(h.send());
  await waitFor(() => expect(h.uploadCalls).toHaveLength(1));
  await waitFor(() => expect(h.input()).toHaveValue("@Honey "));
  const editor = screen.getByRole<ComposerInputElement>("textbox");
  editor.focus();
  editor.setSelectionRange(editor.value.length, editor.value.length);
  await userEvent.type(editor, "next", { skipClick: true });
  const outside = document.createElement("input");
  document.body.append(outside);
  outside.focus();
  try {
    await act(async () => {
      h.uploadCalls[0]?.result.resolve(uploadDescriptor());
    });
    await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
    expect(outside).toHaveFocus();
    expect(h.input()).toHaveValue("@Honey next");
    fireEvent.click(h.send());
    await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(2));
    expect(h.publish.mock.calls[1]?.[0].tags).toContainEqual([
      "p",
      agent.pubkey,
    ]);
  } finally {
    outside.remove();
  }
});

it("thread follow-ups retain every selected agent, honor removal and share the opt-out", async () => {
  const h = mount({}, undefined, first.pubkey);
  h.setLibrary([first, second]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: first.name, isAgent: true }],
      [second.pubkey, { name: second.name, isAgent: true }],
    ]),
  );
  h.retarget({
    threadRootId: "root",
    session: {
      ...h.session,
      channels: {
        ...h.session.channels,
        list: () => soloList,
      },
      channelWrites: {
        refreshMembership: async () => ({
          id: "channel",
          members: [first.pubkey, second.pubkey],
        }),
        addAgents: vi.fn(),
      },
    } as unknown as RelaySession,
  });
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertMention(second);
    h.commands().insertText("hello");
  });
  h.submit();
  const send = h.messages.reply;
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  await waitFor(() => expect(h.input()).toHaveValue("@Honey @Honey "));
  // Keep only the second agent for the next send.
  act(() => {
    h.input().removeRecipient(first.pubkey);
    h.commands().insertText("next");
  });
  h.submit();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(h.input()).toHaveValue("@Honey "));
  expect(send.mock.calls.at(-1)?.[3]).toEqual([second.pubkey]);
  setRememberAgentsPreference(false);
  h.submit();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(h.input()).toHaveValue(""));
  setRememberAgentsPreference(true);
  expect(h.input()).toHaveValue("");
});

it("solo follow-ups keep every selected agent in the pill, never the text", async () => {
  const h = mount({}, undefined, first.pubkey);
  h.setLibrary([first, second]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: first.name, isAgent: true }],
      [second.pubkey, { name: second.name, isAgent: true }],
    ]),
  );
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      channels: {
        ...h.session.channels,
        list: () => soloList,
      },
      channelWrites: {
        refreshMembership: async () => ({
          id: "channel",
          members: [first.pubkey, second.pubkey],
        }),
        addAgents: vi.fn(),
      },
    } as unknown as RelaySession,
  });
  const sendingTo = (names: string) =>
    screen.getByRole("status", { name: `Sending to ${names}. Change agents` });
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertMention(second);
    h.commands().insertText("hello");
  });
  expect(sendingTo("Honey, Honey")).toBeInTheDocument();
  await choicesLoaded();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([
    first.pubkey,
    second.pubkey,
  ]);
  // Both agents stay selected in the pill for the next message; the text is empty.
  await waitFor(() => expect(h.input()).toHaveValue(""));
  expect(sendingTo("Honey, Honey")).toBeInTheDocument();
  h.setRows([editableMessage()]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  expect(h.input()).toHaveAccessibleName("Edit message");
  fireEvent.keyDown(h.input(), { key: "Escape" });
  expect(h.input()).toHaveValue("");
  expect(sendingTo("Honey, Honey")).toBeInTheDocument();
  // A pick keeps only that agent for the next send.
  act(() => {
    h.commands().audience?.only([second]);
    h.commands().insertText("next");
  });
  expect(sendingTo("Honey")).toBeInTheDocument();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(2));
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([second.pubkey]);
  await waitFor(() => expect(h.input()).toHaveValue(""));
  expect(sendingTo("Honey")).toBeInTheDocument();
  // The pill is never emptied: an empty pick is ignored.
  act(() => h.commands().audience?.only([]));
  expect(sendingTo("Honey")).toBeInTheDocument();
  h.fill("again");
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(3));
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([second.pubkey]);
});

function mountSoloAgents(
  options: {
    main?: string;
    members?: readonly string[];
    archived?: () => boolean;
    agents?: Agents;
    refreshed?: readonly string[];
    /** Leave the pill to its own seed instead of picking Ada. */
    unpicked?: boolean;
  } = {},
) {
  if (options.main) setDefaultAgent("scope", options.main);
  const members = options.members ?? [first.pubkey, second.pubkey];
  const list = {
    ...soloList,
    channels: [{ ...soloList.channels[0], members }],
  };
  const h = mount({}, undefined, "viewer", options.agents);
  h.setLibrary([first, second]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  h.retarget({
    soloConversation: true,
    session: {
      ...h.session,
      viewer: "viewer",
      channels: { ...h.session.channels, list: () => list },
      ...(options.archived && {
        archives: {
          snapshot: () => (options.archived?.() ? firstArchived : noArchives),
          subscribe: () => () => {},
          ensure: async () => {},
          refresh: async () => {},
          writable: false,
          supported: true,
          consent: vi.fn(),
          request: vi.fn(),
        },
      }),
      channelWrites: {
        refreshMembership: async () => ({
          id: "channel",
          channelType: "solo",
          members: options.refreshed ?? members,
        }),
        addAgents: vi.fn(),
      },
    } as unknown as RelaySession,
  });
  const ada = { pubkey: first.pubkey, name: "Ada" };
  const bea = { pubkey: second.pubkey, name: "Bea" };
  if (!options.unpicked) act(() => h.commands().audience?.only([ada]));
  const sendingTo = (names: string) =>
    screen.getByRole("status", { name: `Sending to ${names}. Change agents` });
  return { h, ada, bea, sendingTo };
}

it("a draft that opens with a tag is for that agent alone, and deleting the tag brings the pill's agents back", async () => {
  const { h, ada, bea, sendingTo } = mountSoloAgents({ main: first.pubkey });
  act(() => h.commands().audience?.only([ada, bea]));
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  act(() => {
    h.commands().insertMention(bea);
    h.commands().insertText("hello");
  });
  // The mentioned agent is the recipient; the pill's pair steps aside.
  expect(sendingTo("Bea")).toBeInTheDocument();
  expect(h.commands().recipients).toEqual([bea]);
  expect(h.commands().audience?.named).toBe(true);
  // Deleting the mention gives the pair back, as the pill showed it.
  h.fill("hello");
  expect(h.commands().recipients).toEqual([]);
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([
    ada.pubkey,
    bea.pubkey,
  ]);
});

it("a tag further in the draft joins the pill's agent", async () => {
  writeView("scope", "draft:channel", {
    text: "Plan this, then ask @Bea to build it",
    recipients: [{ pubkey: second.pubkey, name: "Bea", start: 20, end: 24 }],
  });
  const { h, ada, bea, sendingTo } = mountSoloAgents();
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  expect(h.commands().audience?.named).toBe(false);
  // Both show as avatars: Ada from the pill, Bea from the text.
  expect(
    screen.getByRole("button", { name: `Remove agent Ada ${ada.pubkey}` }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: `Remove mention Bea ${bea.pubkey}` }),
  ).toBeVisible();
  expect(screen.getByRole("region", { name: "Sending to" })).toBeVisible();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([
    ada.pubkey,
    bea.pubkey,
  ]);
  // The pill keeps both for the follow-up.
  await waitFor(() => expect(h.input()).toHaveValue(""));
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
});

it("with a tag further in, removing the pill's last agent sends to the tag alone, and removing the tag too brings the main agent", async () => {
  writeView("scope", "draft:channel", {
    text: "Only @Bea this time",
    recipients: [{ pubkey: second.pubkey, name: "Bea", start: 5, end: 9 }],
  });
  const { h, ada, bea, sendingTo } = mountSoloAgents({ main: first.pubkey });
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  await h.user.click(
    screen.getByRole("button", { name: `Remove agent Ada ${ada.pubkey}` }),
  );
  expect(sendingTo("Bea")).toBeInTheDocument();
  expect(h.commands().recipients).toEqual([bea]);
  expect(h.input()).toHaveFocus();
  // Not refilled while the tag addresses the draft.
  expect(sendingTo("Bea")).toBeInTheDocument();
  act(() => h.commands().audience?.toggle(bea));
  expect(h.commands().recipients).toEqual([]);
  await waitFor(() => expect(sendingTo("Ada")).toBeInTheDocument());
});

it("a pill emptied for a later tag stays empty when the draft reopens, until the tag goes", async () => {
  writeView("scope", "draft:channel", {
    text: "Ask @Bea",
    recipients: [{ pubkey: second.pubkey, name: "Bea", start: 4, end: 8 }],
  });
  const before = mountSoloAgents({ main: first.pubkey, unpicked: true });
  expect(before.sendingTo("Ada, Bea")).toBeInTheDocument();
  act(() => before.h.commands().audience?.toggle(before.ada));
  expect(before.sendingTo("Bea")).toBeInTheDocument();
  before.h.unmount();
  const { h, bea, sendingTo } = mountSoloAgents({
    main: first.pubkey,
    unpicked: true,
  });
  expect(h.commands().recipients).toEqual([bea]);
  expect(sendingTo("Bea")).toBeInTheDocument();
  // Without the tag, the main agent stands in again.
  act(() => h.commands().audience?.toggle(bea));
  await waitFor(() => expect(sendingTo("Ada")).toBeInTheDocument());
  expect(readView("scope", "draft:channel:agents", null)).toBeNull();
});

it("a reopened draft whose emptied pill still has its tag sends to the tag alone", async () => {
  writeView("scope", "draft:channel", {
    text: "Ask @Bea",
    recipients: [{ pubkey: second.pubkey, name: "Bea", start: 4, end: 8 }],
  });
  writeView("scope", "draft:channel:agents", []);
  const { h, bea, sendingTo } = mountSoloAgents({
    main: first.pubkey,
    unpicked: true,
  });
  expect(sendingTo("Bea")).toBeInTheDocument();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([bea.pubkey]);
});

it("removing an agent both the pill and a tag hold, while another tag remains, leaves only that tag", async () => {
  writeView("scope", "draft:channel", {
    text: "Ask @Ada and @Bea",
    recipients: [
      { pubkey: first.pubkey, name: "Ada", start: 4, end: 8 },
      { pubkey: second.pubkey, name: "Bea", start: 13, end: 17 },
    ],
  });
  const { h, ada, bea, sendingTo } = mountSoloAgents();
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  await h.user.click(
    screen.getByRole("button", { name: `Remove mention Ada ${ada.pubkey}` }),
  );
  expect(h.commands().recipients).toEqual([bea]);
  expect(sendingTo("Bea")).toBeInTheDocument();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([bea.pubkey]);
});

it("with a tag further in that the pill also holds, removing its avatar removes it from both", () => {
  writeView("scope", "draft:channel", {
    text: "Then @Bea again",
    recipients: [{ pubkey: second.pubkey, name: "Bea", start: 5, end: 9 }],
  });
  const { h, ada, bea, sendingTo } = mountSoloAgents();
  act(() => h.commands().audience?.only([ada, bea]));
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  act(() => h.commands().audience?.toggle(bea));
  expect(h.commands().recipients).toEqual([]);
  expect(sendingTo("Ada")).toBeInTheDocument();
});

it("with a tag further in, the pill's last agent can go and the send reaches the tag alone", async () => {
  writeView("scope", "draft:channel", {
    text: "Only @Bea this time",
    recipients: [{ pubkey: second.pubkey, name: "Bea", start: 5, end: 9 }],
  });
  const { h, ada, bea, sendingTo } = mountSoloAgents();
  act(() => h.commands().audience?.toggle(ada));
  expect(sendingTo("Bea")).toBeInTheDocument();
  // A menu pick adds to the pill again, and the tag still joins.
  act(() => h.commands().audience?.toggle(ada));
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  act(() => h.commands().audience?.toggle(ada));
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([bea.pubkey]);
});

it("with Ada in the pill and the draft opening with Bea, a team of a later-tagged Cam reaches Cam alone", async () => {
  const third = "f".repeat(64);
  const cam = { pubkey: third, name: "Cam" };
  writeView("scope", "draft:channel", {
    text: "@Bea please ask @Cam",
    recipients: [
      { pubkey: second.pubkey, name: "Bea", start: 0, end: 4 },
      { ...cam, start: 16, end: 20 },
    ],
  });
  writeView("scope", "draft:channel:agents", [
    { pubkey: first.pubkey, name: "Ada" },
  ]);
  const { h, sendingTo } = mountSoloAgents({
    members: [first.pubkey, second.pubkey, third],
    unpicked: true,
  });
  h.setLibrary([first, second, cam]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
      [third, { name: "Cam", isAgent: true }],
    ]),
  );
  expect(sendingTo("Bea, Cam")).toBeInTheDocument();
  act(() => h.commands().audience?.only([cam]));
  // Bea's tag goes; Cam's stays further in, and Ada stays out.
  expect(h.input()).toHaveValue("please ask @Cam");
  expect(sendingTo("Cam")).toBeInTheDocument();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([third]);
});

it("a tag further in can't take a full pill past 32 recipients", () => {
  const many = Array.from({ length: 33 }, (_, index) => ({
    pubkey: index.toString(16).padStart(64, "c"),
    name: `Agent ${index}`,
  }));
  writeView("scope", "draft:channel", {
    text: "Ask @Agent 32",
    recipients: [{ ...many[32], start: 4, end: 13 }],
  });
  writeView("scope", "draft:channel:agents", many.slice(0, 32));
  const { h } = mountSoloAgents({
    members: many.map((agent) => agent.pubkey),
    unpicked: true,
  });
  h.setLibrary(many);
  h.setProfiles(
    new Map(
      many.map((agent) => [agent.pubkey, { name: agent.name, isAgent: true }]),
    ),
  );
  expect(h.commands().audience?.recipients).toHaveLength(33);
  h.submit();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Choose at most 32 recipients",
  );
  expect(h.messages.send).not.toHaveBeenCalled();
});

for (const [title, pill] of [
  ["the pill's only agent", ["Bea"]],
  ["one of the pill's agents", ["Bea", "Ada"]],
] as const)
  for (const via of ["menu", "chip"] as const)
    it(`removing ${title} from the tag opening the draft (${via}) leaves only the other tag`, async () => {
      const third = "f".repeat(64);
      const cam = { pubkey: third, name: "Cam" };
      const agentsByName = {
        Ada: { pubkey: first.pubkey, name: "Ada" },
        Bea: { pubkey: second.pubkey, name: "Bea" },
      };
      writeView("scope", "draft:channel", {
        text: "@Bea please ask @Cam",
        recipients: [
          { pubkey: second.pubkey, name: "Bea", start: 0, end: 4 },
          { ...cam, start: 16, end: 20 },
        ],
      });
      writeView(
        "scope",
        "draft:channel:agents",
        pill.map((name) => agentsByName[name]),
      );
      const { h, bea, sendingTo } = mountSoloAgents({
        members: [first.pubkey, second.pubkey, third],
        unpicked: true,
      });
      h.setLibrary([first, second, cam]);
      h.setProfiles(
        new Map([
          [first.pubkey, { name: "Ada", isAgent: true }],
          [second.pubkey, { name: "Bea", isAgent: true }],
          [third, { name: "Cam", isAgent: true }],
        ]),
      );
      expect(sendingTo("Bea, Cam")).toBeInTheDocument();
      // A chip's own X removes the agent just as the menu does.
      if (via === "chip")
        await h.user.click(
          within(h.input()).getByRole("button", { name: "Remove mention Bea" }),
        );
      else act(() => h.commands().audience?.toggle(bea));
      expect(h.input()).toHaveValue("please ask @Cam");
      // Bea leaves the pill too, and no agent the pill kept out comes back.
      expect(sendingTo("Cam")).toBeInTheDocument();
      h.submit();
      await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
      expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([third]);
    });

it("a lone opening tag's X unchecks that agent from a pill of several", async () => {
  writeView("scope", "draft:channel", {
    text: "@Bea hi",
    recipients: [{ pubkey: second.pubkey, name: "Bea", start: 0, end: 4 }],
  });
  writeView("scope", "draft:channel:agents", [
    { pubkey: first.pubkey, name: "Ada" },
    { pubkey: second.pubkey, name: "Bea" },
  ]);
  const { h, sendingTo } = mountSoloAgents({
    members: [first.pubkey, second.pubkey],
    unpicked: true,
  });
  h.setLibrary([first, second]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  expect(sendingTo("Bea")).toBeInTheDocument();
  await h.user.click(
    within(h.input()).getByRole("button", { name: "Remove mention Bea" }),
  );
  expect(h.input()).toHaveValue("hi");
  // Bea leaves the pill with her tag, so the pill does not bring her back.
  expect(sendingTo("Ada")).toBeInTheDocument();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([first.pubkey]);
});

it("unchecking the pill's only agent, which the text also tags, changes nothing", async () => {
  writeView("scope", "draft:channel", {
    text: "Ask @Ada now",
    recipients: [{ pubkey: first.pubkey, name: "Ada", start: 4, end: 8 }],
  });
  const { h, ada, sendingTo } = mountSoloAgents();
  expect(sendingTo("Ada")).toBeInTheDocument();
  act(() => h.commands().audience?.toggle(ada));
  // The pill keeps its last agent, so the tag stays with it.
  expect(h.input()).toHaveValue("Ask @Ada now");
  expect(sendingTo("Ada")).toBeInTheDocument();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[1]).toBe("Ask @Ada now");
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([ada.pubkey]);
});

it("unchecking the pill's only agent, which the opening tag also names, changes nothing", async () => {
  writeView("scope", "draft:channel", {
    text: "@Ada hi",
    recipients: [{ pubkey: first.pubkey, name: "Ada", start: 0, end: 4 }],
  });
  writeView("scope", "draft:channel:agents", [
    { pubkey: first.pubkey, name: "Ada" },
  ]);
  const { h, ada, sendingTo } = mountSoloAgents({ unpicked: true });
  expect(sendingTo("Ada")).toBeInTheDocument();
  act(() => h.commands().audience?.toggle(ada));
  expect(h.input()).toHaveValue("@Ada hi");
  expect(sendingTo("Ada")).toBeInTheDocument();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[1]).toBe("@Ada hi");
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([ada.pubkey]);
});

it("removing an agent from opening tags that still open the draft takes it out of the pill for good", async () => {
  const third = "f".repeat(64);
  const cam = { pubkey: third, name: "Cam" };
  writeView("scope", "draft:channel", {
    text: "@Bea @Cam hi",
    recipients: [
      { pubkey: second.pubkey, name: "Bea", start: 0, end: 4 },
      { ...cam, start: 5, end: 9 },
    ],
  });
  writeView("scope", "draft:channel:agents", [
    { pubkey: first.pubkey, name: "Ada" },
    { pubkey: second.pubkey, name: "Bea" },
  ]);
  const { h, ada, bea, sendingTo } = mountSoloAgents({
    members: [first.pubkey, second.pubkey, third],
    unpicked: true,
  });
  h.setLibrary([first, second, cam]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
      [third, { name: "Cam", isAgent: true }],
    ]),
  );
  expect(sendingTo("Bea, Cam")).toBeInTheDocument();
  act(() => h.commands().audience?.toggle(bea));
  expect(h.input()).toHaveValue("@Cam hi");
  expect(sendingTo("Cam")).toBeInTheDocument();
  // With the tags gone, the pill's agents come back without Bea.
  h.fill("hi");
  expect(sendingTo("Ada")).toBeInTheDocument();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([ada.pubkey]);
});

it("removing the pill's only agent from opening tags that still open the draft keeps it out once a word comes first", async () => {
  const third = "f".repeat(64);
  const cam = { pubkey: third, name: "Cam" };
  writeView("scope", "draft:channel", {
    text: "@Bea @Cam hi",
    recipients: [
      { pubkey: second.pubkey, name: "Bea", start: 0, end: 4 },
      { ...cam, start: 5, end: 9 },
    ],
  });
  writeView("scope", "draft:channel:agents", [
    { pubkey: second.pubkey, name: "Bea" },
  ]);
  const { h, bea, sendingTo } = mountSoloAgents({
    members: [first.pubkey, second.pubkey, third],
    unpicked: true,
  });
  h.setLibrary([first, second, cam]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
      [third, { name: "Cam", isAgent: true }],
    ]),
  );
  expect(sendingTo("Bea, Cam")).toBeInTheDocument();
  act(() => h.commands().audience?.toggle(bea));
  expect(h.input()).toHaveValue("@Cam hi");
  expect(sendingTo("Cam")).toBeInTheDocument();
  // A word before the tag must not bring Bea back from the pill.
  act(() => {
    h.input().focus();
    h.input().setSelectionRange(0, 0);
    h.commands().insertText("Ask ");
  });
  expect(h.input()).toHaveValue("Ask @Cam hi");
  expect(sendingTo("Cam")).toBeInTheDocument();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([third]);
});

it("a person who joins before Send stops the pill's agents from going along with a later tag", async () => {
  const person = "e".repeat(64);
  writeView("scope", "draft:channel", {
    text: "hi @Bea",
    recipients: [{ pubkey: second.pubkey, name: "Bea", start: 3, end: 7 }],
  });
  const { h, sendingTo } = mountSoloAgents({
    refreshed: [first.pubkey, second.pubkey, person],
  });
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  h.submit();
  expect(
    await screen.findByText("Someone joined this chat. Tag an agent to send."),
  ).toBeInTheDocument();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("an outside agent that joins before Send can't take a full pill past 32 recipients", async () => {
  const many = Array.from({ length: 33 }, (_, index) => ({
    pubkey: index.toString(16).padStart(64, "c"),
    name: `Agent ${index}`,
  }));
  writeView("scope", "draft:channel", {
    text: "Ask @Agent 32",
    recipients: [{ ...many[32], start: 4, end: 13 }],
  });
  writeView("scope", "draft:channel:agents", many.slice(0, 32));
  const { h } = mountSoloAgents({
    members: many.slice(0, 32).map((agent) => agent.pubkey),
    // The outside agent has joined by the time Send refreshes membership.
    refreshed: many.map((agent) => agent.pubkey),
    unpicked: true,
  });
  h.setLibrary(many.slice(0, 32));
  h.setProfiles(
    new Map(
      many.map((agent) => [agent.pubkey, { name: agent.name, isAgent: true }]),
    ),
  );
  // Rendered, the outside agent is a reference, so the first check passes.
  expect(h.commands().audience?.recipients).toHaveLength(32);
  h.submit();
  expect(
    await screen.findByText("Choose at most 32 recipients"),
  ).toBeInTheDocument();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("a pill-only agent that is compacting holds the send", () => {
  const agents = sessionAgents("channel");
  const { h } = mountSoloAgents({ agents });
  act(() => agents.setSessionState("compacting"));
  h.fill("hello");
  expect(screen.getByText("Compacting session…")).toBeVisible();
  expect(screen.getByRole("button", { name: "Send message" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  h.submit();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("a member who joined with no loaded profile also stops the untagged send", async () => {
  const { h } = mountSoloAgents({
    refreshed: [first.pubkey, second.pubkey, "f".repeat(64)],
  });
  h.fill("hello");
  h.submit();
  expect(
    await screen.findByText("Someone joined this chat. Tag an agent to send."),
  ).toBeVisible();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("removing an avatar resumes typing in the draft", async () => {
  const { h, ada, bea } = mountSoloAgents();
  act(() => h.commands().audience?.only([ada, bea]));
  h.fill("hello");
  const remove = screen.getByRole("button", {
    name: `Remove agent Ada ${ada.pubkey}`,
  });
  remove.focus();
  await h.user.keyboard("{Enter}");
  expect(h.input()).toHaveFocus();
  expect(h.commands().audience?.recipients).toEqual([bea]);
});

it("a menu toggle removes a typed tag while another tagged agent is archived", () => {
  let archived = false;
  const { h, ada, bea } = mountSoloAgents({ archived: () => archived });
  act(() => {
    h.commands().insertMention(ada);
    h.commands().insertMention(bea);
    h.commands().insertText("hello");
  });
  archived = true;
  act(() => h.commands().audience?.toggle(bea));
  expect(h.commands().recipients.map(({ pubkey }) => pubkey)).toEqual([
    ada.pubkey,
  ]);
  expect(h.input()).toHaveValue("@Ada hello");
});

it("a mention typed before the chat's agents were known gives way to the remembered agent once deleted", () => {
  setDefaultAgent("scope", first.pubkey);
  const viewer = "e".repeat(64);
  const third = "f".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setLibrary([first, second]);
  const list = {
    status: "ready" as const,
    channels: [
      {
        id: "channel",
        channelType: "solo" as const,
        members: [first.pubkey, second.pubkey, third],
      },
    ],
  };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      channels: { ...h.session.channels, list: () => list },
    } as unknown as RelaySession,
  });
  // The viewer last sent to Bea.
  h.setRows([editableMessage({ authorId: viewer, mentions: [second.pubkey] })]);
  // A member's profile hasn't loaded: the text decides.
  expect(screen.queryByRole("status", { name: /Change agents/ })).toBeNull();
  act(() => {
    h.commands().insertMention({ pubkey: first.pubkey, name: "Ada" });
    h.commands().insertText("hello");
  });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
      [third, { name: "Cal", isAgent: true }],
    ]),
  );
  // Deleting the typed tag gives the agent the viewer last sent to.
  act(() => h.input().removeRecipient(first.pubkey));
  h.fill("hello");
  expect(
    screen.getByRole("status", { name: "Sending to Bea. Change agents" }),
  ).toBeInTheDocument();
});

it("an archived agent in the pill blocks the send and asks for another agent", () => {
  let archived = false;
  const { h } = mountSoloAgents({ archived: () => archived });
  h.fill("hello");
  archived = true;
  h.submit();
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue("hello");
  expect(
    screen.getByText(
      "An agent you're sending to is archived or being deleted. Choose another agent to send.",
    ),
  ).toBeVisible();
});

it("choosing another agent replaces an archived one the menu cannot uncheck", async () => {
  let archived = false;
  const { h, bea, sendingTo } = mountSoloAgents({ archived: () => archived });
  archived = true;
  act(() => h.commands().audience?.toggle(bea));
  expect(sendingTo("Bea")).toBeInTheDocument();
  h.fill("hello");
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([second.pubkey]);
});

it("a deleted typed mention falls back to the chat's own agent when the main agent isn't in it", async () => {
  const { h, ada, sendingTo } = mountSoloAgents({
    main: second.pubkey,
    members: [first.pubkey],
  });
  act(() => {
    h.commands().insertMention(ada);
    h.commands().insertText("hello");
  });
  h.fill("hello");
  expect(h.commands().recipients).toEqual([]);
  await waitFor(() => expect(sendingTo("Ada")).toBeInTheDocument());
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([first.pubkey]);
});

it("after sending to two agents, an opening tag deleted again gives the pair back, and a menu pick sets the pill", async () => {
  const { h, ada, bea, sendingTo } = mountSoloAgents({ main: first.pubkey });
  act(() => h.commands().audience?.only([ada, bea]));
  h.fill("both");
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([
    ada.pubkey,
    bea.pubkey,
  ]);
  // The pill keeps both recipients for the next draft.
  await waitFor(() => expect(h.input()).toHaveValue(""));
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  act(() => {
    h.commands().insertMention(bea);
    h.commands().insertText("hello");
  });
  expect(sendingTo("Bea")).toBeInTheDocument();
  h.fill("hello");
  await waitFor(() => expect(sendingTo("Ada, Bea")).toBeInTheDocument());
  // A menu pick sets the pill directly.
  act(() => h.commands().audience?.only([bea]));
  expect(sendingTo("Bea")).toBeInTheDocument();
  expect(h.commands().audience?.named).toBe(false);
});

it("a Solo pill pick replaces the fallback, a team pick sets several, and it is never emptied", () => {
  const { h, ada, bea, sendingTo } = mountSoloAgents();
  act(() => h.commands().audience?.only([bea]));
  expect(sendingTo("Bea")).toBeInTheDocument();
  act(() => h.commands().audience?.only([bea, ada]));
  expect(sendingTo("Bea, Ada")).toBeInTheDocument();
  // An empty pick is ignored.
  act(() => h.commands().audience?.only([]));
  expect(sendingTo("Bea, Ada")).toBeInTheDocument();
  // Picking one agent drops the rest.
  act(() => h.commands().audience?.only([ada]));
  expect(sendingTo("Ada")).toBeInTheDocument();
  // None of it touches the text, and typing resumes at the caret.
  expect(h.input()).toHaveValue("");
  expect(h.commands().recipients).toEqual([]);
  expect(h.input()).toHaveFocus();
});

it("a Solo menu toggle adds and removes agents but never the last one", () => {
  const { h, ada, bea, sendingTo } = mountSoloAgents();
  act(() => h.commands().audience?.toggle(bea));
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  act(() => h.commands().audience?.toggle(ada));
  expect(sendingTo("Bea")).toBeInTheDocument();
  // The last agent stays: a message always goes to someone.
  act(() => h.commands().audience?.toggle(bea));
  expect(sendingTo("Bea")).toBeInTheDocument();
  expect(h.input()).toHaveValue("");
  expect(h.commands().recipients).toEqual([]);
});

it("while a typed tag decides, a Solo menu toggle edits the tags, not a hidden list", () => {
  const { h, ada, bea, sendingTo } = mountSoloAgents({ main: first.pubkey });
  act(() => {
    h.commands().insertMention(ada);
    h.commands().insertText("hello");
  });
  act(() => h.commands().audience?.toggle(bea));
  expect(h.commands().recipients.map(({ pubkey }) => pubkey)).toEqual([
    ada.pubkey,
    bea.pubkey,
  ]);
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  expect(h.input()).toHaveValue("@Ada @Bea hello");
  act(() => h.commands().audience?.toggle(ada));
  expect(h.commands().recipients.map(({ pubkey }) => pubkey)).toEqual([
    bea.pubkey,
  ]);
  expect(h.input()).toHaveValue("@Bea hello");
  // Deleting the last tag gives back the pill's Ada, untouched by picks.
  h.fill("hello");
  expect(sendingTo("Ada")).toBeInTheDocument();
});

it("while a typed tag decides, a Solo team pick replaces the tags", () => {
  const { h, ada, bea, sendingTo } = mountSoloAgents({ main: first.pubkey });
  act(() => {
    h.commands().insertMention(ada);
    h.commands().insertText("hello");
  });
  act(() => h.commands().audience?.only([bea]));
  expect(h.commands().recipients.map(({ pubkey }) => pubkey)).toEqual([
    bea.pubkey,
  ]);
  expect(sendingTo("Bea")).toBeInTheDocument();
  expect(h.input()).toHaveValue("@Bea hello");
  // Deleting the tag gives back the pill's Ada, not a hidden pick.
  h.fill("hello");
  expect(sendingTo("Ada")).toBeInTheDocument();
});

it("with several Solo agents, each shows as an avatar that removes it, down to one", async () => {
  const { h, ada, bea, sendingTo } = mountSoloAgents();
  expect(
    screen.queryByRole("button", { name: `Remove agent Ada ${ada.pubkey}` }),
  ).toBeNull();
  act(() => h.commands().audience?.toggle(bea));
  await h.user.click(
    screen.getByRole("button", { name: `Remove agent Ada ${ada.pubkey}` }),
  );
  expect(sendingTo("Bea")).toBeInTheDocument();
  // One agent left: no removable avatars.
  expect(
    screen.queryByRole("button", { name: `Remove agent Bea ${bea.pubkey}` }),
  ).toBeNull();
});

it("a Solo pill pick returns focus to the draft without moving its caret", () => {
  const { h, bea } = mountSoloAgents();
  h.fill("hello there");
  act(() => {
    h.input().setSelectionRange(5, 5);
    h.input().blur();
  });
  act(() => h.commands().audience?.only([bea]));
  expect(h.input()).toHaveFocus();
  expect(h.input().selectionStart).toBe(5);
  expect(h.input()).toHaveValue("hello there");
});

it("after a Solo send the pill keeps whoever received it, and a mention-addressed send replaces the fallback", async () => {
  const { h, bea, sendingTo } = mountSoloAgents();
  act(() => {
    h.commands().insertMention(bea);
    h.commands().insertText("hello");
  });
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([second.pubkey]);
  // The next draft is empty and the fallback is now Bea, not Ada.
  await waitFor(() => expect(h.input()).toHaveValue(""));
  expect(h.commands().recipients).toEqual([]);
  expect(sendingTo("Bea")).toBeInTheDocument();
  h.fill("again");
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(2));
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([second.pubkey]);
});

function mountSoloHistory(options: { remember?: boolean } = {}) {
  const viewer = "e".repeat(64);
  if (options.remember === false) setRememberAgentsPreference(false);
  const h = mount({}, undefined, viewer);
  h.setHistory("loading");
  h.setLibrary([first, second]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      channels: { ...h.session.channels, list: () => soloList },
      channelWrites: {
        refreshMembership: async () => ({
          id: "channel",
          members: [first.pubkey, second.pubkey],
        }),
        addAgents: vi.fn(),
      },
    } as unknown as RelaySession,
  });
  h.setRows([
    editableMessage({
      id: "1".repeat(64),
      authorId: viewer,
      mentions: [first.pubkey],
    }),
    editableMessage({
      id: "2".repeat(64),
      authorId: viewer,
      mentions: [first.pubkey, second.pubkey],
    }),
    // A reply in a thread never chooses the audience.
    editableMessage({
      id: "3".repeat(64),
      authorId: viewer,
      mentions: [second.pubkey],
      threadRootId: "1".repeat(64),
    }),
  ]);
  h.setHistory("ready");
  return h;
}

it("a multi-agent pill survives a remount: it is seeded from every agent of the latest message", () => {
  const h = mountSoloHistory();
  const sendingTo = (names: string) =>
    screen.getByRole("status", { name: `Sending to ${names}. Change agents` });
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
  h.unmount();
  mountSoloHistory();
  expect(sendingTo("Ada, Bea")).toBeInTheDocument();
});

it("seeding the pill from the latest message ignores the remember-agents preference", () => {
  try {
    mountSoloHistory({ remember: false });
    expect(
      screen.getByRole("status", {
        name: "Sending to Ada, Bea. Change agents",
      }),
    ).toBeInTheDocument();
  } finally {
    setRememberAgentsPreference(true);
  }
});

it("an inline mention that opens the text replaces the pill's remembered agents", async () => {
  const h = mountSoloHistory();
  act(() => {
    h.commands().insertMention({ pubkey: second.pubkey, name: "Bea" });
    h.commands().insertText("about it");
  });
  expect(
    screen.getByRole("status", { name: "Sending to Bea. Change agents" }),
  ).toBeInTheDocument();
  expect(h.commands().recipients).toEqual([
    { pubkey: second.pubkey, name: "Bea" },
  ]);
  await choicesLoaded();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls.at(-1)?.[2]).toEqual([second.pubkey]);
});

function mountSoloChat(
  members: readonly string[],
  options: { history?: "idle" | "loading" | "ready"; viewer?: string } = {},
) {
  const viewer = options.viewer ?? "e".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setHistory(options.history ?? "ready");
  h.setLibrary([first, second]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  const list = {
    status: "ready" as const,
    channels: [{ id: "channel", channelType: "solo" as const, members }],
  };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      channels: { ...h.session.channels, list: () => list },
    } as unknown as RelaySession,
  });
  return { h, viewer };
}
const pillNamed = (names: string) =>
  screen.getByRole("status", { name: `Sending to ${names}. Change agents` });

it("with none of your messages loaded and no main or local agent among them, the pill takes all the chat's usable agents", () => {
  mountSoloChat([first.pubkey, second.pubkey]);
  expect(pillNamed("Ada, Bea")).toBeInTheDocument();
});

it("with none of your messages loaded, the main agent is chosen over the chat's other agents when it is a member", () => {
  setDefaultAgent("scope", second.pubkey);
  mountSoloChat([first.pubkey, second.pubkey]);
  expect(pillNamed("Bea")).toBeInTheDocument();
});

it("with none of your messages loaded, the first member agent that runs on this computer is chosen", () => {
  const control = localAgentsFixture([
    { ...localAgent, pubkey: second.pubkey, name: "Bea" },
  ]);
  const h = mount(
    { scope: `https://relay.example.test:${"d".repeat(64)}` },
    control,
    "e".repeat(64),
  );
  h.setLibrary([first, second]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  const list = {
    status: "ready" as const,
    channels: [
      {
        id: "channel",
        channelType: "solo" as const,
        members: [first.pubkey, second.pubkey],
      },
    ],
  };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      channels: { ...h.session.channels, list: () => list },
    } as unknown as RelaySession,
  });
  expect(pillNamed("Bea")).toBeInTheDocument();
});

it("with no usable agent in the chat, the pill falls back to your main agent", () => {
  localStorage.clear();
  setDefaultAgent("scope", second.pubkey);
  mountSoloChat(["f".repeat(64)]);
  // The chat's only other member is unknown, so routing is off until it loads.
  expect(screen.queryByRole("status", { name: /Change agents/ })).toBeNull();
  cleanup();
  const { h } = mountSoloChat(["e".repeat(64)]);
  expect(pillNamed("Bea")).toBeInTheDocument();
  expect(h.input()).toHaveValue("");
});

it("a Solo chat with a person tags the agent the viewer last tagged in the text, honoring the preference", () => {
  const person = "f".repeat(64);
  const viewer = "e".repeat(64);
  const open = () => {
    const opened = mountSoloChat([first.pubkey, person], { viewer });
    opened.h.setProfiles(
      new Map([
        [first.pubkey, { name: "Ada", isAgent: true }],
        [second.pubkey, { name: "Bea", isAgent: true }],
        [person, { name: "Pat" }],
      ]),
    );
    opened.h.setRows([
      editableMessage({ authorId: viewer, mentions: [first.pubkey] }),
    ]);
    return opened.h;
  };
  const h = open();
  expect(screen.queryByRole("status", { name: /Change agents/ })).toBeNull();
  expect(h.input()).toHaveValue("@Ada ");
  h.unmount();
  setRememberAgentsPreference(false);
  const off = open();
  expect(off.input()).toHaveValue("");
  setRememberAgentsPreference(true);
});

it("a Solo chat with a person that opens on ready history tags the agent at mount", () => {
  const person = "f".repeat(64);
  const viewer = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setHistory("ready");
  h.setLibrary([first, second]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [person, { name: "Pat" }],
    ]),
  );
  h.setRows([editableMessage({ authorId: viewer, mentions: [first.pubkey] })]);
  const list = {
    status: "ready" as const,
    channels: [
      {
        id: "channel",
        channelType: "solo" as const,
        members: [first.pubkey, person],
      },
    ],
  };
  // Switching to an own Solo chat mounts its composer afresh.
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      channels: { ...h.session.channels, list: () => list },
    } as unknown as RelaySession,
  });
  expect(h.input()).toHaveValue("@Ada ");
});

it("a hidden tab keeps the pill of a draft with prose when the history changes", () => {
  const viewer = "e".repeat(64);
  const { h } = mountSoloChat([first.pubkey, second.pubkey], {
    viewer,
    history: "loading",
  });
  h.setRows([editableMessage({ authorId: viewer, mentions: [first.pubkey] })]);
  h.setHistory("ready");
  const pill = (name: string) =>
    screen.getByRole("status", { name: `Sending to ${name}. Change agents` });
  expect(pill("Ada")).toBeInTheDocument();
  h.fill("for Ada");
  // Another device sends to Bea while this tab is hidden.
  h.retarget({ shown: false });
  h.setRows([
    editableMessage({ authorId: viewer, mentions: [first.pubkey] }),
    editableMessage({
      id: "2".repeat(64),
      authorId: viewer,
      mentions: [second.pubkey],
    }),
  ]);
  h.retarget({ shown: true });
  expect(h.input()).toHaveValue("for Ada");
  expect(pill("Ada")).toBeInTheDocument();
});

it("a saved chat's pick is restored whole while agent discovery is incomplete", () => {
  const viewer = "e".repeat(64);
  const ada = { pubkey: first.pubkey, name: "Ada" };
  const bea = { pubkey: second.pubkey, name: "Bea" };
  const pill = (name: string) =>
    screen.getByRole("status", { name: `Sending to ${name}. Change agents` });
  const before = mountSoloChat([first.pubkey, second.pubkey], { viewer });
  act(() => before.h.commands().audience?.only([ada, bea]));
  expect(pill("Ada, Bea")).toBeInTheDocument();
  before.h.unmount();
  // Bea's profile says agent, but her library hasn't loaded yet.
  const h = mount({}, undefined, viewer);
  h.setHistory("ready");
  h.setLibrary([first], "loading");
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  const list = {
    status: "ready" as const,
    channels: [
      {
        id: "channel",
        channelType: "solo" as const,
        members: [first.pubkey, second.pubkey],
      },
    ],
  };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      channels: { ...h.session.channels, list: () => list },
    } as unknown as RelaySession,
  });
  expect(pill("Ada, Bea")).toBeInTheDocument();
  h.setLibrary([first, second]);
  expect(pill("Ada, Bea")).toBeInTheDocument();
});

it("a pill that takes over from mount-time text seeding keeps the history's agent", () => {
  setDefaultAgent("scope", second.pubkey);
  const viewer = "e".repeat(64);
  const third = "f".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setHistory("ready");
  h.setLibrary([first, second]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  h.setRows([editableMessage({ authorId: viewer, mentions: [first.pubkey] })]);
  const list = {
    status: "ready" as const,
    channels: [
      {
        id: "channel",
        channelType: "solo" as const,
        members: [first.pubkey, second.pubkey, third],
      },
    ],
  };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      channels: { ...h.session.channels, list: () => list },
    } as unknown as RelaySession,
  });
  // A member's profile is loading: the text is seeded.
  expect(h.input()).toHaveValue("@Ada ");
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
      [third, { name: "Cal", isAgent: true }],
    ]),
  );
  // Alone with agents, the history's agent moves to the pill.
  expect(h.input()).toHaveValue("");
  expect(
    screen.getByRole("status", { name: "Sending to Ada. Change agents" }),
  ).toBeInTheDocument();
});

it("the pill waits for the chat's history before any stand-in seeds it", () => {
  const { h, viewer } = mountSoloChat([first.pubkey, second.pubkey], {
    history: "loading",
  });
  expect(pillNamed("")).toBeInTheDocument();
  h.setRows([
    editableMessage({
      id: "2".repeat(64),
      authorId: viewer,
      mentions: [second.pubkey],
    }),
  ]);
  expect(pillNamed("")).toBeInTheDocument();
  h.setHistory("ready");
  // The latest message wins over the chat's members.
  expect(pillNamed("Bea")).toBeInTheDocument();
});

it("a member whose profile has not loaded turns pill routing off", async () => {
  const unknown = "f".repeat(64);
  const { h } = mountSoloChat([first.pubkey, unknown]);
  expect(screen.queryByRole("status", { name: /Change agents/ })).toBeNull();
  expect(h.commands().audience).toBeUndefined();
  // The old mention rules apply: tag someone to send.
  h.fill("hello");
  h.submit();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Tag a person or agent to send",
  );
  expect(h.messages.send).not.toHaveBeenCalled();
  act(() => h.commands().insertMention(first));
  expect(h.commands().recipients).toEqual([first]);
  // Once the member is known as an agent, the pill takes over.
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [unknown, { name: "Cy", isAgent: true }],
    ]),
  );
  expect(h.commands().audience).toBeDefined();
});

it("sends now a shared Solo chat message whose only tag is a reference, like untagged conversation", async () => {
  localStorage.setItem("buzz-follow-up-behavior.v1", "queue");
  const h = mount();
  const guest = { pubkey: "d".repeat(64), name: "Guest" };
  const outside = { pubkey: "e".repeat(64), name: "Teammate" };
  h.setLibrary([{ pubkey: first.pubkey, name: "Honey" }]);
  h.setProfiles(
    new Map([
      [guest.pubkey, { name: "Guest" }],
      [outside.pubkey, { name: "Teammate" }],
    ]),
  );
  const activity = {
    status: "unavailable",
    records: [],
    turns: [],
    typing: [],
    local: [
      {
        agent: first.pubkey,
        channelId: "channel",
        messageId: "previous",
        state: "working",
        scope: "scope",
        threadRootId: "",
        startedAt: 1,
      },
    ],
  };
  const channelList = {
    status: "ready",
    channels: [
      {
        id: "channel",
        channelType: "solo",
        creator: "viewer",
        members: ["viewer", first.pubkey, guest.pubkey],
      },
    ],
  };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      viewer: "viewer",
      channels: { ...h.session.channels, list: () => channelList },
      channelWrites: {
        refreshMembership: async () => channelList.channels[0],
        addAgents: vi.fn(),
      },
      agentActivity: {
        activate: () => () => {},
        snapshot: () => activity,
        subscribe: () => () => {},
      },
    } as unknown as RelaySession,
  });
  act(() => {
    h.commands().insertMention(outside);
    h.commands().insertText("what did they say?");
  });
  await choicesLoaded();
  // The draft shows the reference before it sends.
  expect(
    within(h.input()).getByRole("img", {
      name: "Person Teammate, not in this chat, won't be notified",
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("status", { name: "People outside this chat" }),
  ).toHaveTextContent("Teammate isn't in this chat and won't be notified.");
  h.submit();
  // A reference addresses nobody: with a person in the chat this is
  // conversation, which goes out now, not a queued agent follow-up.
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
  expect(h.messages.send.mock.calls[0]?.[5]).toEqual([outside.pubkey]);
  expect(
    screen.queryByRole("region", { name: "Queued follow-ups" }),
  ).toBeNull();
});

it.each(["joined", "left"] as const)(
  "decides a follow-up's queue from the fresh roster when the named person %s",
  async (change) => {
    localStorage.setItem("buzz-follow-up-behavior.v1", "queue");
    const h = mount();
    const pat = { pubkey: "e".repeat(64), name: "Pat" };
    h.setLibrary([{ pubkey: first.pubkey, name: "Honey" }]);
    h.setProfiles(new Map([[pat.pubkey, { name: "Pat" }]]));
    const activity = {
      status: "unavailable",
      records: [],
      turns: [],
      typing: [],
      local: [
        {
          agent: first.pubkey,
          channelId: "channel",
          messageId: "previous",
          state: "working",
          scope: "scope",
          threadRootId: "",
          startedAt: 1,
        },
      ],
    };
    // The rendered roster and the send's fresh read disagree about Pat.
    const before = ["viewer", first.pubkey];
    const after = [...before, pat.pubkey];
    const channel = (members: string[]) => ({
      id: "channel",
      channelType: "solo",
      creator: "viewer",
      members,
    });
    const channelList = {
      status: "ready",
      channels: [channel(change === "joined" ? before : after)],
    };
    h.retarget({
      ownSoloConversation: true,
      requireMention: true,
      session: {
        ...h.session,
        viewer: "viewer",
        channels: { ...h.session.channels, list: () => channelList },
        channelWrites: {
          refreshMembership: async () =>
            channel(change === "joined" ? after : before),
          addAgents: vi.fn(),
        },
        agentActivity: {
          activate: () => () => {},
          snapshot: () => activity,
          subscribe: () => () => {},
        },
      } as unknown as RelaySession,
    });
    act(() => {
      h.commands().insertMention(first);
      h.commands().insertMention(pat);
      h.commands().insertText("Follow up");
    });
    await choicesLoaded();
    h.submit();
    if (change === "joined") {
      // Pat is in the chat now, so the message addresses a person: it goes
      // out at once instead of waiting in a queue it could not leave.
      await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
      expect(h.messages.send.mock.calls[0]?.[2]).toEqual([
        first.pubkey,
        pat.pubkey,
      ]);
      expect(
        screen.queryByRole("region", { name: "Queued follow-ups" }),
      ).toBeNull();
    } else {
      // Pat left, so Pat is only named and the agent follow-up is queued.
      await screen.findByRole("region", { name: "Queued follow-ups" });
      expect(h.messages.send).not.toHaveBeenCalled();
    }
  },
);

it("queues a tagged agent follow-up while agent choices no longer list it", async () => {
  localStorage.setItem("buzz-follow-up-behavior.v1", "queue");
  const h = mount();
  h.setLibrary([{ pubkey: first.pubkey, name: "Honey" }]);
  const activity = {
    status: "unavailable",
    records: [],
    turns: [],
    typing: [],
    local: [
      {
        agent: first.pubkey,
        channelId: "channel",
        messageId: "previous",
        state: "working",
        scope: "scope",
        threadRootId: "",
        startedAt: 1,
      },
    ],
  };
  // A store snapshot keeps its identity until the store changes. The
  // working agent is a member, so it is never taken for a reference.
  const channelList = {
    status: "ready",
    channels: [
      {
        id: "channel",
        channelType: "solo",
        creator: "viewer",
        members: [first.pubkey],
      },
    ],
  };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      viewer: "viewer",
      channels: { ...h.session.channels, list: () => channelList },
      channelWrites: {
        refreshMembership: async () => ({
          id: "channel",
          members: [first.pubkey],
        }),
        addAgents: vi.fn(),
      },
      agentActivity: {
        activate: () => () => {},
        snapshot: () => activity,
        subscribe: () => () => {},
      },
    } as unknown as RelaySession,
  });
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertText("Follow up");
  });
  // The library reloads and, for now, no longer lists the tagged agent.
  h.setLibrary([]);
  await choicesLoaded();
  h.submit();
  await screen.findByRole("region", { name: "Queued follow-ups" });
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("reopens a queued message's chips as chips and saves only the ones its edit kept", async () => {
  localStorage.setItem("buzz-follow-up-behavior.v1", "queue");
  const chips = folderChips();
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const h = mount();
  h.setLibrary([{ pubkey: first.pubkey, name: "Honey" }]);
  const activity = {
    status: "unavailable",
    records: [],
    turns: [],
    typing: [],
    local: [
      {
        agent: first.pubkey,
        channelId: "channel",
        messageId: "previous",
        state: "working",
        scope: "scope",
        threadRootId: "",
        startedAt: 1,
      },
    ],
  };
  const channelList = {
    status: "ready",
    channels: [
      {
        id: "channel",
        channelType: "solo",
        creator: "viewer",
        members: [first.pubkey],
      },
    ],
  };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    extensions: { tools: none, inline: none, completions: chips.completions },
    session: {
      ...h.session,
      viewer: "viewer",
      channels: { ...h.session.channels, list: () => channelList },
      channelWrites: {
        refreshMembership: async () => ({
          id: "channel",
          members: [first.pubkey],
        }),
        addAgents: vi.fn(),
      },
      agentActivity: {
        activate: () => () => {},
        snapshot: () => activity,
        subscribe: () => () => {},
      },
    } as unknown as RelaySession,
  });
  chips.type(h, "Use @no");
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertText(" now");
  });
  await choicesLoaded();
  h.submit();
  const queue = await screen.findByRole("region", {
    name: "Queued follow-ups",
  });
  const saved = () =>
    Object.keys(localStorage)
      .filter((key) => key.includes("follow-up:"))
      .map((key) => JSON.parse(localStorage.getItem(key) ?? "null"));
  expect(saved().map((row) => row.tokens)).toEqual([[chips.folder]]);

  const edit = async () => {
    await userEvent.click(
      within(queue).getByRole("button", { name: "Edit queued message" }),
    );
    expect(
      await within(h.input()).findByRole("img", { name: "Folder @notes" }),
    ).toBeVisible();
  };
  // Opening an edit never saves it over the message draft, even when its
  // chips come back before the edit's target settles.
  h.fill("Draft A");
  await waitFor(() =>
    expect(readView("scope", "draft:channel", null)).toMatchObject({
      text: "Draft A",
    }),
  );
  await edit();
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(readView("scope", "draft:channel", null)).toMatchObject({
    text: "Draft A",
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
  expect(h.input()).toHaveValue("Draft A");
  h.fill("");
  // An edit that keeps the chip keeps its folder.
  await edit();
  h.submit();
  await waitFor(() => expect(h.input()).toHaveValue(""));
  expect(saved().map((row) => row.tokens)).toEqual([[chips.folder]]);
  // Typing over the chip removes it, and its folder with it.
  await edit();
  h.fill("Use /notes now");
  expect(
    within(h.input()).queryByRole("img", { name: "Folder @notes" }),
  ).not.toBeInTheDocument();
  h.submit();
  await waitFor(() =>
    expect(saved().map((row) => row.text)).toEqual(["Use /notes now"]),
  );
  expect(saved()[0]).not.toHaveProperty("tokens");
  expect(h.messages.send).not.toHaveBeenCalled();
});

it.each([
  "available",
  "archived",
  "readOnly",
  "removed",
  "converted",
  "compacting",
] as const)(
  "revalidates a queued Solo follow-up when the chat is %s at completion",
  async (mode) => {
    localStorage.setItem("buzz-follow-up-behavior.v1", "queue");
    const agents = mode === "compacting" ? sessionAgents("channel") : undefined;
    const h = mount({}, undefined, undefined, agents);
    h.setLibrary([{ pubkey: first.pubkey, name: "Honey" }]);
    const listeners = new Set<() => void>();
    let state = "working";
    let members = [first.pubkey];
    let activity = snapshot();
    const channel = {
      id: "channel",
      channelType: "solo",
      creator: "viewer",
      archived: false,
      readOnly: false,
    };
    // A store snapshot keeps its identity until the store changes.
    const channelList = { status: "ready", channels: [channel] };
    h.retarget({
      ownSoloConversation: true,
      requireMention: true,
      session: {
        ...h.session,
        viewer: "viewer",
        channels: {
          ...h.session.channels,
          list: () => channelList,
        },
        channelWrites: {
          refreshMembership: async () => ({
            id: "channel",
            members,
          }),
          addAgents: vi.fn(),
        },
        agentActivity: {
          activate: () => () => {},
          snapshot: () => activity,
          subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      } as unknown as RelaySession,
    });
    function snapshot() {
      return {
        status: "unavailable",
        records: [],
        turns: [],
        typing: [],
        local: [
          {
            agent: first.pubkey,
            channelId: "channel",
            messageId: "previous",
            state,
            scope: "scope",
            threadRootId: "",
            startedAt: 1,
          },
        ],
      };
    }
    act(() => {
      h.commands().insertMention(first);
      h.commands().insertText("Follow up");
    });
    await choicesLoaded();
    h.submit();
    await screen.findByRole("region", { name: "Queued follow-ups" });
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send" })).toBeVisible();
    h.fill("Keep typing");
    if (mode === "compacting") {
      act(() => agents?.setSessionState("compacting"));
      expect(screen.getByRole("button", { name: "Send" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    }
    if (mode === "removed") members = [];
    else if (mode === "converted") {
      channel.channelType = "group";
      h.retarget({ ownSoloConversation: false });
    } else if (mode !== "available" && mode !== "compacting")
      channel[mode] = true;
    act(() => {
      state = "done";
      activity = snapshot();
      for (const listener of listeners) listener();
    });
    if (mode !== "available") {
      await screen.findByText(
        mode === "compacting"
          ? "Wait for compaction to finish, or interrupt it."
          : mode === "removed"
            ? "A queued recipient is no longer a member of this chat."
            : mode === "converted"
              ? "This Solo chat or its recipients are no longer available."
              : "This chat is no longer available for sending.",
      );
      expect(h.messages.send).not.toHaveBeenCalled();
      expect(
        screen.getByRole("region", { name: "Queued follow-ups" }),
      ).toContainElement(
        screen.getByRole("button", { name: "@Honey Follow up" }),
      );
      if (mode === "compacting") {
        act(() => agents?.setSessionState("idle"));
        fireEvent.click(screen.getByRole("button", { name: "Send" }));
        await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
        expect(h.input()).toHaveValue("Keep typing");
        return;
      }
      fireEvent.click(
        screen.getByRole("button", { name: "Remove queued message" }),
      );
      await waitFor(() =>
        expect(
          screen.queryByRole("region", { name: "Queued follow-ups" }),
        ).toBeNull(),
      );
      expect(h.messages.send).not.toHaveBeenCalled();
      return;
    }
    await waitFor(() =>
      expect(h.messages.send).toHaveBeenCalledWith(
        "channel",
        "@Honey Follow up",
        [first.pubkey],
        [],
        expect.objectContaining({ key: expect.stringMatching(/^follow-up:/) }),
        [],
        {},
      ),
    );
    expect(h.input()).toHaveValue("Keep typing");
    expect(
      screen.queryByRole("region", { name: "Queued follow-ups" }),
    ).toBeNull();
  },
);

it.each([
  ["in the tool row", undefined],
  ["beside Send", "send" as const],
])(
  "withholds recording tools %s while a message edit cannot take attachments",
  async (_where, placement) => {
    const empty: readonly never[] = [];
    const tools: readonly Contribution<ComposerTool>[] = [
      {
        id: "capture",
        key: "test/capture",
        pluginId: "test",
        revision: "1",
        title: "Capture",
        ...(placement ? { placement } : {}),
        component: ({ capture }) =>
          capture ? <button type="button">Start recording</button> : null,
      },
    ];
    const extensions = {
      tools: { snapshot: () => tools, subscribe: () => () => {} },
      inline: { snapshot: () => empty, subscribe: () => () => {} },
      completions: { snapshot: () => empty, subscribe: () => () => {} },
    };
    const h = await mountUploadComposer({ editable: true, extensions });
    h.unmount();
    const viewer = h.owner.session.viewer;
    if (!viewer) throw new Error("Expected upload viewer");
    const view = render(
      <MessageComposer
        session={h.owner.session}
        scope={h.scope}
        channelId="channel"
        channelName="General"
        extensions={extensions}
        editMessages={[editableMessage({ authorId: viewer })]}
      />,
      { wrapper: ToastProvider },
    );
    const input = within(view.container).getByRole("textbox");
    expect(
      screen.getByRole("button", { name: "Start recording" }),
    ).toBeVisible();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input).toHaveAccessibleName("Edit message");
    expect(
      screen.queryByRole("button", { name: "Start recording" }),
    ).toBeNull();
    fireEvent.click(
      within(view.container).getByRole("button", { name: "Cancel edit" }),
    );
    expect(
      screen.getByRole("button", { name: "Start recording" }),
    ).toBeVisible();
  },
);

it.each([true, false])(
  "Solo human addressing is explicit for owner=%s and only references outsiders",
  async (owner) => {
    const h = mount();
    const human = { pubkey: "e".repeat(64), name: "Teammate" };
    const channel = {
      id: "channel",
      name: "Work",
      channelType: "solo" as const,
      members: [first.pubkey, human.pubkey],
    };
    const list = { status: "ready" as const, channels: [channel] };
    const refreshMembership = vi.fn(async () => channel);
    const addAgents = vi.fn();
    const session = {
      ...h.session,
      channels: { list: () => list, subscribeList: () => () => {} },
      channelWrites: { refreshMembership, addAgents },
    } as unknown as RelaySession;
    h.setLibrary([first]);
    h.retarget({ session, soloConversation: true, ownSoloConversation: owner });
    act(() => h.commands().insertMention(human));
    await choicesLoaded();
    h.submit();
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([human.pubkey]);
    expect(addAgents).not.toHaveBeenCalled();
    // A selected human loses membership before the fresh send check: they
    // become a reference, which addresses nobody.
    act(() => h.commands().insertMention(human));
    channel.members = [first.pubkey];
    h.submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Tag an agent to send.",
    );
    expect(h.messages.send).toHaveBeenCalledOnce();
    // With an agent tagged, the outside human goes out as a reference.
    act(() => h.commands().insertMention(first));
    h.submit();
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(2));
    expect(h.messages.send.mock.calls[1]?.[2]).toEqual([first.pubkey]);
    expect(h.messages.send.mock.calls[1]?.[5]).toEqual([human.pubkey]);
    expect(addAgents).not.toHaveBeenCalled();
  },
);

it("adds a known agent while one agent source failed, but refuses a name it cannot tell from a reference", async () => {
  const h = mount();
  const stranger = { pubkey: "e".repeat(64), name: "Stranger" };
  const channel = {
    id: "channel",
    name: "Work",
    channelType: "solo" as const,
    members: ["viewer"],
  };
  const list = { status: "ready" as const, channels: [channel] };
  const addAgents = vi.fn();
  h.retarget({
    soloConversation: true,
    ownSoloConversation: true,
    session: {
      ...h.session,
      viewer: "viewer",
      channels: { list: () => list, subscribeList: () => () => {} },
      channelWrites: { refreshMembership: async () => channel, addAgents },
    } as unknown as RelaySession,
  });
  // One source failed; the other still lists the viewer's agent.
  h.setLibrary([first], "ready", "Relay inventory unavailable");
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertText("hi");
  });
  await choicesLoaded();
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
  expect(addAgents).toHaveBeenCalledOnce();
  // A key the partial list lacks may be an agent it failed to read, so the
  // composer does not take it as a reference.
  h.fill("");
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertMention(stranger);
  });
  expect(
    screen.getByText(
      "This recipient is no longer available. Remove it or refresh choices.",
    ),
  ).toBeVisible();
  expect(h.commands().recipients.map((p) => p.pubkey)).not.toContain(
    stranger.pubkey,
  );
  // One picked while the read was complete is refused if the send's read is not.
  h.setLibrary([first]);
  act(() => {
    h.commands().insertMention(stranger);
    h.commands().insertText("ask her");
  });
  h.setLibrary([first], "ready", "Relay inventory unavailable");
  h.submit();
  expect(
    await screen.findByText("Could not load your agents. Retry."),
  ).toBeVisible();
  expect(h.messages.send).toHaveBeenCalledOnce();
});

it.each([false, true])(
  "a reference in an agents-only Solo chat never joins the pill's agents (agent tagged=%s)",
  async (tagged) => {
    const { h, ada, sendingTo } = mountSoloAgents();
    const carol = { pubkey: "e".repeat(64), name: "Carol" };
    act(() => {
      if (tagged) h.commands().insertMention(ada);
      h.commands().insertMention(carol);
      h.commands().insertText("what did she say?");
    });
    // A reference addresses nobody, so it does not replace the pill's agent.
    expect(sendingTo("Ada")).toBeInTheDocument();
    expect(h.commands().audience?.named).toBe(tagged);
    // The agent menu cannot route to a reference either.
    act(() => h.commands().audience?.toggle(carol));
    expect(sendingTo("Ada")).toBeInTheDocument();
    h.submit();
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([ada.pubkey]);
    expect(h.messages.send.mock.calls[0]?.[5]).toEqual([carol.pubkey]);
    // The next message keeps the agent, not the person this one named.
    await waitFor(() => expect(h.input()).toHaveValue(""));
    expect(sendingTo("Ada")).toBeInTheDocument();
    h.fill("thanks");
    h.submit();
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(2));
    expect(h.messages.send.mock.calls[1]?.[2]).toEqual([ada.pubkey]);
    expect(h.messages.send.mock.calls[1]?.[5] ?? []).toEqual([]);
  },
);

it("keeps an owned agent's chip on the pill while the agent read refreshes", () => {
  // Bea is the viewer's agent but not yet in the chat.
  const { h, bea, sendingTo } = mountSoloAgents({ members: [first.pubkey] });
  act(() => {
    h.commands().insertMention(bea);
    h.commands().insertText("hi");
  });
  expect(sendingTo("Bea")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  // A refresh drops the agents until it completes; the chip is still an
  // agent, not a reference, and the send keeps its recipient.
  h.setLibrary([first, second], "loading");
  expect(sendingTo("Bea")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  h.setLibrary([first, second]);
  expect(sendingTo("Bea")).toBeInTheDocument();
});

it("keeps an owned agent's chip on the pill when its composer remounts during a refresh", () => {
  const { h, bea, sendingTo } = mountSoloAgents({ members: [first.pubkey] });
  act(() => {
    h.commands().insertMention(bea);
    h.commands().insertText("hi");
  });
  expect(sendingTo("Bea")).toBeInTheDocument();
  h.setLibrary([first, second], "loading");
  // Away and back before the read completes: the restored draft's chip is
  // still classified by the last complete read, not lost with the composer.
  h.remount();
  expect(h.input()).toHaveTextContent("@Bea hi");
  expect(sendingTo("Bea")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  h.setLibrary([first, second]);
  expect(sendingTo("Bea")).toBeInTheDocument();
});

it("takes an agent a partial read lists as an agent, even when an older complete read lacks it", async () => {
  const { h, bea, sendingTo } = mountSoloAgents({ members: [first.pubkey] });
  // The last complete read predates Bea; a newer partial read lists her. A
  // reference chip, removed again, classified names under the older read.
  h.setLibrary([first]);
  act(() =>
    h.commands().insertMention({ pubkey: "e".repeat(64), name: "Carol" }),
  );
  h.fill("");
  expect(sendingTo("Ada")).toBeInTheDocument();
  h.setLibrary([first, second], "ready", "Relay inventory unavailable");
  act(() => {
    h.commands().insertMention(bea);
    h.commands().insertText("hi");
  });
  // Tagging Bea replaces the pill's Ada, as for any agent.
  expect(sendingTo("Bea")).toBeInTheDocument();
  expect(h.commands().audience?.recipients).toEqual([bea]);
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([bea.pubkey]);
  expect(h.messages.send.mock.calls[0]?.[5] ?? []).toEqual([]);
});

it("sends only to a restored agent chip a cold partial read has not listed yet", async () => {
  // An earlier session saved a draft tagging Bea, the viewer's agent outside
  // the chat.
  const before = mountSoloAgents({ members: [first.pubkey] });
  act(() => {
    before.h.commands().insertMention(before.bea);
    before.h.commands().insertText("hi");
  });
  before.h.unmount();
  // The draft's saved pick is Ada.
  writeView("scope", "draft:channel:agents", [before.ada]);
  // A fresh session: its first read lists Ada but not Bea, and no read has
  // completed.
  const h = mount({}, undefined, "viewer");
  h.setLibrary([first], "ready", "Relay inventory unavailable");
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [second.pubkey, { name: "Bea", isAgent: true }],
    ]),
  );
  const list = {
    ...soloList,
    channels: [{ ...soloList.channels[0], members: [first.pubkey] }],
  };
  h.retarget({
    soloConversation: true,
    session: {
      ...h.session,
      viewer: "viewer",
      channels: { ...h.session.channels, list: () => list },
      channelWrites: {
        refreshMembership: async () => ({
          id: "channel",
          channelType: "solo",
          members: [first.pubkey],
        }),
        addAgents: vi.fn(),
      },
    } as unknown as RelaySession,
  });
  expect(h.input()).toHaveTextContent("@Bea hi");
  // The send's refresh completes the read, and it lists Bea.
  vi.mocked(h.session.agentLibrary.refresh).mockImplementation(async () =>
    h.setLibrary([first, second]),
  );
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  // Bea is the only recipient: the pill's Ada does not join her.
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([second.pubkey]);
  expect(h.messages.send.mock.calls[0]?.[5] ?? []).toEqual([]);
});

it("does not seed the pill with another person's agent outside the Solo chat", () => {
  setDefaultAgent("scope", first.pubkey);
  const viewer = "f".repeat(64);
  const theirs = "e".repeat(64);
  const h = mount({}, undefined, viewer);
  h.setLibrary([], "loading");
  const list = {
    status: "ready" as const,
    channels: [
      { id: "channel", channelType: "solo" as const, members: [first.pubkey] },
    ],
  };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      channels: { ...h.session.channels, list: () => list },
    } as unknown as RelaySession,
  });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Ada", isAgent: true }],
      [theirs, { name: "Otto", isAgent: true }],
    ]),
  );
  // The viewer last sent to an agent that has since left the chat.
  h.setRows([editableMessage({ authorId: viewer, mentions: [theirs] })]);
  h.setLibrary([first]);
  // The main agent stands in instead.
  expect(
    screen.getByRole("status", { name: "Sending to Ada. Change agents" }),
  ).toBeInTheDocument();
});

it("recovers an uploaded follow-up instead of queuing it after its chat disappeared", async () => {
  localStorage.setItem("buzz-follow-up-behavior.v1", "queue");
  const h = mount();
  h.setLibrary([{ pubkey: first.pubkey, name: "Honey" }]);
  const gate = deferred<ReturnType<typeof uploadDescriptor>>();
  const upload = vi.fn(() => gate.promise);
  let present = true;
  const activity = { status: "unavailable", local: [], turns: [], typing: [] };
  // Store snapshots keep their identity until the store changes.
  const presentList = {
    status: "ready",
    channels: [{ id: "channel", channelType: "solo", creator: "viewer" }],
  };
  const absentList = { status: "ready", channels: [] };
  h.retarget({
    ownSoloConversation: true,
    requireMention: true,
    session: {
      ...h.session,
      viewer: "viewer",
      attachments: { upload },
      channels: {
        ...h.session.channels,
        list: () => (present ? presentList : absentList),
      },
      channelWrites: {
        refreshMembership: async () => ({
          id: "channel",
          members: [first.pubkey],
        }),
        addAgents: vi.fn(),
      },
      agentActivity: {
        activate: () => () => {},
        subscribe: () => () => {},
        snapshot: () => activity,
      },
    } as unknown as RelaySession,
  });
  act(() => {
    h.commands().insertMention(first);
    h.commands().insertText("Follow up with attachment");
  });
  fireEvent.change(screen.getByLabelText("Choose attachments"), {
    target: {
      files: [new NodeFile(["notes"], "notes.txt", { type: "text/plain" })],
    },
  });
  h.submit();
  await waitFor(() => expect(upload).toHaveBeenCalledOnce());
  // Removal has already happened when background publication reaches the queue.
  present = false;
  await act(async () => gate.resolve(uploadDescriptor()));
  await waitFor(() =>
    expect(h.input()).toHaveValue("@Honey Follow up with attachment"),
  );
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("region", { name: "Queued follow-ups" }),
  ).toBeNull();
  expect(h.input()).toHaveValue("@Honey Follow up with attachment");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Remove notes.txt" }),
    ).toBeVisible(),
  );
});

it("replaces recipients atomically while preserving prose, selection and undo", async () => {
  const h = mount();
  const replacement = { ...second, name: "Mary Jane" };
  h.fill("Before prose after");
  act(() => {
    h.input().setSelectionRange(7, 7);
    h.commands().insertMention(first);
  });
  expect(h.input()).toHaveValue("Before @Honey prose after");
  act(() => {
    h.input().setSelectionRange(16, 21);
    expect(h.commands().replaceRecipients([replacement, replacement])).toBe(
      true,
    );
  });
  expect(h.input()).toHaveValue("@Mary Jane Before prose after");
  expect(h.commands().recipients.map((person) => person.pubkey)).toEqual([
    second.pubkey,
  ]);
  const selected = h
    .input()
    .value.slice(h.input().selectionStart, h.input().selectionEnd);
  expect(selected).toBe("ose a");
  act(() => h.input().undo(false));
  expect(h.input()).toHaveValue("Before @Honey prose after");
  expect(h.commands().recipients.map((person) => person.pubkey)).toEqual([
    first.pubkey,
  ]);
  act(() => expect(h.commands().replaceRecipients([])).toBe(true));
  expect(h.input()).toHaveValue("Before prose after");
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalled());
  expect(h.messages.send.mock.calls[0]?.[2]).toEqual([]);
});

it("rejects recipient replacement atomically for invalid and unavailable identities", () => {
  const h = mount({ inviteAgents: true });
  h.fill("Keep prose");
  act(() => h.commands().insertMention(first));
  const before = h.input().value;
  for (const recipients of [
    [second, { pubkey: "c".repeat(64), name: "Missing" }],
    [{ pubkey: "bad", name: "Invalid" }],
    [{ ...second, name: "" }],
  ]) {
    act(() => expect(h.commands().replaceRecipients(recipients)).toBe(false));
    expect(h.input()).toHaveValue(before);
  }
});

it.each(["disabled", "retarget", "unmount"])(
  "revokes replacement commands after %s",
  (transition) => {
    const h = mount();
    const replace = h.commands().replaceRecipients;
    const guarded = h.commands().replaceRecipientsIfEmpty;
    if (transition === "disabled") h.retarget({ disabled: true });
    else if (transition === "retarget") h.retarget({ channelId: "other" });
    else h.unmount();
    act(() => expect(replace([second])).toBe(false));
    act(() => expect(guarded?.([second])).toBe(false));
  },
);

it("rejects replacement while editing a sent message and when the draft would exceed its length limit", () => {
  const h = mount({}, undefined, first.pubkey);
  h.setRows([editableMessage()]);
  fireEvent.keyDown(h.input(), { key: "ArrowUp" });
  const edit = h.input().value;
  act(() => expect(h.commands().replaceRecipients([second])).toBe(false));
  expect(h.input()).toHaveValue(edit);
  fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }));
  h.fill("x".repeat(16000));
  act(() => expect(h.commands().replaceRecipients([first])).toBe(false));
  expect(h.input()).toHaveValue("x".repeat(16000));
});

it("keeps automatic recipient replacements out of recent mention ranking", () => {
  const h = mount();
  act(() => h.commands().insertMention(first));
  const before = [...(mentionHistory(h.session, "channel") ?? [])];
  expect(before).toEqual([[first.pubkey, 1]]);
  act(() => expect(h.commands().replaceRecipients([second])).toBe(true));
  expect([...(mentionHistory(h.session, "channel") ?? [])]).toEqual(before);
});

it("previews a picked GIF while preserving its source through undo and send", async () => {
  const { h, enable } = await mountGifComposer();
  const source = "![Party](https://emoji.test/party.gif)";
  h.fill(source);
  expect(within(h.input()).getByRole("img", { name: "Party" })).toHaveAttribute(
    "src",
    "https://emoji.test/party.gif",
  );
  expect(h.input()).toHaveValue(source);
  expect(h.input()).not.toHaveTextContent(source);
  await h.user.keyboard("{Control>}z{/Control}");
  expect(h.input()).toHaveValue("");
  await h.user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  expect(within(h.input()).getByRole("img", { name: "Party" })).toBeVisible();
  await enable(false);
  expect(h.input().querySelector("[data-gif-preview]")).toBeNull();
  expect(h.input()).toHaveTextContent(source);
  expect(h.input().querySelector('[contenteditable="false"]')).toBeNull();
  expect(h.input()).toHaveValue(source);
  await enable(true);
  expect(within(h.input()).getByRole("img", { name: "Party" })).toBeVisible();
  h.submit();
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    source,
    [],
    [],
  );
});

it("preserves source when a GIF preview adopts a custom emoji token", async () => {
  const { h } = await mountGifComposer();
  h.setEmoji([{ shortcode: "party", url: "https://emoji.test/party.png" }]);
  const source = "![:party:](https://emoji.test/party.gif)";
  h.fill(source.slice(0, -1));
  expect(within(h.input()).getByRole("img", { name: ":party:" })).toBeVisible();
  await h.user.keyboard(")");
  expect(h.input()).toHaveValue(source);
  expect(h.input().querySelector("[data-gif-preview]")).not.toBeNull();
});

it.each([
  "`![Party](https://emoji.test/party.gif)`",
  "```\n![Party](https://emoji.test/party.gif)\n```",
  "![Party](javascript:party.gif)",
])("keeps literal or unsafe GIF source as text: %s", async (source) => {
  const { h } = await mountGifComposer();
  h.fill(source);
  expect(h.input().querySelector("[data-gif-preview]")).toBeNull();
});

async function mountGifComposer() {
  const root = new Context();
  const runtime = new PluginRuntime(root, async () => emojiPlugin);
  const service = new ConversationService(root);
  onTestFinished(async () => {
    await runtime.dispose();
    await root.fiber.dispose();
  });
  const plugin = {
    manifest: { id: "buzz.emoji", name: "Emoji", apiVersion: 1 as const },
    enabled: true,
    source: "external" as const,
    revision: "one",
    previous: null,
    reloadable: true,
    error: null,
  };
  const enable = async (enabled: boolean) => {
    await act(async () => {
      runtime.reconcile(enabled ? [plugin] : []);
      await vi.waitFor(() =>
        expect(service.tools.snapshot()).toHaveLength(enabled ? 1 : 0),
      );
    });
  };
  await enable(true);
  const h = mount({ extensions: service });
  return { h, enable };
}

it("re-renders a composer accessory when panel availability changes", () => {
  function Accessory({ canOpen }: ComposerAccessoryProps) {
    return (
      <button type="button" disabled={!canOpen("panel:notes")}>
        Open notes
      </button>
    );
  }
  const accessory: Contribution<ComposerAccessory> = {
    id: "notes",
    key: "test/notes",
    pluginId: "test",
    revision: "1",
    title: "Notes",
    component: Accessory,
  };
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const accessories = [accessory];
  const extensions = {
    tools: none,
    inline: none,
    accessories: { snapshot: () => accessories, subscribe: () => () => {} },
  };
  const h = mount();
  h.retarget({ extensions, canOpenLink: () => false });
  expect(h.getByRole("button", { name: "Open notes" })).toBeDisabled();
  h.retarget({ canOpenLink: () => true });
  expect(h.getByRole("button", { name: "Open notes" })).toBeEnabled();
});

it("guards automatic recipient changes using the current draft prose", () => {
  const h = mount();
  const replace = h.commands().replaceRecipientsIfEmpty;
  act(() => h.commands().insertMention(first));
  act(() => expect(replace?.([second])).toBe(true));
  expect(h.commands().recipients.map((person) => person.pubkey)).toEqual([
    second.pubkey,
  ]);
  h.fill("Written draft");
  act(() => h.commands().insertMention(first));
  const before = h.input().value;
  act(() => expect(replace?.([second])).toBe(false));
  expect(h.input()).toHaveValue(before);
  expect(h.commands().recipients.map((person) => person.pubkey)).toEqual([
    first.pubkey,
  ]);
  act(() => expect(h.commands().replaceRecipients([second])).toBe(true));
  expect(h.input().value).toContain("Written draft");
  h.fill(" \n ");
  act(() => expect(replace?.([second])).toBe(true));
});

function folderChips() {
  const publishes: ComposerCompletionProps["publish"][] = [];
  function Completion({ publish }: ComposerCompletionProps) {
    useLayoutEffect(() => {
      publishes.push(publish);
    }, [publish]);
    return null;
  }
  const provider: Contribution<ComposerCompletion> = {
    id: "folders",
    key: "buzz.mentions/folders",
    pluginId: "buzz.mentions",
    endKeys: MENTION_END_KEYS,
    style: "mention",
    revision: "bundled",
    title: "Folder",
    match: ({ text, start }) => mentionQuery(text, start),
    component: Completion,
  };
  bundledContribution(provider);
  const providers = [provider];
  const folder = { kind: "folder", id: "/notes", label: "@notes" };
  return {
    folder,
    completions: { snapshot: () => providers, subscribe: () => () => {} },
    type(h: Pick<ReturnType<typeof mount>, "fill" | "input">, text: string) {
      h.fill(text);
      act(() => {
        publishes.at(-1)?.({
          items: [{ id: "notes", label: "notes", edit: { token: folder } }],
        } as unknown as CompletionResult);
      });
      fireEvent.keyDown(h.input(), { key: "Enter" });
    },
  };
}
it("inserts a bundled provider's chip as one atom and signs it into the sent message", async () => {
  const chips = folderChips();
  const { folder } = chips;
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const h = mount();
  h.retarget({
    extensions: { tools: none, inline: none, completions: chips.completions },
  });
  chips.type(h, "Use @no");
  // The chip's text is the folder's path; the chip shows its label.
  expect(h.input()).toHaveValue("Use /notes ");
  expect(
    within(h.input()).getByRole("img", { name: "Folder @notes" }),
  ).toHaveTextContent(/^@notes$/);
  // The relay writer reads the chips the composer is signing as it sends.
  let signed: string[][] = [];
  h.messages.send.mockImplementation((_to, content) => {
    signed = signedMessageTokenTags(content);
    return "channel-id";
  });
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(1));
  // The chip sends its text, the folder's path, in place of its label.
  expect(h.messages.send.mock.calls[0]?.[1]).toBe("Use /notes ");
  expect(signed).toEqual([
    [MESSAGE_TOKENS_TAG, JSON.stringify([folder])],
    [
      MESSAGE_TOKENS_TEXT_TAG,
      tokensTextDigest(h.messages.send.mock.calls.at(-1)?.[1] ?? ""),
    ],
  ]);
  // Nothing is left for a later, unrelated send.
  expect(signedMessageTokenTags("")).toEqual([]);
});

/** A mention provider the test publishes for, over the real `@` syntax. */
function mountPendingMention(
  options: Partial<MessageComposerProps> = {},
  agents?: Agents,
) {
  const publishes: ComposerCompletionProps["publish"][] = [];
  function Completion({ publish }: ComposerCompletionProps) {
    useLayoutEffect(() => {
      publishes.push(publish);
    }, [publish]);
    return null;
  }
  const completions: readonly Contribution<ComposerCompletion>[] = [
    {
      id: "mentions",
      key: "buzz.mentions/mentions",
      pluginId: "buzz.mentions",
      endKeys: MENTION_END_KEYS,
      style: "mention",
      revision: "1",
      title: "Mention",
      match: ({ text, start }) => mentionQuery(text, start),
      component: Completion,
    },
  ];
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const h = mount(
    {
      ...options,
      extensions: {
        tools: none,
        inline: none,
        completions: { snapshot: () => completions, subscribe: () => () => {} },
      },
    },
    undefined,
    undefined,
    agents,
  );
  const resolve = vi.fn<CompletionPending["resolve"]>();
  const publish = () => {
    const publish = publishes.at(-1);
    if (!publish) throw new Error("No mention query observed");
    return publish;
  };
  return {
    ...h,
    resolve,
    /** How many `@` queries the provider has been mounted for. */
    queries: () => publishes.length,
    publish,
    /** Type `@name`, publish an undecided result for it, then type `key`.
     * Returns the keydown's default-prevented state inverted: false when held. */
    hold(name: string, outcome: Promise<CompletionResolution>, key = " ") {
      resolve.mockImplementation(() => outcome);
      h.fill(`@${name}`);
      act(() => {
        publish()({ items: [], spacePending: { name, resolve } });
      });
      return fireEvent.keyDown(h.input(), { key });
    },
    chip: (name: string) =>
      within(h.input()).queryByRole("img", {
        name: `Resolving mention ${name}`,
      }),
  };
}

it("holds an undecided name on Space, then settles it into the recipient without reopening the chooser", async () => {
  const h = mountPendingMention();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  const outcome = deferred<MentionRecipient | null>();
  try {
    expect(h.hold("honey", outcome.promise)).toBe(false);
    expect(h.input()).toHaveValue("@honey ");
    expect(h.chip("honey")).toHaveAttribute("aria-busy", "true");
    expect(
      screen.queryByRole("region", { name: "Explicit mentions" }),
    ).toBeNull();
    expect(h.resolve).toHaveBeenCalledOnce();
    // The chip's `@` is not an open query: no provider mounts for "honey ".
    const queries = h.queries();
    await act(async () => outcome.resolve(first));
    expect(h.input()).toHaveValue("@Honey ");
    expect(h.chip("honey")).toBeNull();
    expect(
      within(
        screen.getByRole("region", { name: "Explicit mentions" }),
      ).getAllByRole("button"),
    ).toHaveLength(1);
    expect(h.queries()).toBe(queries);
    h.submit();
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      "@Honey ",
      [first.pubkey],
      [],
    );
  } finally {
    outcome.resolve(null);
  }
});

it("holds an undecided name on closing punctuation, which stays after the chip", async () => {
  const h = mountPendingMention();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  const outcome = deferred<MentionRecipient | null>();
  try {
    expect(h.hold("honey", outcome.promise, "'")).toBe(false);
    expect(h.input()).toHaveValue("@honey'");
    expect(h.chip("honey")).toHaveAttribute("aria-busy", "true");
    await h.user.keyboard("s turn");
    await act(async () => outcome.resolve(first));
    expect(h.input()).toHaveValue("@Honey's turn");
    expect(h.chip("honey")).toBeNull();
    h.submit();
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      "@Honey's turn",
      [first.pubkey],
      [],
    );
  } finally {
    outcome.resolve(null);
  }
});

it("leaves Space literal beside a loaded longer member name and selects that name on the next Space", async () => {
  // The real chooser over the real `@` syntax, with the directory read held:
  // `Mira Example` continues `mira` whatever the read finds, so the first
  // Space is prose, not a pending chip, and the query stays open for the word
  // that completes the name.
  const completions: readonly Contribution<ComposerCompletion>[] = [
    {
      id: "mentions",
      key: "buzz.mentions/mentions",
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
  const h = mount({
    extensions: {
      tools: none,
      inline: none,
      completions: { snapshot: () => completions, subscribe: () => () => {} },
    },
  });
  const people = vi.fn(() => new Promise<never>(() => {}));
  h.retarget({
    session: {
      ...h.session,
      channels: { ...h.session.channels, ensureList: () => {} },
      directMessages: { people },
    } as unknown as RelaySession,
  });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Mira Example" }],
      [second.pubkey, { name: "Other Member" }],
    ]),
  );
  const chip = () =>
    within(h.input()).queryByRole("img", { name: /^Resolving mention / });
  await h.user.type(h.input(), "@mira");
  // The chooser has published for `mira` once its row shows.
  await screen.findByRole("option", { name: /Mira Example/ });
  await h.user.keyboard(" ");
  expect(h.input()).toHaveValue("@mira ");
  expect(chip()).toBeNull();
  await h.user.keyboard("Example hi");
  expect(h.input()).toHaveValue("@Mira Example hi");
  expect(chip()).toBeNull();
  expect(
    within(
      screen.getByRole("region", { name: "Explicit mentions" }),
    ).getAllByRole("button"),
  ).toHaveLength(1);
  h.submit();
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "@Mira Example hi",
    [first.pubkey],
    [],
  );
});

/** The real chooser over the real `@` syntax with `Mira Example` only in the
 * directory and every member named, so the first Space is undecided. Each
 * `people` read is held until the test releases it. */
function mountDirectoryMention(
  options: {
    agents?: Agents;
    channel?: object;
    session?: object;
    /** Native agent inventory; absent, the agent list has only the library. */
    control?: LocalAgents;
    inviteAgents?: boolean;
    /** More DM capabilities beside the held directory search. */
    directMessages?: object;
  } = {},
) {
  const provider: Contribution<ComposerCompletion> = {
    id: "mentions",
    key: "buzz.mentions/mentions",
    pluginId: "buzz.mentions",
    endKeys: MENTION_END_KEYS,
    style: "mention",
    revision: "1",
    title: "Mention",
    match: ({ text, start }) => mentionQuery(text, start),
    component: MentionCompletion,
  };
  bundledContribution(provider);
  const completions = [provider];
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const h = mount(
    {
      extensions: {
        tools: none,
        inline: none,
        completions: {
          snapshot: () => completions,
          subscribe: () => () => {},
        },
      },
      ...(options.inviteAgents ? { inviteAgents: true } : {}),
    },
    options.control,
    undefined,
    options.agents,
  );
  const list = {
    status: "ready",
    channels: h.session.channels
      .list()
      .channels.map((channel) => ({ ...channel, ...options.channel })),
  };
  type Page = { people: readonly MentionRecipient[]; hasMore: boolean };
  const reads: ((page: Page) => void)[] = [];
  const people = vi.fn(
    (query: string) =>
      new Promise<Page>((resolve) => {
        reads.push(resolve);
        void query;
      }),
  );
  const add = vi.fn(async (channelId: string, pubkey: string) => {
    const channel = list.channels.find((item) => item.id === channelId);
    if (channel?.members) channel.members = [...channel.members, pubkey];
  });
  h.retarget({
    session: {
      ...h.session,
      channels: {
        ...h.session.channels,
        list: () => list,
        ensureList: () => {},
      },
      directMessages: { people, ...options.directMessages },
      memberAdditions: { add },
      ...options.session,
    } as unknown as RelaySession,
  });
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Other Member" }],
      [second.pubkey, { name: "Another Member" }],
    ]),
  );
  return {
    ...h,
    people,
    add,
    /** Answer every read made so far with `page`. */
    release: (page: Page) =>
      act(async () => {
        for (const read of reads.splice(0)) read(page);
      }),
    chip: (name: string) =>
      within(h.input()).queryByRole("img", {
        name: `Resolving mention ${name}`,
      }),
    recipients: () =>
      within(
        screen.getByRole("region", { name: "Explicit mentions" }),
      ).getAllByRole("button"),
    /** Type `@mira`, wait for the chooser to publish, then type Space. */
    async holdMira() {
      await h.user.type(h.input(), "@mira");
      await screen.findByText("Searching community…");
      await h.user.keyboard(" ");
      expect(h.input()).toHaveValue("@mira ");
      expect(this.chip("mira")).toHaveAttribute("aria-busy", "true");
    },
  };
}
const mira = { pubkey: "c".repeat(64), name: "Mira Example" };

/** The owner's agent in another community, as `Agents.joinable()` offers it. */
function elsewhereAgent(agent: MentionRecipient) {
  const snapshot = { agents: [], teams: [] };
  const types: never[] = [];
  const joinable = [
    { key: agent.pubkey, ...agent, relay: "wss://oss.example.com" },
  ];
  return {
    snapshot: () => snapshot,
    subscribe: () => () => {},
    find: () => undefined,
    types: () => types,
    joinable: () => joinable,
    join: vi.fn(),
  } as unknown as Agents;
}

it.each([
  ["at once when every member is named", true],
  ["once the pending name resolves", false],
])(
  "tags a member who shares its name with the owner's agent from another community, %s",
  async (_, named) => {
    // The other community's agent never makes a name here ambiguous, in the
    // chooser or in the resolver.
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Mira" }),
      channel: { channelType: "stream" },
    });
    h.setProfiles(
      new Map([
        [first.pubkey, { name: "Mira" }],
        ...(named
          ? [[second.pubkey, { name: "Another Member" }] as const]
          : []),
      ]),
    );
    await h.user.type(h.input(), "@mira");
    await screen.findByRole("option", { name: /In oss\.example\.com/ });
    await h.user.keyboard(" ");
    if (!named) {
      // A member's name still unknown keeps the chooser from deciding Space.
      expect(h.chip("mira")).toHaveAttribute("aria-busy", "true");
      await waitFor(() => expect(h.people).toHaveBeenCalled());
      await h.release({ people: [], hasMore: false });
    }
    await waitFor(() => expect(h.input()).toHaveValue("@Mira "));
    expect(h.chip("mira")).toBeNull();
    expect(h.recipients()).toHaveLength(1);
    h.submit();
    await act(async () => {});
    expect(h.messages.send).toHaveBeenCalledOnce();
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([first.pubkey]);
  },
);

it("does not offer the owner's agent from another community when one of their agents here has its name", async () => {
  const h = mountDirectoryMention({
    agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Mira" }),
    channel: { channelType: "stream" },
  });
  h.setLibrary([{ pubkey: first.pubkey, name: "Mira" }]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Mira" }],
      [second.pubkey, { name: "Another Member" }],
    ]),
  );
  await h.user.type(h.input(), "@mira");
  // Rows from other communities install with the members' rows.
  await screen.findByRole("option", { name: /Mira/ });
  expect(
    screen.queryByRole("option", { name: /In oss\.example\.com/ }),
  ).toBeNull();
  await h.user.keyboard(" ");
  await waitFor(() => expect(h.input()).toHaveValue("@Mira "));
  expect(h.recipients()).toHaveLength(1);
});

it.each([
  ["from the chooser", true],
  ["once the pending name resolves", false],
])(
  "tags the owner's agent here that is not in the channel, not its namesake from another community, %s",
  async (_, named) => {
    // The owner's agents here have their names whether or not they are
    // members, so the other community's namesake is never offered.
    const goose = { pubkey: "f".repeat(64), name: "Goose" };
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Goose" }),
      channel: { channelType: "stream" },
      session: { viewer: first.pubkey },
    });
    h.setLibrary([goose]);
    // A member's name still unknown keeps the chooser from deciding Space.
    if (!named)
      h.setProfiles(new Map([[first.pubkey, { name: "Other Member" }]]));
    await h.user.type(h.input(), "@goose");
    expect(
      await screen.findByRole("option", { name: /Goose/ }),
    ).toHaveAccessibleName(/Not in channel/);
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await h.user.keyboard(" ");
    if (!named) {
      expect(h.chip("goose")).toHaveAttribute("aria-busy", "true");
      await waitFor(() => expect(h.people).toHaveBeenCalled());
      await h.release({ people: [], hasMore: false });
    }
    await waitFor(() => expect(h.input()).toHaveValue("@Goose "));
    expect(h.chip("goose")).toBeNull();
    expect(h.recipients()).toHaveLength(1);
    // jsdom's chooser events are untrusted: the selected agent stays a
    // reference until the sender opts in with the draft switch.
    expect(addSwitch("Goose")).not.toBeChecked();
    await h.user.click(addSwitch("Goose"));
    expect(addSwitch("Goose")).toBeChecked();
    expect(h.add).not.toHaveBeenCalled();
    h.submit();
    // The agent here is added, without the elsewhere bring dialog.
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.add.mock.calls).toEqual([["channel", goose.pubkey]]);
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([goose.pubkey]);
    expect(h.messages.send.mock.calls[0]?.[5] ?? []).toEqual([]);
  },
);

it("selects the owner's agent from another community on Space at once, while the search runs", async () => {
  const rocket = { pubkey: "e".repeat(64), name: "Rocket" };
  const h = mountDirectoryMention({
    agents: elsewhereAgent(rocket),
    channel: { channelType: "stream" },
  });
  await h.user.type(h.input(), "@rocket");
  await screen.findByRole("option", { name: /In oss\.example\.com/ });
  await screen.findByText("Searching community…");
  await h.user.keyboard(" ");
  // A directory result found later could not outrank it.
  expect(h.input()).toHaveValue("@Rocket ");
  expect(h.chip("rocket")).toBeNull();
  expect(h.recipients()).toHaveLength(1);
  h.submit();
  expect(await screen.findByRole("dialog")).toHaveTextContent(
    /Bring Rocket into/,
  );
  expect(h.messages.send).not.toHaveBeenCalled();
});

it.each([
  ["from the chooser", true],
  ["once the pending name resolves", false],
])(
  "selects the owner's agent from another community over a same-named directory result, %s",
  async (_, named) => {
    const rocket = { pubkey: "e".repeat(64), name: "Rocket" };
    const stranger = { pubkey: "d".repeat(64), name: "Rocket" };
    const h = mountDirectoryMention({
      agents: elsewhereAgent(rocket),
      channel: { channelType: "stream" },
    });
    // A member's name still unknown keeps the chooser from deciding Space.
    if (!named)
      h.setProfiles(new Map([[first.pubkey, { name: "Other Member" }]]));
    await h.user.type(h.input(), "@rocket");
    await screen.findByRole("option", { name: /In oss\.example\.com/ });
    if (named) {
      await waitFor(() => expect(h.people).toHaveBeenCalled());
      await h.release({ people: [stranger], hasMore: false });
      await screen.findByRole("option", { name: /Not in channel/ });
    }
    await h.user.keyboard(" ");
    if (!named) {
      expect(h.chip("rocket")).toHaveAttribute("aria-busy", "true");
      await waitFor(() => expect(h.people).toHaveBeenCalled());
      await h.release({ people: [stranger], hasMore: false });
    }
    await waitFor(() => expect(h.input()).toHaveValue("@Rocket "));
    expect(h.chip("rocket")).toBeNull();
    expect(h.recipients()).toHaveLength(1);
    h.submit();
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      /Bring Rocket into/,
    );
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it.each([
  ["never shows it when one of theirs here has its name", true],
  ["adds it below the shown rows once theirs here are known", false],
])(
  "holds the owner's agent from another community while their agents here load: %s",
  async (_, namesake) => {
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Mira" }),
      channel: { channelType: "stream" },
    });
    h.setLibrary([], "loading");
    h.setProfiles(
      new Map([
        [first.pubkey, { name: "Mira" }],
        [second.pubkey, { name: "Another Member" }],
      ]),
    );
    await h.user.type(h.input(), "@mira");
    // The member's row installs without waiting.
    await screen.findByRole("option", { name: /Mira/ });
    await screen.findByText("Loading recipients…");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    h.setLibrary(namesake ? [{ pubkey: first.pubkey, name: "Mira" }] : []);
    await screen.findByText("Searching community…");
    if (namesake) {
      expect(screen.getAllByRole("option")).toHaveLength(1);
      expect(
        screen.queryByRole("option", { name: /No longer available/ }),
      ).toBeNull();
    } else
      expect(screen.getAllByRole("option").at(-1)).toHaveAccessibleName(
        /In oss\.example\.com/,
      );
  },
);

it.each([
  ["from the chooser", true],
  ["once the pending name resolves", false],
])(
  "adds the owner's agent here that loads after a longer member name shows, above directory people, and tags it, %s",
  async (_, loaded) => {
    // The owner's agent here is only in the library, so it loads after the
    // member's row installs. Its namesake from another community is never
    // offered.
    const jitter = { pubkey: "f".repeat(64), name: "Jitter" };
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Jitter" }),
      channel: { channelType: "stream" },
      session: { viewer: first.pubkey },
    });
    h.setLibrary([], "loading");
    h.setProfiles(
      new Map([
        [first.pubkey, { name: "Jitterbug" }],
        [second.pubkey, { name: "Another Member" }],
      ]),
    );
    await h.user.type(h.input(), "@jitter");
    await screen.findByRole("option", { name: /Jitterbug/ });
    await screen.findByText("Loading recipients…");
    if (loaded) {
      // The search settles first; its people wait with the held rows.
      await waitFor(() => expect(h.people).toHaveBeenCalled());
      await h.release({
        people: [{ pubkey: "d".repeat(64), name: "Jitterbird" }],
        hasMore: false,
      });
      expect(screen.getAllByRole("option")).toHaveLength(1);
    } else {
      await h.user.keyboard(" ");
      expect(h.chip("jitter")).toHaveAttribute("aria-busy", "true");
    }
    h.setLibrary([jitter]);
    if (loaded) {
      await waitFor(() =>
        expect(screen.getAllByRole("option")).toHaveLength(3),
      );
      const [member, here, found] = screen.getAllByRole("option");
      expect(member).toHaveAccessibleName(/Jitterbug/);
      expect(here).toHaveAccessibleName(/^JitterAgentNot in channel/);
      expect(found).toHaveAccessibleName(/Jitterbird/);
      await h.user.keyboard(" ");
    }
    await waitFor(() => expect(h.input()).toHaveValue("@Jitter "));
    expect(h.chip("jitter")).toBeNull();
    expect(h.recipients()).toHaveLength(1);
    // jsdom's chooser events are untrusted: the selected agent stays a
    // reference until the sender opts in with the draft switch.
    expect(addSwitch("Jitter")).not.toBeChecked();
    await h.user.click(addSwitch("Jitter"));
    expect(addSwitch("Jitter")).toBeChecked();
    expect(h.add).not.toHaveBeenCalled();
    h.submit();
    // The agent here is added, without the elsewhere bring dialog.
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.add.mock.calls).toEqual([["channel", jitter.pubkey]]);
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([jitter.pubkey]);
    expect(h.messages.send.mock.calls[0]?.[5] ?? []).toEqual([]);
  },
);

it.each([
  ["Space", " "],
  ["Enter", "{Enter}"],
])(
  "shows the owner's agent from another community above a namesake the search found while their agents here load, and %s picks it",
  async (_, key) => {
    const rocket = { pubkey: "e".repeat(64), name: "Rocket" };
    const stranger = { pubkey: "d".repeat(64), name: "Rocket" };
    const h = mountDirectoryMention({
      agents: elsewhereAgent(rocket),
      channel: { channelType: "stream" },
    });
    h.setLibrary([], "loading");
    await h.user.type(h.input(), "@rocket");
    await waitFor(() => expect(h.people).toHaveBeenCalled());
    // The search finds the stranger before the owner's agents here load.
    await h.release({ people: [stranger], hasMore: false });
    h.setLibrary([]);
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    const [top, below] = screen.getAllByRole("option");
    expect(top).toHaveAccessibleName(/In oss\.example\.com/);
    expect(below).toHaveAccessibleName(/Not in channel/);
    await h.user.keyboard(key);
    await waitFor(() => expect(h.input()).toHaveValue("@Rocket "));
    expect(h.recipients()).toHaveLength(1);
    h.submit();
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      /Bring Rocket into/,
    );
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

/**
 * The owner's agent Rocket from another community was archived here as Comet,
 * the name cached here. The search finds a stranger named Comet. The owner's
 * agents here are loading; `load()` lists the archived one.
 */
function mountCachedAlias() {
  const rocket = { pubkey: "e".repeat(64), name: "Rocket" };
  const archives = { status: "ready" as const, archived: [rocket.pubkey] };
  const h = mountDirectoryMention({
    agents: elsewhereAgent(rocket),
    channel: { channelType: "stream" },
    session: {
      archives: {
        snapshot: () => archives,
        subscribe: () => () => {},
        state: (key: string) =>
          key === rocket.pubkey ? "archived" : "not-archived",
        ensure: async () => {},
      },
    },
  });
  h.setLibrary([], "loading");
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Other Member" }],
      [second.pubkey, { name: "Another Member" }],
      [rocket.pubkey, { name: "Comet" }],
    ]),
  );
  return {
    ...h,
    stranger: { pubkey: "d".repeat(64), name: "Comet" },
    load: () => h.setLibrary([{ pubkey: rocket.pubkey, name: "Comet" }]),
  };
}

it.each([
  ["Space", " "],
  ["Enter", "{Enter}"],
])(
  "holds a namesake the search found for the name cached here for the owner's agent from another community, and %s picks that agent",
  async (_, key) => {
    const h = mountCachedAlias();
    await h.user.type(h.input(), "@comet");
    await waitFor(() => expect(h.people).toHaveBeenCalled());
    await h.release({ people: [h.stranger], hasMore: false });
    // The stranger waits with the owner's agent.
    await screen.findByText("Loading recipients…");
    expect(screen.queryByRole("option", { name: /Comet|Rocket/ })).toBeNull();
    h.load();
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(2));
    const [top, below] = screen.getAllByRole("option");
    expect(top).toHaveAccessibleName(/In oss\.example\.com/);
    expect(below).toHaveAccessibleName(/Not in channel/);
    await h.user.keyboard(key);
    await waitFor(() => expect(h.input()).toHaveValue("@Rocket "));
    expect(h.recipients()).toHaveLength(1);
    h.submit();
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      /Bring Rocket into/,
    );
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it("settles a pending mention of the name cached here for the owner's agent from another community into that agent, not a namesake the search found", async () => {
  const h = mountCachedAlias();
  await h.user.type(h.input(), "@comet");
  // The chooser is open and searching.
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.user.keyboard(" ");
  expect(h.chip("comet")).toHaveAttribute("aria-busy", "true");
  h.load();
  // Answers the chooser's search, and the resolver's had it read the directory.
  await h.release({ people: [h.stranger], hasMore: false });
  await waitFor(() => expect(h.input()).toHaveValue("@Rocket "));
  expect(h.chip("comet")).toBeNull();
  h.submit();
  expect(await screen.findByRole("dialog")).toHaveTextContent(
    /Bring Rocket into/,
  );
});

it.each([
  ["from the chooser", true],
  ["once the pending name resolves", false],
])(
  "tags a member while the owner's agents here load when no agent from another community matches, %s",
  async (_, named) => {
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Rocket" }),
      channel: { channelType: "stream" },
    });
    h.setLibrary([], "loading");
    h.setProfiles(
      new Map([
        [first.pubkey, { name: "Alice" }],
        ...(named
          ? [[second.pubkey, { name: "Another Member" }] as const]
          : []),
      ]),
    );
    await h.user.type(h.input(), "@alice");
    await screen.findByRole("option", { name: /Alice/ });
    // Only a query such an agent matches waits for the owner's agents here.
    await screen.findByText("Searching community…");
    await h.user.keyboard(" ");
    if (named) expect(h.input()).toHaveValue("@Alice ");
    else {
      // A member's name still unknown keeps the chooser from deciding Space.
      expect(h.chip("alice")).toHaveAttribute("aria-busy", "true");
      await waitFor(() => expect(h.people).toHaveBeenCalled());
      await h.release({ people: [], hasMore: false });
      await waitFor(() => expect(h.input()).toHaveValue("@Alice "));
    }
    expect(h.chip("alice")).toBeNull();
    expect(h.recipients()).toHaveLength(1);
  },
);

it("rereads the agent library on Retry when it failed and the owner has agents in other communities", async () => {
  const h = mountDirectoryMention({
    agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Rocket" }),
    channel: { channelType: "stream" },
  });
  h.setLibrary([], "error", "Could not read agent inventory.");
  await h.user.type(h.input(), "@rocket");
  await screen.findByText("Could not load agents. Retry to refresh.");
  expect(h.session.agentLibrary.refresh).not.toHaveBeenCalled();
  await h.user.click(screen.getByRole("option", { name: "Retry suggestions" }));
  expect(h.session.agentLibrary.refresh).toHaveBeenCalledOnce();
  h.setLibrary([]);
  await waitFor(() =>
    expect(
      screen.queryByText("Could not load agents. Retry to refresh."),
    ).toBeNull(),
  );
  expect(
    screen.getByRole("option", { name: /In oss\.example\.com/ }),
  ).toHaveAttribute("aria-disabled", "false");
});

it.each([
  ["from the chooser", true],
  ["once the pending name resolves", false],
])(
  "never offers the owner's agent from another community while reading their agents here fails, and tags their namesake here once Retry finds it, %s",
  async (_, named) => {
    // The owner's agent here is only in the library, which the failed read omits.
    const jitter = { pubkey: "f".repeat(64), name: "Jitter" };
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Jitter" }),
      channel: { channelType: "stream" },
      session: { viewer: first.pubkey },
    });
    h.setLibrary([], "error", "Could not read agent inventory.");
    // A member's name still unknown keeps the chooser from deciding Space.
    if (!named)
      h.setProfiles(new Map([[first.pubkey, { name: "Other Member" }]]));
    await h.user.type(h.input(), "@jitter");
    await screen.findByText("Could not load agents. Retry to refresh.");
    expect(
      screen.queryByRole("option", { name: /In oss\.example\.com/ }),
    ).toBeNull();
    await waitFor(() => expect(h.people).toHaveBeenCalled());
    // A settled search leaves the chooser nothing to wait for.
    if (named) await h.release({ people: [], hasMore: false });
    // The resolver first reads the members' names; hold it there.
    const names = deferred<void>();
    onTestFinished(() => names.resolve());
    if (!named)
      vi.mocked(h.session.profiles.ensure).mockImplementationOnce(
        () => names.promise,
      );
    await h.user.keyboard(" ");
    if (!named) {
      expect(h.chip("jitter")).toHaveAttribute("aria-busy", "true");
      await act(async () => names.resolve());
      await h.release({ people: [], hasMore: false });
    }
    // Neither tags the other community's agent: the text stays prose.
    await waitFor(() => expect(h.chip("jitter")).toBeNull());
    expect(h.input()).toHaveValue("@jitter ");
    expect(
      screen.queryByRole("region", { name: "Explicit mentions" }),
    ).toBeNull();
    await h.user.keyboard("@jitter");
    await screen.findByText("Could not load agents. Retry to refresh.");
    await h.user.click(
      screen.getByRole("option", { name: "Retry suggestions" }),
    );
    expect(h.session.agentLibrary.refresh).toHaveBeenCalledOnce();
    h.setLibrary([jitter]);
    // Only the owner's agent here. Its namesake was never shown, so no row
    // is disabled.
    expect(
      await screen.findByRole("option", { name: /Jitter/ }),
    ).toHaveAccessibleName(/Not in channel/);
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await h.user.keyboard(" ");
    if (!named) {
      expect(h.chip("jitter")).toHaveAttribute("aria-busy", "true");
      await h.release({ people: [], hasMore: false });
    }
    await waitFor(() => expect(h.input()).toHaveValue("@jitter @Jitter "));
    expect(h.chip("jitter")).toBeNull();
    expect(h.recipients()).toHaveLength(1);
    // jsdom's chooser events are untrusted: the selected agent stays a
    // reference until the sender opts in with the draft switch.
    expect(addSwitch("Jitter")).not.toBeChecked();
    await h.user.click(addSwitch("Jitter"));
    expect(addSwitch("Jitter")).toBeChecked();
    expect(h.add).not.toHaveBeenCalled();
    h.submit();
    // The agent here is added, without the elsewhere bring dialog.
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.add.mock.calls).toEqual([["channel", jitter.pubkey]]);
    expect(h.messages.send.mock.calls[0]?.[2]).toEqual([jitter.pubkey]);
    expect(h.messages.send.mock.calls[0]?.[5] ?? []).toEqual([]);
  },
);

it.each([
  ["from the chooser", true],
  ["once the pending name resolves", false],
])(
  "keeps a namesake the search found from taking Space while reading the owner's agents here fails, %s",
  async (_, named) => {
    // Had the read listed them, the owner's own Jitter, here or in another
    // community, would outrank this one: the full choice set is unknown.
    const stranger = { pubkey: "d".repeat(64), name: "Jitter" };
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Jitter" }),
      channel: { channelType: "stream" },
    });
    h.setLibrary([], "error", "Could not read agent inventory.");
    // A member's name still unknown keeps the chooser from deciding Space.
    if (!named)
      h.setProfiles(new Map([[first.pubkey, { name: "Other Member" }]]));
    await h.user.type(h.input(), "@jitter");
    await screen.findByText("Could not load agents. Retry to refresh.");
    await waitFor(() => expect(h.people).toHaveBeenCalled());
    if (named) {
      await h.release({ people: [stranger], hasMore: false });
      // It waits with the other community's agent.
      expect(
        screen.queryByRole("option", { name: /Not in channel/ }),
      ).toBeNull();
    }
    // The resolver first reads the members' names; hold it there.
    const names = deferred<void>();
    onTestFinished(() => names.resolve());
    if (!named)
      vi.mocked(h.session.profiles.ensure).mockImplementationOnce(
        () => names.promise,
      );
    await h.user.keyboard(" ");
    if (!named) {
      expect(h.chip("jitter")).toHaveAttribute("aria-busy", "true");
      await act(async () => names.resolve());
      await h.release({ people: [stranger], hasMore: false });
    }
    await waitFor(() => expect(h.chip("jitter")).toBeNull());
    expect(h.input()).toHaveValue("@jitter ");
    expect(
      screen.queryByRole("region", { name: "Explicit mentions" }),
    ).toBeNull();
  },
);

it("keeps the agent library on a Retry that does not need it", async () => {
  const h = mountDirectoryMention({
    agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Rocket" }),
    channel: { channelType: "stream" },
    session: {
      directMessages: {
        people: vi.fn(() => Promise.reject(new Error("offline"))),
      },
    },
  });
  await h.user.type(h.input(), "@rocket");
  await screen.findByText(
    "Could not search community people. Retry to refresh.",
  );
  await h.user.click(screen.getByRole("option", { name: "Retry suggestions" }));
  expect(h.session.agentLibrary.refresh).not.toHaveBeenCalled();
  expect(
    screen.getByRole("option", { name: /In oss\.example\.com/ }),
  ).toHaveAttribute("aria-disabled", "false");
});

/** The composer's toolbar mention picker alone, as the bundled plugin mounts it. */
const pickerOnly: MessageComposerProps["extensions"] = (() => {
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const picker: readonly Contribution<ComposerTool>[] = [
    {
      id: "picker",
      key: "buzz.mentions/picker",
      pluginId: "buzz.mentions",
      revision: "1",
      title: "Mentions",
      component: (props) => (
        <MentionPicker
          session={props.session}
          scope={props.scope}
          channelId={props.channelId}
          disabled={props.disabled}
          inviteAgents={props.inviteAgents}
          select={props.insertMention}
        />
      ),
    },
  ];
  return {
    tools: { snapshot: () => picker, subscribe: () => () => {} },
    inline: none,
    completions: none,
  };
})();

/** A DM where tagging an agent adds it, as its Access dialog does. */
const dmAddsAgents = () => ({
  channel: { channelType: "dm" },
  session: { viewer: first.pubkey },
  directMessages: {
    available: true,
    agentsInPlace: true,
    add: vi.fn(async () => "channel"),
  },
});

it.each([
  ["starts", "stream", {}],
  ["does not start", "dm", {}],
  ["starts", "dm that adds agents", dmAddsAgents()],
])(
  "%s reading the owner's agents here when a %s composer mounts and the owner has agents in other communities",
  (starts, channelType, options) => {
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Rocket" }),
      channel: { channelType },
      ...options,
    });
    h.setLibrary([], "idle");
    h.retarget({ extensions: pickerOnly });
    // The composer's picker is mounted; nobody has typed `@`.
    expect(
      screen.getByRole("button", { name: "Mention a member" }),
    ).toBeInTheDocument();
    if (starts === "starts")
      expect(h.session.agentLibrary.refresh).toHaveBeenCalled();
    else expect(h.session.agentLibrary.refresh).not.toHaveBeenCalled();
  },
);

it.each([
  ["from the chooser", true],
  ["once the pending name resolves", false],
])(
  "offers and tags the owner's uniquely named agent from another community in a DM that adds agents, %s",
  async (_, named) => {
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: "e".repeat(64), name: "Rocket" }),
      ...dmAddsAgents(),
    });
    h.setLibrary([], "idle");
    // A member's name still unknown keeps the chooser from deciding Space.
    if (!named)
      h.setProfiles(new Map([[first.pubkey, { name: "Other Member" }]]));
    await h.user.type(h.input(), "@rocket");
    // Its name rule needs the owner's agents here, so the DM reads them.
    await screen.findByText("Loading recipients…");
    await waitFor(() =>
      expect(h.session.agentLibrary.refresh).toHaveBeenCalled(),
    );
    if (named) {
      h.setLibrary([]);
      expect(
        await screen.findByRole("option", { name: /Rocket/ }),
      ).toHaveAccessibleName(/In oss\.example\.com/);
      await h.user.keyboard(" ");
    } else {
      await h.user.keyboard(" ");
      expect(h.chip("rocket")).toHaveAttribute("aria-busy", "true");
      h.setLibrary([]);
      await waitFor(() => expect(h.people).toHaveBeenCalled());
      await h.release({ people: [], hasMore: false });
    }
    await waitFor(() => expect(h.input()).toHaveValue("@Rocket "));
    expect(h.chip("rocket")).toBeNull();
    expect(h.recipients()).toHaveLength(1);
    h.submit();
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Bring Rocket into",
    );
  },
);

/** Native inventory is ready, so the agent list reads `ready` while the
 * library that lists the owner's agents here still loads. */
function mountNativeReadyHold() {
  const rocket = { pubkey: "e".repeat(64), name: "Rocket" };
  const h = mountDirectoryMention({
    agents: elsewhereAgent(rocket),
    channel: { channelType: "stream" },
    control: localAgentsFixture(),
  });
  h.setLibrary([], "loading");
  expect(h.session.agentChoices.snapshot().status).toBe("ready");
  return h;
}

it("shows the toolbar picker loading, not empty, while the owner's agents here load with native inventory ready", async () => {
  const h = mountNativeReadyHold();
  h.retarget({ extensions: pickerOnly });
  await h.user.click(screen.getByRole("button", { name: "Mention a member" }));
  const search = screen.getByRole("searchbox", {
    name: "Search community people and agents",
  });
  await waitFor(() => expect(search).toHaveFocus());
  await h.user.type(search, "rocket");
  expect(screen.getByText("Loading agents…")).toBeInTheDocument();
  expect(screen.queryByText("No matching channel members.")).toBeNull();
  // The directory finds no one; the held agent is still to come.
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [], hasMore: false });
  expect(screen.getByText("Loading agents…")).toBeInTheDocument();
  expect(screen.queryByText("No matching channel members.")).toBeNull();
  h.setLibrary([]);
  // Picker rows are buttons; the inline chooser's are options.
  await screen.findByRole("button", { name: /Rocket.*In oss\.example\.com/ });
  expect(screen.queryByText("Loading agents…")).toBeNull();
  expect(screen.queryByText("No matching channel members.")).toBeNull();
});

it("shows the inline chooser loading while the owner's agents here load with native inventory ready", async () => {
  const h = mountNativeReadyHold();
  await h.user.type(h.input(), "@rocket");
  await screen.findByText("Loading recipients…");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [], hasMore: false });
  expect(screen.getByText("Loading recipients…")).toBeInTheDocument();
  h.setLibrary([]);
  await screen.findByRole("option", { name: /In oss\.example\.com/ });
  expect(screen.queryByText("Loading recipients…")).toBeNull();
});

/** Open the toolbar picker and focus its search field. */
async function openPicker(h: ReturnType<typeof mountDirectoryMention>) {
  h.retarget({ extensions: pickerOnly });
  await h.user.click(
    screen.getByRole("button", { name: /^Mention a member( or agent)?$/ }),
  );
  const search = screen.getByRole("searchbox");
  await waitFor(() => expect(search).toHaveFocus());
  return search;
}

it("shows the toolbar picker loading, not empty, while inviting agents waits for the library with native inventory ready", async () => {
  const rocket = { pubkey: "e".repeat(64), name: "Rocket" };
  const h = mountDirectoryMention({
    channel: { channelType: "stream" },
    control: localAgentsFixture(),
    inviteAgents: true,
  });
  h.setLibrary([], "loading");
  expect(h.session.agentChoices.snapshot().status).toBe("ready");
  const search = await openPicker(h);
  expect(search).toHaveAccessibleName("Search members and agents");
  await h.user.type(search, "rocket");
  expect(screen.getByText("Loading agents…")).toBeInTheDocument();
  expect(screen.queryByText("No matching channel members.")).toBeNull();
  h.setLibrary([rocket]);
  await screen.findByRole("button", { name: /Rocket/ });
  expect(screen.queryByText("Loading agents…")).toBeNull();
  expect(screen.queryByText("No matching channel members.")).toBeNull();
});

it("shows the toolbar picker's Retry, not empty, after the agent read fails", async () => {
  const h = mountDirectoryMention({ channel: { channelType: "stream" } });
  h.setLibrary([], "error", "Could not read agent inventory.");
  const search = await openPicker(h);
  await h.user.type(search, "rocket");
  expect(
    screen.getByRole("button", { name: "Retry agent list" }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Loading agents…")).toBeNull();
  expect(screen.queryByText("No matching channel members.")).toBeNull();
  // The read lands with no Rocket: now nothing matches.
  h.setLibrary([]);
  await screen.findByText("No matching channel members.");
  expect(screen.queryByRole("button", { name: "Retry agent list" })).toBeNull();
});

it("does not say the toolbar picker is loading agents while channel membership loads", async () => {
  const h = mountDirectoryMention({ channel: { channelType: "stream" } });
  h.retarget({
    session: {
      ...h.session,
      channels: {
        ...h.session.channels,
        list: () => ({ status: "loading", channels: [] }),
        ensureList: () => {},
      },
    } as unknown as RelaySession,
  });
  await openPicker(h);
  expect(
    screen.getByText("Channel membership unavailable."),
  ).toBeInTheDocument();
  expect(screen.queryByText("Loading agents…")).toBeNull();
  expect(screen.queryByText("No matching channel members.")).toBeNull();
});

it("settles a pending mention into the owner's agent from another community once their agents here load", async () => {
  const rocket = { pubkey: "e".repeat(64), name: "Rocket" };
  const h = mountDirectoryMention({
    agents: elsewhereAgent(rocket),
    channel: { channelType: "stream" },
  });
  h.setLibrary([], "loading");
  await h.user.type(h.input(), "@rocket");
  await screen.findByText("Loading recipients…");
  await h.user.keyboard(" ");
  expect(h.chip("rocket")).toHaveAttribute("aria-busy", "true");
  // The directory read stays held: the name settles without it.
  h.setLibrary([]);
  await waitFor(() => expect(h.input()).toHaveValue("@Rocket "));
  expect(h.chip("rocket")).toBeNull();
  h.submit();
  expect(await screen.findByRole("dialog")).toHaveTextContent(
    /Bring Rocket into/,
  );
});

const rocketKey = "e".repeat(64);
/** Enter `@` and the key as a user would: hex and npub typed, a `nostr:` key
 * pasted. Typed, the colon in `nostr:` selects or holds the name `nostr`
 * before it, as closing punctuation does (mentions README section 5). */
async function enterKey(
  h: ReturnType<typeof mountDirectoryMention>,
  typed: string,
) {
  if (!typed.startsWith("nostr:")) {
    await h.user.type(h.input(), `@${typed}`);
    return;
  }
  await h.user.type(h.input(), "@");
  await h.user.paste(typed);
}
it.each([
  ["hex key", rocketKey],
  ["npub", npubEncode(rocketKey)],
  ["nostr:npub", `nostr:${npubEncode(rocketKey)}`],
])(
  "settles a pending mention of the %s of the owner's agent from another community into it once their agents here load, after the directory found no one",
  async (_, typed) => {
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: rocketKey, name: "Rocket" }),
      channel: { channelType: "stream" },
    });
    h.setLibrary([], "loading");
    await enterKey(h, typed);
    // Its key holds the agent as its name does; the author lookup finds
    // no profile here first.
    await screen.findByText("Loading recipients…");
    await waitFor(() => expect(h.people).toHaveBeenCalled());
    await h.release({ people: [], hasMore: false });
    expect(screen.queryByRole("option")).toBeNull();
    await h.user.keyboard(" ");
    expect(h.chip(typed)).toHaveAttribute("aria-busy", "true");
    h.setLibrary([]);
    await waitFor(() => expect(h.input()).toHaveValue("@Rocket "));
    expect(h.chip(typed)).toBeNull();
    expect(h.recipients()).toHaveLength(1);
    h.submit();
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      /Bring Rocket into/,
    );
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it("shows the owner's agent from another community for its key once their agents here load, after the directory found no one, and Space tags it", async () => {
  const h = mountDirectoryMention({
    agents: elsewhereAgent({ pubkey: rocketKey, name: "Rocket" }),
    channel: { channelType: "stream" },
  });
  h.setLibrary([], "loading");
  await h.user.type(h.input(), `@${rocketKey}`);
  await screen.findByText("Loading recipients…");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [], hasMore: false });
  expect(screen.queryByRole("option")).toBeNull();
  h.setLibrary([]);
  await screen.findByRole("option", { name: /In oss\.example\.com/ });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await h.user.keyboard(" ");
  await waitFor(() => expect(h.input()).toHaveValue("@Rocket "));
  expect(h.recipients()).toHaveLength(1);
  h.submit();
  expect(await screen.findByRole("dialog")).toHaveTextContent(
    /Bring Rocket into/,
  );
  expect(h.messages.send).not.toHaveBeenCalled();
});

// One of the owner's agents here is named like their agent from another
// community, which name queries therefore never offer.
const jitterHere = { pubkey: "f".repeat(64), name: "Jitter" };

it("shows the owner's agent from another community for its key although one of theirs here has its name, and Space tags it", async () => {
  const h = mountDirectoryMention({
    agents: elsewhereAgent({ pubkey: rocketKey, name: "Jitter" }),
    channel: { channelType: "stream" },
  });
  h.setLibrary([jitterHere]);
  await h.user.type(h.input(), `@${rocketKey}`);
  // A key has no namesakes, so the name rule does not hide it.
  await screen.findByRole("option", { name: /In oss\.example\.com/ });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await h.user.keyboard(" ");
  expect(h.input()).toHaveValue("@Jitter ");
  expect(h.chip(rocketKey)).toBeNull();
  expect(h.recipients()).toHaveLength(1);
  h.submit();
  // Not "Jitter is not in this channel.": the agent here is not the recipient.
  expect(await screen.findByRole("dialog")).toHaveTextContent(
    /Bring Jitter into/,
  );
  expect(h.messages.send).not.toHaveBeenCalled();
});

it.each([
  ["hex key", rocketKey],
  ["npub", npubEncode(rocketKey)],
  ["nostr:npub", `nostr:${npubEncode(rocketKey)}`],
])(
  "settles a pending mention of the %s of the owner's agent from another community into it once their agents here load, although one of those has its name",
  async (_, typed) => {
    const h = mountDirectoryMention({
      agents: elsewhereAgent({ pubkey: rocketKey, name: "Jitter" }),
      channel: { channelType: "stream" },
    });
    h.setLibrary([], "loading");
    await enterKey(h, typed);
    await screen.findByText("Loading recipients…");
    await waitFor(() => expect(h.people).toHaveBeenCalled());
    await h.release({ people: [], hasMore: false });
    await h.user.keyboard(" ");
    expect(h.chip(typed)).toHaveAttribute("aria-busy", "true");
    h.setLibrary([jitterHere]);
    await waitFor(() => expect(h.input()).toHaveValue("@Jitter "));
    expect(h.chip(typed)).toBeNull();
    expect(h.recipients()).toHaveLength(1);
    h.submit();
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      /Bring Jitter into/,
    );
    expect(h.messages.send).not.toHaveBeenCalled();
  },
);

it("settles a pending mention into the owner's agent from another community that is archived here, as Tab would", async () => {
  const rocket = { pubkey: "e".repeat(64), name: "Rocket" };
  const archives = { status: "ready" as const, archived: [rocket.pubkey] };
  const h = mountDirectoryMention({
    agents: elsewhereAgent(rocket),
    channel: { channelType: "stream" },
    session: {
      archives: {
        snapshot: () => archives,
        subscribe: () => () => {},
        state: (key: string) =>
          key === rocket.pubkey ? "archived" : "not-archived",
        ensure: async () => {},
      },
    },
  });
  // Archived here, the agent does not keep its own row from being offered.
  h.setLibrary([rocket]);
  // A member's name still unknown keeps the chooser from deciding Space.
  h.setProfiles(new Map([[first.pubkey, { name: "Other Member" }]]));
  await h.user.type(h.input(), "@rocket");
  await screen.findByRole("option", { name: /Rocket/ });
  await h.user.keyboard(" ");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [], hasMore: false });
  await waitFor(() => expect(h.input()).toHaveValue("@Rocket "));
  expect(h.chip("rocket")).toBeNull();
  expect(h.recipients()).toHaveLength(1);
  h.submit();
  expect(await screen.findByRole("dialog")).toHaveTextContent(
    /Bring Rocket into/,
  );
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("extends a pending chip over the typed words that complete the one longer directory name continuing it", async () => {
  const h = mountDirectoryMention();
  await h.holdMira();
  await h.user.keyboard("Example hi");
  expect(h.input()).toHaveValue("@mira Example hi");
  // The resolver reads the page at once; the chooser unmounted with the chip.
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [mira], hasMore: false });
  await waitFor(() => expect(h.input()).toHaveValue("@Mira Example hi"));
  expect(h.chip("mira")).toBeNull();
  expect(h.chip("mira Example")).toBeNull();
  expect(h.recipients()).toHaveLength(1);
  // The extended chip's `@` opened no query.
  expect(screen.queryByRole("listbox")).toBeNull();
  // Outside the channel and not switched on: sent as a reference.
  expect(outsideNotice()).toHaveTextContent(
    "Mira Example isn't in this channel and won't be notified.",
  );
  h.submit();
  await act(async () => {});
  expect(h.messages.send).toHaveBeenCalledOnce();
  expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
    "channel",
    "@Mira Example hi",
    [],
  ]);
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([mira.pubkey]);
});

it("keeps the separator typed after the words a pending chip extends over, so later text does not join the name", async () => {
  // The page lands while the draft ends at `Example `: the remainder that
  // spells the name is `Example`, not `Example ` (`normalizeName` trims, so
  // both spell it), and the Space stays outside the chip.
  const h = mountDirectoryMention();
  await h.holdMira();
  await h.user.keyboard("Example ");
  expect(h.input()).toHaveValue("@mira Example ");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [mira], hasMore: false });
  await waitFor(() => expect(h.input()).toHaveValue("@Mira Example "));
  expect(h.chip("mira")).toBeNull();
  expect(h.recipients()).toHaveLength(1);
  await h.user.keyboard("hi");
  expect(h.input()).toHaveValue("@Mira Example hi");
  expect(h.recipients()).toHaveLength(1);
  h.submit();
  await act(async () => {});
  expect(h.messages.send).toHaveBeenCalledOnce();
  expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
    "channel",
    "@Mira Example hi",
    [],
  ]);
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([mira.pubkey]);
});

it("keeps Enter from sending while the mention popup is still searching", async () => {
  const h = mountDirectoryMention();
  await h.user.type(h.input(), "Hey @mira");
  await screen.findByText("Searching community…");
  expect(screen.queryByRole("option")).toBeNull();
  await h.user.keyboard("{Enter}");
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue("Hey @mira");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [mira], hasMore: false });
  await screen.findByRole("option", { name: /Mira Example/ });
  await h.user.keyboard("{Enter}");
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue("Hey @Mira Example ");
});

it("extends a chip held on punctuation over the rest of the longer member name it starts", async () => {
  // A member name still loading keeps `Pat O` from selecting, so `'` holds
  // it. The search then finds that member, `Pat O'Brien`; the words typed
  // after the chip start with the `'` that held it and complete that name.
  const h = mountDirectoryMention();
  const pat = { pubkey: second.pubkey, name: "Pat O'Brien" };
  h.setProfiles(new Map([[first.pubkey, { name: "Pat O" }]]));
  await h.user.type(h.input(), "@Pat O");
  await screen.findByText("Searching community…");
  await h.user.keyboard("'");
  expect(h.input()).toHaveValue("@Pat O'");
  expect(h.chip("Pat O")).toHaveAttribute("aria-busy", "true");
  await h.user.keyboard("Brien");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [pat], hasMore: false });
  await waitFor(() => expect(h.input()).toHaveValue("@Pat O'Brien"));
  expect(h.chip("Pat O")).toBeNull();
  expect(h.chip("Pat O'Brien")).toBeNull();
  expect(h.recipients()).toHaveLength(1);
  h.submit();
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(h.messages.send).toHaveBeenCalledOnce();
  expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
    "channel",
    "@Pat O'Brien",
    [pat.pubkey],
  ]);
});

it("resolves a chip held on punctuation to the member's name when only a longer outside name continues it", async () => {
  // As above, but `Pat O'Brien` is outside the channel: an outside name
  // never makes a member's exact name ambiguous, so the chip mentions the
  // member and the rest stays prose.
  const h = mountDirectoryMention();
  const outside = { pubkey: "f".repeat(64), name: "Pat O'Brien" };
  h.setProfiles(new Map([[first.pubkey, { name: "Pat O" }]]));
  await h.user.type(h.input(), "@Pat O");
  await screen.findByText("Searching community…");
  await h.user.keyboard("'s here");
  expect(h.chip("Pat O")).toHaveAttribute("aria-busy", "true");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [outside], hasMore: false });
  await waitFor(() => expect(h.chip("Pat O")).toBeNull());
  expect(h.input()).toHaveValue("@Pat O's here");
  expect(h.recipients()).toHaveLength(1);
  h.submit();
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(h.messages.send).toHaveBeenCalledOnce();
  expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
    "channel",
    "@Pat O's here",
    [first.pubkey],
  ]);
});

it("selects a longer directory name on the Space that completes it when its page arrived before the first Space", async () => {
  // The slow typist: a known longer name declines the first Space outright
  // (`continuedMention`), the query stays open, and the second Space selects.
  const h = mountDirectoryMention();
  await h.user.type(h.input(), "@mira");
  await waitFor(() => expect(h.people).toHaveBeenCalledTimes(1));
  await h.release({ people: [mira], hasMore: false });
  await screen.findByRole("option", { name: /Mira Example/ });
  await h.user.keyboard(" ");
  expect(h.input()).toHaveValue("@mira ");
  expect(h.chip("mira")).toBeNull();
  // The complete page for `mira` already answers every query extending it,
  // so the name shows on each keystroke with no further read.
  await h.user.keyboard("Example hi");
  expect(h.input()).toHaveValue("@Mira Example hi");
  expect(h.recipients()).toHaveLength(1);
  expect(h.people).toHaveBeenCalledOnce();
});

it.each(["'s turn", ", please look"])(
  "tags a member whose full name is typed straight into %j",
  async (rest) => {
    const h = mountDirectoryMention();
    await h.user.type(h.input(), `@Other Member${rest}`);
    expect(h.input()).toHaveValue(`@Other Member${rest}`);
    expect(h.recipients()).toHaveLength(1);
    h.submit();
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      `@Other Member${rest}`,
      [first.pubkey],
      [],
    );
  },
);

it.each([
  ["Pat O", "Pat O'Brien"],
  ["Wes", "Wes’s Honey"],
])(
  "types punctuation after %j into the query while the known %j continues with it",
  async (shorter, longer) => {
    const h = mountDirectoryMention();
    h.setProfiles(
      new Map([
        [first.pubkey, { name: shorter }],
        [second.pubkey, { name: longer }],
      ]),
    );
    await h.user.type(h.input(), `@${shorter}`);
    await screen.findByRole("option", { name: new RegExp(longer) });
    const key = longer.charAt(shorter.length);
    await h.user.keyboard(key);
    expect(h.input()).toHaveValue(`@${shorter}${key}`);
    expect(
      screen.queryByRole("region", { name: "Explicit mentions" }),
    ).toBeNull();
    // The query now continues only the longer name, which the rest selects.
    await h.user.keyboard(`${longer.slice(shorter.length + 1)},`);
    expect(h.input()).toHaveValue(`@${longer},`);
    h.submit();
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      `@${longer},`,
      [second.pubkey],
      [],
    );
  },
);

it.each([
  ["Wes", "Wes Smith"],
  ["Pat O", "Pat O'Brien"],
])(
  "mentions the member %j when the listed outside %j is typed out in full",
  async (member, outside) => {
    // An outside longer name never blocks a member's exact name, so the Space
    // or punctuation inside it selects the member and the rest stays text.
    // Only the list can choose the outside name (README section 5).
    const h = mountDirectoryMention();
    h.setProfiles(
      new Map([
        [first.pubkey, { name: member }],
        [second.pubkey, { name: "Another Member" }],
      ]),
    );
    await h.user.type(h.input(), `@${member}`);
    await waitFor(() => expect(h.people).toHaveBeenCalled());
    await h.release({
      people: [{ pubkey: "f".repeat(64), name: outside }],
      hasMore: false,
    });
    await screen.findByRole("option", { name: new RegExp(outside) });
    await h.user.keyboard(`${outside.slice(member.length)} hi`);
    expect(h.input()).toHaveValue(`@${outside} hi`);
    expect(h.recipients()).toHaveLength(1);
    h.submit();
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      `@${outside} hi`,
      [first.pubkey],
      [],
    );
  },
);

/** A saved Solo chat as the app mounts it: the personal composer's roster
 * over the real chooser. The chat's signed member list has the viewer and
 * `Claude`; the viewer also owns `Claude Code`, which the roster offers from
 * outside the chat. */
function mountSavedSoloMention() {
  const viewer = "e".repeat(64);
  const claude = { pubkey: first.pubkey, name: "Claude" };
  const code = { pubkey: second.pubkey, name: "Claude Code" };
  const completions: readonly Contribution<ComposerCompletion>[] = [
    {
      id: "mentions",
      key: "buzz.mentions/mentions",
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
  const h = mount(
    {
      extensions: {
        tools: none,
        inline: none,
        completions: {
          snapshot: () => completions,
          subscribe: () => () => {},
        },
      },
      soloConversation: true,
      ownSoloConversation: true,
      requireMention: true,
    },
    undefined,
    viewer,
  );
  const saved = {
    id: "channel",
    channelType: "solo" as const,
    members: [viewer, claude.pubkey],
  };
  const list = { status: "ready" as const, channels: [saved] };
  const addAgents = vi.fn(async () => {});
  h.retarget({
    session: {
      ...h.session,
      channels: {
        ...h.session.channels,
        list: () => list,
        ensureList: () => {},
      },
      channelWrites: { refreshMembership: async () => saved, addAgents },
    } as unknown as RelaySession,
  });
  h.setProfiles(
    new Map([
      [viewer, { name: "Viewer" }],
      [claude.pubkey, { name: claude.name, isAgent: true }],
      [code.pubkey, { name: code.name, isAgent: true }],
    ]),
  );
  return {
    ...h,
    claude,
    code,
    addAgents,
    /** The mention chips in the draft, by their text. */
    chips: () =>
      [...h.input().querySelectorAll("[data-source]")].map(
        (chip) => chip.textContent,
      ),
  };
}

it("mentions a saved Solo chat's member when the owner's longer-named agent outside it is typed out in full", async () => {
  const h = mountSavedSoloMention();
  h.setLibrary([h.claude, h.code]);
  await h.user.type(h.input(), "@Claude");
  await screen.findByRole("option", { name: /^Claude Code/ });
  await h.user.keyboard(" Code hi");
  expect(h.input()).toHaveValue("@Claude Code hi");
  expect(h.chips()).toEqual(["@Claude"]);
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
    "channel",
    "@Claude Code hi",
    [h.claude.pubkey],
  ]);
  expect(h.addAgents).not.toHaveBeenCalled();
});

it("resolves a saved Solo chat member's name held while the owner's agents load, beside the longer-named agent outside it", async () => {
  // No agent is listed until the library loads, so Space holds the name. The
  // resolver then applies the same rule over the settled roster.
  const h = mountSavedSoloMention();
  h.setLibrary([], "loading");
  await h.user.type(h.input(), "@Claude");
  await screen.findByText("Loading recipients…");
  await h.user.keyboard(" ");
  expect(h.input()).toHaveValue("@Claude ");
  expect(
    within(h.input()).getByRole("img", { name: "Resolving mention Claude" }),
  ).toHaveAttribute("aria-busy", "true");
  h.setLibrary([h.claude, h.code]);
  await waitFor(() =>
    expect(
      within(h.input()).queryByRole("img", { name: /^Resolving mention / }),
    ).toBeNull(),
  );
  expect(h.chips()).toEqual(["@Claude"]);
  expect(h.input()).toHaveValue("@Claude ");
});

it("still picks the owner's agent outside a saved Solo chat from the list, and sending adds it", async () => {
  const h = mountSavedSoloMention();
  h.setLibrary([h.claude, h.code]);
  await h.user.type(h.input(), "@Claude");
  const outside = await screen.findByRole("option", { name: /^Claude Code/ });
  // Listed as before: the roster's rows carry no "Adds to chat" detail.
  expect(outside).not.toHaveTextContent("Adds to chat");
  await h.user.keyboard("{ArrowDown}{Enter}");
  expect(h.input()).toHaveValue("@Claude Code ");
  expect(h.chips()).toEqual(["@Claude Code"]);
  await h.user.keyboard("hi");
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
    "channel",
    "@Claude Code hi",
    [h.code.pubkey],
  ]);
  expect(h.addAgents).toHaveBeenCalledOnce();
  expect(h.addAgents.mock.calls[0]?.slice(0, 2)).toEqual([
    "channel",
    [h.code.pubkey],
  ]);
});

it("extends a pending chip to the one longer name the typed words complete when several continue it", async () => {
  const h = mountDirectoryMention();
  const examples = { pubkey: "d".repeat(64), name: "Mira Examples" };
  await h.holdMira();
  await h.user.keyboard("Examples hi");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [mira, examples], hasMore: false });
  await waitFor(() => expect(h.input()).toHaveValue("@Mira Examples hi"));
  expect(h.recipients()).toHaveLength(1);
  // Outside the channel and not switched on: sent as a reference.
  expect(outsideNotice()).toHaveTextContent(
    "Mira Examples isn't in this channel and won't be notified.",
  );
  h.submit();
  await act(async () => {});
  expect(h.messages.send).toHaveBeenCalledOnce();
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([examples.pubkey]);
});

it("returns the whole span to prose when the name a chip extended into is itself continued by a name the words do not complete", async () => {
  // `Mira Example Jr` continues `Mira Example` as that continued `mira`: the
  // chip extends once, the second resolution answers `continued` again over
  // the same page, and ` hi` completes nothing, so what was typed comes back.
  const h = mountDirectoryMention();
  const junior = { pubkey: "d".repeat(64), name: "Mira Example Jr" };
  await h.holdMira();
  await h.user.keyboard("Example hi");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [mira, junior], hasMore: false });
  await waitFor(() => expect(h.chip("mira")).toBeNull());
  expect(h.chip("mira Example")).toBeNull();
  expect(h.input()).toHaveValue("@mira Example hi");
  expect(h.input().querySelector("[data-source]")).toBeNull();
  expect(
    screen.queryByRole("region", { name: "Explicit mentions" }),
  ).toBeNull();
  h.submit();
  expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "@mira Example hi",
    [],
    [],
  );
});

it.each([
  { case: "stop mid-name", typed: "Exam", text: "@mira Exam" },
  {
    case: "complete no longer name",
    typed: "Other hi",
    text: "@mira Other hi",
  },
])(
  "returns a pending chip to prose when the words typed after it $case",
  async ({ typed, text }) => {
    const h = mountDirectoryMention();
    await h.holdMira();
    await h.user.keyboard(typed);
    await waitFor(() => expect(h.people).toHaveBeenCalled());
    await h.release({ people: [mira], hasMore: false });
    await waitFor(() => expect(h.chip("mira")).toBeNull());
    expect(h.input()).toHaveValue(text);
    expect(h.input().querySelector("[data-source]")).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Explicit mentions" }),
    ).toBeNull();
  },
);

it("selects a longer directory name on the Space that completes it after its page returned a pending chip to prose mid-word", async () => {
  // The page lands while the longer name is still being typed: the chip
  // returns to text, the chooser reopens over `mira Exam`, and the complete
  // page for `mira` already answers that query, so the name shows at once
  // and the Space after `ple` selects it without another read.
  const h = mountDirectoryMention();
  await h.holdMira();
  await h.user.keyboard("Exam");
  await waitFor(() => expect(h.people).toHaveBeenCalledOnce());
  await h.release({ people: [mira], hasMore: false });
  await waitFor(() => expect(h.input()).toHaveValue("@mira Exam"));
  expect(
    within(h.input()).queryByRole("img", { name: /^Resolving mention / }),
  ).toBeNull();
  await screen.findByRole("option", { name: /Mira Example/ });
  expect(screen.queryByText("Searching community…")).toBeNull();
  await h.user.keyboard("ple ");
  expect(h.input()).toHaveValue("@Mira Example ");
  expect(h.recipients()).toHaveLength(1);
  expect(h.people).toHaveBeenCalledOnce();
  await h.user.keyboard("hi");
  // Outside the channel and not switched on: sent as a reference.
  expect(outsideNotice()).toHaveTextContent(
    "Mira Example isn't in this channel and won't be notified.",
  );
  h.submit();
  await act(async () => {});
  expect(h.messages.send).toHaveBeenCalledOnce();
  expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
    "channel",
    "@Mira Example hi",
    [],
  ]);
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([mira.pubkey]);
});

it("selects a longer directory name on the Space that completes it after its page returned a pending chip to prose before the next word", async () => {
  const h = mountDirectoryMention();
  await h.holdMira();
  await waitFor(() => expect(h.people).toHaveBeenCalledOnce());
  await h.release({ people: [mira], hasMore: false });
  await waitFor(() => expect(h.chip("mira")).toBeNull());
  expect(h.input()).toHaveValue("@mira ");
  // `mira ` is admitted again: the page for `mira` names what continues it.
  await screen.findByRole("option", { name: /Mira Example/ });
  expect(screen.queryByText("Searching community…")).toBeNull();
  await h.user.keyboard("Example ");
  expect(h.input()).toHaveValue("@Mira Example ");
  expect(h.recipients()).toHaveLength(1);
  expect(h.people).toHaveBeenCalledOnce();
});

it("returns a pending chip to prose when the typed words changed under a composition before it could extend", async () => {
  const h = mountDirectoryMention();
  await h.holdMira();
  await h.user.keyboard("Example hi");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  act(() => fireEvent.compositionStart(h.input()));
  await h.release({ people: [mira], hasMore: false });
  // The extension is held until the composition ends.
  expect(h.chip("mira")).toHaveAttribute("aria-busy", "true");
  const after = h.input().querySelector("[data-source]")?.nextSibling;
  if (!(after instanceof Text)) throw new Error("No text after the chip");
  await act(async () => {
    // The IME commits a different word and ends the composition in one task.
    after.nodeValue = " Exemplar hi";
    fireEvent.compositionEnd(h.input());
  });
  await waitFor(() => expect(h.chip("mira")).toBeNull());
  expect(h.input()).toHaveValue("@mira Exemplar hi");
  expect(h.input().querySelector("[data-source]")).toBeNull();
  expect(
    screen.queryByRole("region", { name: "Explicit mentions" }),
  ).toBeNull();
});

it("a send while a chip is pending waits through its extension, then sends the outside recipient as a reference", async () => {
  const h = mountDirectoryMention();
  await h.holdMira();
  await h.user.keyboard("Example hi");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  h.submit();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled(),
  );
  expect(h.messages.send).not.toHaveBeenCalled();
  await h.release({ people: [mira], hasMore: false });
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
    "channel",
    "@Mira Example hi",
    [],
  ]);
  expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([mira.pubkey]);
});

it("a send while a chip is pending says its name could not be confirmed when the search finds namesakes", async () => {
  const h = mountDirectoryMention();
  await h.holdMira();
  await h.user.keyboard("hi");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  h.submit();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled(),
  );
  await h.release({
    people: [
      { pubkey: "c".repeat(64), name: "Mira" },
      { pubkey: "d".repeat(64), name: "Mira" },
    ],
    hasMore: false,
  });
  // Two people answer to the name, so neither is tagged, and the notice does
  // not claim the name matched no one.
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent(
      "@mira could not be confirmed as one person or agent. Send again to send it as text.",
    ),
  );
  expect(h.chip("mira")).toBeNull();
  expect(h.input()).toHaveValue("@mira hi");
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("returns a chip to prose at the resolver's bound when the longer name it extended into never settles, and keeps the draft for a second send", async () => {
  // A scripted provider whose chained resolve does I/O that never answers:
  // the host holds it to the bound the first resolution gets.
  const h = mountPendingMention();
  const outcome = deferred<CompletionResolution>();
  const chained = vi.fn<CompletionPending["resolve"]>(
    () => new Promise<never>(() => {}),
  );
  expect(h.hold("mira", outcome.promise)).toBe(false);
  await h.user.keyboard("Example hi");
  expect(h.input()).toHaveValue("@mira Example hi");
  h.submit();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled(),
  );
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () =>
      outcome.resolve({
        continued: [{ name: "Mira Example", resolve: chained }],
      }),
    );
    expect(h.chip("mira Example")).toHaveAttribute("aria-busy", "true");
    expect(chained).toHaveBeenCalledOnce();
    expect(h.messages.send).not.toHaveBeenCalled();
    await act(async () =>
      vi.advanceTimersByTime(MENTION_RESOLVE_TIMEOUT_MS - 1),
    );
    expect(h.chip("mira Example")).toHaveAttribute("aria-busy", "true");
    expect(h.messages.send).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1));
    // The chip returned to prose; the waiting send keeps the draft and says
    // which name it is, under the name the chip had when it settled.
    expect(h.chip("mira Example")).toBeNull();
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "@mira Example could not be confirmed as one person or agent. Send again to send it as text.",
    );
    expect(h.input()).toHaveValue("@mira Example hi");
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  } finally {
    vi.useRealTimers();
  }
  h.submit();
  await waitFor(() =>
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      "@mira Example hi",
      [],
      [],
    ),
  );
  expect(h.input()).toHaveValue("");
});

it("returns a chip to prose at the bound when a provider's first resolution never settles, and keeps the draft for a second send", async () => {
  // The contract does not ask a provider to time its resolution; the host
  // holds the first link to the same bound as each longer name.
  const h = mountPendingMention();
  // The bound starts with the resolution, so the clock is faked before Space.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    expect(h.hold("mira", new Promise<never>(() => {}))).toBe(false);
    expect(h.resolve).toHaveBeenCalledOnce();
    const signal = h.resolve.mock.calls[0]?.[0];
    // Whether the chip was still pending when the provider was told to stop:
    // the bound aborts it, not the chip leaving the draft afterwards.
    let pendingAtAbort: boolean | undefined;
    signal?.addEventListener("abort", () => {
      pendingAtAbort = h.chip("mira") !== null;
    });
    expect(h.chip("mira")).toHaveAttribute("aria-busy", "true");
    await act(async () => h.submit());
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    await act(async () =>
      vi.advanceTimersByTime(MENTION_RESOLVE_TIMEOUT_MS - 1),
    );
    expect(h.chip("mira")).toHaveAttribute("aria-busy", "true");
    expect(signal?.aborted).toBe(false);
    expect(h.messages.send).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1));
    // The bound told the provider's in-flight work to stop, the chip returned
    // to prose, and the waiting send kept the draft with a notice.
    expect(pendingAtAbort).toBe(true);
    expect(h.chip("mira")).toBeNull();
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "@mira could not be confirmed as one person or agent. Send again to send it as text.",
    );
    expect(h.input()).toHaveValue("@mira ");
  } finally {
    vi.useRealTimers();
  }
  h.submit();
  await waitFor(() =>
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      "@mira ",
      [],
      [],
    ),
  );
  expect(h.input()).toHaveValue("");
});

it("removing a pending chip before the bound aborts the provider's signal and leaves no bound timer behind", async () => {
  // A provider that ignores abort must not keep the host's 8 s timer alive
  // after the chip left: the bound is cleared with the chip's signal.
  const h = mountPendingMention();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const timers = vi.getTimerCount();
    expect(h.hold("honey", new Promise<never>(() => {}))).toBe(false);
    const signal = h.resolve.mock.calls[0]?.[0];
    expect(signal?.aborted).toBe(false);
    // Let the 300 ms draft save finish. Only the mention bound remains.
    act(() => vi.advanceTimersByTime(300));
    expect(vi.getTimerCount()).toBe(timers + 1);
    act(() => h.input().undo(false));
    expect(h.input()).toHaveValue("@honey");
    expect(h.chip("honey")).toBeNull();
    expect(signal?.aborted).toBe(true);
    // Undo starts another draft save. The mention bound is already gone.
    act(() => vi.advanceTimersByTime(300));
    expect(vi.getTimerCount()).toBe(timers);
  } finally {
    vi.useRealTimers();
  }
});

it("undo after an extended chip settled first removes the words typed after it, then leaves the typed `@mira`", async () => {
  const h = mountDirectoryMention();
  await h.holdMira();
  await h.user.keyboard("Example hi");
  await waitFor(() => expect(h.people).toHaveBeenCalled());
  await h.release({ people: [mira], hasMore: false });
  await waitFor(() => expect(h.input()).toHaveValue("@Mira Example hi"));
  act(() => h.input().undo(false));
  expect(h.input()).toHaveValue("@Mira Example");
  expect(h.recipients()).toHaveLength(1);
  act(() => h.input().undo(false));
  expect(h.input()).toHaveValue("@mira");
  expect(h.chip("mira")).toBeNull();
  expect(
    screen.queryByRole("region", { name: "Explicit mentions" }),
  ).toBeNull();
});

it("returns a pending mention to prose when its resolution is not a well-formed recipient", async () => {
  // The resolution is a provider's answer: the same shape check a picked
  // mention gets, so a name-less object never becomes an `@undefined` chip.
  const h = mountPendingMention();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  const outcome = deferred<MentionRecipient | null>();
  try {
    h.hold("honey", outcome.promise);
    await act(async () =>
      outcome.resolve({
        pubkey: first.pubkey,
        name: undefined,
      } as unknown as MentionRecipient),
    );
    expect(h.input()).toHaveValue("@honey ");
    expect(h.chip("honey")).toBeNull();
    expect(h.input().querySelector("[data-source]")).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Explicit mentions" }),
    ).toBeNull();
  } finally {
    outcome.resolve(null);
  }
});

/** `@honey ` held, Send pressed while it is pending. */
async function sendWhilePending(
  options: Partial<MessageComposerProps> = {},
  prepare?: (h: ReturnType<typeof mountPendingMention>) => void,
) {
  const h = mountPendingMention(options);
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  const outcome = deferred<MentionRecipient | null>();
  h.hold("honey", outcome.promise);
  prepare?.(h);
  h.submit();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled(),
  );
  expect(h.messages.send).not.toHaveBeenCalled();
  return { ...h, outcome };
}

it.each([
  { recipient: first, waitsForChoices: false, label: "the same recipient" },
  { recipient: second, waitsForChoices: true, label: "a different recipient" },
])(
  "captures coherent Solo choices after a pending mention resolves to $label across a storage update",
  async ({ recipient, waitsForChoices }) => {
    const key = "solo:model-picks:solo:new-draft";
    const initial = {
      [recipient.pubkey]: { model: "deep", type: "test/agent" },
    };
    const newer = { [recipient.pubkey]: { model: "fast", type: "test/agent" } };
    writeView("scope", key, initial);
    const submit = vi.fn();
    const h = mountPendingMention(
      {
        ownSoloConversation: true,
        defaultMention: first,
        requireMention: true,
        submission: {
          draftKey: "solo:new-draft",
          modelPicksKey: key,
          locked: false,
          disabled: false,
          submit,
        },
      },
      sessionAgents(
        "channel",
        [
          { id: "fast", label: "Fast", efforts: [] },
          { id: "deep", label: "Deep", efforts: [] },
        ],
        [first.pubkey, second.pubkey],
      ),
    );
    h.setLibrary([first, second]);
    h.setProfiles(
      new Map(
        [first, second].map(({ pubkey }) => [
          pubkey,
          { name: "Honey", isAgent: true },
        ]),
      ),
    );
    await choicesLoaded();
    const outcome = deferred<MentionRecipient | null>();
    try {
      h.hold("honey", outcome.promise);
      h.submit();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Send message" }),
        ).toBeDisabled(),
      );
      expect(submit).not.toHaveBeenCalled();
      act(() => writeView("scope", key, newer));
      await choicesLoaded();
    } finally {
      await act(async () => outcome.resolve(recipient));
    }
    if (waitsForChoices) {
      expect(submit).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Saved model and effort choices are still loading. Try sending again shortly.",
      );
      expect(h.input()).toHaveValue("@Honey ");
      expect(readView("scope", key, null)).toEqual(newer);
      h.submit();
    }
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(submit.mock.calls[0]?.slice(3)).toEqual([
      { [recipient.pubkey]: { model: "fast" } },
      newer,
      await modelStorage.transactModelPicks("scope", [key], (tx) =>
        tx.version(key),
      ),
    ]);
  },
);

it.each([
  { sticky: true, label: "saved choices in a shared Solo chat" },
  { sticky: false, label: "consumed next-run choices in a channel" },
])("invalidates unmounted picker state for $label", async ({ sticky }) => {
  setRememberAgentsPreference(false);
  const h = mountPendingMention(
    sticky
      ? {
          ownSoloConversation: true,
          soloConversation: true,
          requireMention: true,
        }
      : {},
    sessionAgents("channel", [
      { id: "fast", label: "Fast", efforts: [] },
      {
        id: "deep",
        label: "Deep",
        efforts: [
          { id: "low", label: "Low" },
          { id: "high", label: "High" },
        ],
      },
    ]),
  );
  if (sticky)
    Object.assign(h.session, {
      channels: { ...h.session.channels, list: () => soloList },
      channelWrites: {
        refreshMembership: vi.fn(async () => soloList.channels[0]),
        addAgents: vi.fn(async () => {}),
      },
    });
  h.setLibrary([first]);
  h.setProfiles(
    new Map([
      [first.pubkey, { name: "Honey", isAgent: true }],
      [second.pubkey, { name: "Sam" }],
    ]),
  );
  h.fill("question");
  act(() => h.input().replaceRecipients([first]));
  await h.user.click(
    await screen.findByRole("button", { name: /Model.*effort/ }),
  );
  const context = sticky ? "Honey in this chat" : "Honey's next run";
  await h.user.click(
    screen.getByRole("button", {
      name: `Model for ${context}`,
    }),
  );
  await h.user.click(
    await screen.findByRole("menuitemradio", { name: "Deep" }),
  );
  const effort = await screen.findByLabelText(`Effort for ${context}`);
  effort.focus();
  await h.user.keyboard("{End}{Escape}");
  await choicesLoaded();
  if (sticky) {
    act(() => h.input().removeRecipient(first.pubkey));
    expect(h.input()).toHaveValue("question");
  } else {
    h.submit();
    await waitFor(() => expect(h.input()).toHaveValue(""));
    expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
      [first.pubkey]: { model: "deep", effort: "high" },
    });
  }
  expect(screen.queryByRole("button", { name: /Model.*effort/ })).toBeNull();
  const outcome = deferred<MentionRecipient | null>();
  try {
    h.hold("honey", outcome.promise);
    h.submit();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeDisabled(),
    );
  } finally {
    await act(async () => outcome.resolve(first));
  }
  if (sticky) {
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Saved model and effort choices are still loading. Try sending again shortly.",
    );
    expect(readView("scope", "solo:model-picks:channel", null)).toEqual({
      [first.pubkey]: { model: "deep", effort: "high", type: "test/agent" },
    });
    h.submit();
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
    expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual({
      [first.pubkey]: { model: "deep", effort: "high" },
    });
  } else {
    await waitFor(() => expect(h.messages.send).toHaveBeenCalledTimes(2));
    expect(h.messages.send).toHaveBeenLastCalledWith(
      "channel",
      "@Honey ",
      [first.pubkey],
      [],
    );
  }
});

it("sending while a mention is pending waits for it, then sends the recipient", async () => {
  const h = await sendWhilePending();
  await act(async () => h.outcome.resolve(first));
  await waitFor(() =>
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      "@Honey ",
      [first.pubkey],
      [],
    ),
  );
});

it("sending while a mention is pending keeps the draft when it returns to prose, and the next send sends the text", async () => {
  const h = await sendWhilePending();
  await act(async () => h.outcome.resolve(null));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "@honey could not be confirmed as one person or agent. Send again to send it as text.",
  );
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue("@honey ");
  expect(h.chip("honey")).toBeNull();
  expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  h.submit();
  await waitFor(() =>
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      "@honey ",
      [],
      [],
    ),
  );
  expect(h.input()).toHaveValue("");
  expect(screen.queryByRole("alert")).toBeNull();
});

// The resolver found a recipient, but the host would not tag it: the alert
// says why, not that the name matched no one.
it.each([
  {
    refusal: "32 recipients are already tagged",
    resolution: first,
    prepare: (h: ReturnType<typeof mountPendingMention>) =>
      act(() => {
        h.input().insertText(
          "",
          Array.from({ length: 32 }, () => second),
        );
      }),
    alert:
      "@honey could not be tagged: a message can tag at most 32 recipients. Send again to send it as text.",
  },
  {
    refusal: "the recipient is not admitted here",
    resolution: { pubkey: "e".repeat(64), name: "Eve" },
    // The destination became a Solo chat meanwhile: outsiders are not admitted.
    prepare: (h: ReturnType<typeof mountPendingMention>) =>
      Object.assign(h.session, {
        channels: { list: () => soloList, subscribeList: () => () => {} },
      }),
    alert: "@honey could not be tagged here. Send again to send it as text.",
  },
  {
    refusal: "its current name would overrun the length limit",
    resolution: { pubkey: first.pubkey, name: "H".repeat(16000) },
    prepare: undefined,
    alert:
      "@honey could not be tagged: the message would be too long. Send again to send it as text.",
  },
])(
  "sending while a mention is pending says why when it resolves but $refusal",
  async ({ resolution, prepare, alert }) => {
    const h = await sendWhilePending({}, prepare);
    await act(async () => h.outcome.resolve(resolution));
    expect(screen.getByRole("alert")).toHaveTextContent(alert);
    expect(h.messages.send).not.toHaveBeenCalled();
    expect(h.input().value).toMatch(/^@honey /);
    expect(h.chip("honey")).toBeNull();
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  },
);

it("sending while two mentions are pending says why each was not tagged", async () => {
  const h = mountPendingMention();
  const unmatched = deferred<MentionRecipient | null>();
  const long = deferred<MentionRecipient | null>();
  h.hold("honey", unmatched.promise);
  act(() => {
    h.input().insertText("@eve");
  });
  h.resolve.mockImplementation(() => long.promise);
  act(() => {
    h.publish()({
      items: [],
      spacePending: { name: "eve", resolve: h.resolve },
    });
  });
  fireEvent.keyDown(h.input(), { key: " " });
  expect(h.chip("eve")).not.toBeNull();
  h.submit();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled(),
  );
  await act(async () => {
    unmatched.resolve(null);
    long.resolve({ pubkey: first.pubkey, name: "H".repeat(16000) });
  });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "@honey could not be confirmed as one person or agent. @eve could not be tagged: the message would be too long. Send again to send them as text.",
  );
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue("@honey @eve ");
});

it("sending while a mention is pending asks for a recipient when it returns to prose and one is required", async () => {
  const h = await sendWhilePending({ requireMention: true });
  await act(async () => h.outcome.resolve(null));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "@honey could not be confirmed as one person or agent. Tag a person or agent to send.",
  );
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(h.input()).toHaveValue("@honey ");
  // Untagged: Send stays focusable so its tooltip can say why.
  expect(screen.getByRole("button", { name: "Send message" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

it("decides a settled outside agent like a chosen one", async () => {
  const h = mountPendingMention();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey", isAgent: true }]]));
  const list = {
    status: "ready",
    channels: [
      { id: "channel", channelType: "stream", members: ["d".repeat(64)] },
    ],
  };
  Object.assign(h.session, {
    viewer: "d".repeat(64),
    channels: { list: () => list, subscribeList: () => () => {} },
    memberAdditions: { add: vi.fn() },
  });
  const outcome = deferred<MentionRecipient | null>();
  try {
    h.hold("honey", outcome.promise);
    await act(async () => outcome.resolve(first));
    expect(h.input()).toHaveValue("@Honey ");
    // A profile's own agent flag is not the viewer's agent: it is decided
    // like a person, and stays a reference unless switched on.
    expect(addSwitch("Honey")).not.toBeChecked();
    h.submit();
    await act(async () => {});
    expect(h.messages.send).toHaveBeenCalledOnce();
    expect(h.messages.send.mock.calls[0]?.slice(0, 3)).toEqual([
      "channel",
      "@Honey ",
      [],
    ]);
    expect(h.messages.send.mock.calls[0]?.at(-1)).toEqual([first.pubkey]);
  } finally {
    outcome.resolve(null);
  }
});

it("keeps the resolver of a chip removed as its resolution landed, so redo settles it", async () => {
  const h = mountPendingMention();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  const landed = deferred<MentionRecipient | null>();
  const restarted = deferred<MentionRecipient | null>();
  try {
    h.hold("honey", landed.promise);
    // The resolution lands in the same tick as the undo removing its chip,
    // before the commit whose effect would have aborted it: nothing to settle.
    await act(async () => {
      landed.resolve(first);
      h.input().undo(false);
    });
    expect(h.input()).toHaveValue("@honey");
    expect(h.resolve).toHaveBeenCalledOnce();
    h.resolve.mockImplementation(() => restarted.promise);
    act(() => h.input().undo(true));
    expect(h.input()).toHaveValue("@honey ");
    expect(h.chip("honey")).toBeInTheDocument();
    expect(h.resolve).toHaveBeenCalledTimes(2);
    await act(async () => restarted.resolve(first));
    expect(h.input()).toHaveValue("@Honey ");
    expect(h.chip("honey")).toBeNull();
  } finally {
    landed.resolve(null);
    restarted.resolve(null);
  }
});

it("holds Space as pending when the publication withdrew the displayed exact match as undecided", async () => {
  const h = mountPendingMention();
  const outcome = deferred<MentionRecipient | null>();
  h.resolve.mockImplementation(() => outcome.promise);
  try {
    h.fill("@honey");
    const publish = h.publish();
    act(() => {
      publish({
        items: [{ id: first.pubkey, label: "Honey", edit: { mention: first } }],
        spaceId: first.pubkey,
      });
    });
    expect(screen.getByRole("option", { name: "Honey" })).toBeVisible();
    act(() => {
      // The display is not overruled by another recipient; the decision is
      // deferred to the resolver under the full rule.
      publish({
        items: [],
        spacePending: { name: "honey", resolve: h.resolve },
      });
      expect(fireEvent.keyDown(h.input(), { key: " " })).toBe(false);
    });
    expect(h.input()).toHaveValue("@honey ");
    expect(h.chip("honey")).toHaveAttribute("aria-busy", "true");
    expect(h.resolve).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("region", { name: "Explicit mentions" }),
    ).toBeNull();
    await act(async () => outcome.resolve(first));
    expect(h.input()).toHaveValue("@Honey ");
  } finally {
    outcome.resolve(null);
  }
});

it("waits for a settle held through a composition before sending, then sends and remembers the recipient", async () => {
  const h = mountPendingMention();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  const outcome = deferred<MentionRecipient | null>();
  try {
    h.hold("honey", outcome.promise);
    act(() => fireEvent.compositionStart(h.input()));
    await act(async () => outcome.resolve(first));
    expect(h.chip("honey")).toHaveAttribute("aria-busy", "true");
    // Send clicked under the composition: Mac WebKit leaves focus in the
    // editor, so the IME has not committed and the chip is still pending.
    h.submit();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeDisabled(),
    );
    expect(h.messages.send).not.toHaveBeenCalled();
    await act(async () => fireEvent.compositionEnd(h.input()));
    await waitFor(() =>
      expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
        "channel",
        "@Honey ",
        [first.pubkey],
        [],
      ),
    );
    expect([...(mentionHistory(h.session, "channel")?.keys() ?? [])]).toContain(
      first.pubkey,
    );
  } finally {
    outcome.resolve(null);
  }
});

it("settles a resolution landing after the composition ended under a send, and sends the recipient", async () => {
  const h = mountPendingMention();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  const outcome = deferred<MentionRecipient | null>();
  try {
    h.hold("honey", outcome.promise);
    act(() => fireEvent.compositionStart(h.input()));
    h.submit();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeDisabled(),
    );
    // The IME commits while the send has the editor read-only: ProseMirror
    // skips its own compositionend there and keeps its `composing` flag, so
    // only the React flag says the composition is over. The resolution lands
    // after that, and nothing else will come to replay a held settle.
    await act(async () => fireEvent.compositionEnd(h.input()));
    expect(h.chip("honey")).toHaveAttribute("aria-busy", "true");
    expect(h.messages.send).not.toHaveBeenCalled();
    await act(async () => outcome.resolve(first));
    await waitFor(() =>
      expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
        "channel",
        "@Honey ",
        [first.pubkey],
        [],
      ),
    );
    expect(h.chip("honey")).toBeNull();
  } finally {
    outcome.resolve(null);
  }
});

it("keeps the resolver of a chip gone when its held settle replays, and settles nothing", async () => {
  const h = mountPendingMention();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  const held = deferred<MentionRecipient | null>();
  const restarted = deferred<MentionRecipient | null>();
  try {
    h.hold("honey", held.promise);
    act(() => fireEvent.compositionStart(h.input()));
    await act(async () => held.resolve(first));
    expect(h.chip("honey")).toHaveAttribute("aria-busy", "true");
    await act(async () => {
      h.input().querySelector("[data-source]")?.remove();
    });
    expect(h.chip("honey")).toBeNull();
    h.resolve.mockImplementation(() => restarted.promise);
    await act(async () => fireEvent.compositionEnd(h.input()));
    expect(h.input().querySelector("[data-source]")).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Explicit mentions" }),
    ).toBeNull();
    expect(h.resolve).toHaveBeenCalledOnce();
    // Undo restores the chip under the same id, and its kept resolver starts again.
    act(() => h.input().undo(false));
    expect(h.chip("honey")).toBeInTheDocument();
    expect(h.resolve).toHaveBeenCalledTimes(2);
    await act(async () => restarted.resolve(first));
    expect(h.input()).toHaveValue("@Honey ");
    expect(h.chip("honey")).toBeNull();
  } finally {
    held.resolve(null);
    restarted.resolve(null);
  }
});

it("returns a pending chip to its typed query when a name character follows it, so its resolution tags no one", async () => {
  const h = mountPendingMention();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  const outcome = deferred<MentionRecipient | null>();
  try {
    h.hold("honey", outcome.promise);
    const signal = h.resolve.mock.calls[0]?.[0];
    const queries = h.queries();
    await h.user.keyboard("{Backspace}suckle");
    expect(h.input()).toHaveValue("@honeysuckle");
    expect(h.chip("honey")).toBeNull();
    expect(h.input().querySelector("[data-source]")).toBeNull();
    expect(signal?.aborted).toBe(true);
    // The chooser reopens over the whole word.
    expect(h.queries()).toBeGreaterThan(queries);
    await act(async () => outcome.resolve(first));
    expect(h.input()).toHaveValue("@honeysuckle");
    expect(
      screen.queryByRole("region", { name: "Explicit mentions" }),
    ).toBeNull();
    h.submit();
    expect(h.messages.send).toHaveBeenCalledExactlyOnceWith(
      "channel",
      "@honeysuckle",
      [],
      [],
    );
  } finally {
    outcome.resolve(null);
  }
});
it("removing a pending chip abandons its resolution, and redo starts it again", async () => {
  const h = mountPendingMention();
  h.setProfiles(new Map([[first.pubkey, { name: "Honey" }]]));
  const abandoned = deferred<MentionRecipient | null>();
  const restarted = deferred<MentionRecipient | null>();
  try {
    h.hold("honey", abandoned.promise);
    const signal = h.resolve.mock.calls[0]?.[0];
    act(() => h.input().undo(false));
    expect(h.input()).toHaveValue("@honey");
    expect(signal?.aborted).toBe(true);
    h.resolve.mockImplementation(() => restarted.promise);
    act(() => h.input().undo(true));
    expect(h.input()).toHaveValue("@honey ");
    expect(h.chip("honey")).toBeInTheDocument();
    expect(h.resolve).toHaveBeenCalledTimes(2);
    expect(h.resolve.mock.calls[1]?.[0]?.aborted).toBe(false);
    // The abandoned resolution settling late changes nothing.
    await act(async () => abandoned.resolve(second));
    expect(h.input()).toHaveValue("@honey ");
    expect(h.chip("honey")).toBeInTheDocument();
    await act(async () => restarted.resolve(first));
    expect(h.input()).toHaveValue("@Honey ");
    expect(h.chip("honey")).toBeNull();
  } finally {
    abandoned.resolve(null);
    restarted.resolve(null);
  }
});

describe("oversized paste feedback", () => {
  const pasteText = (input: ComposerInputElement, text: string) => {
    act(() => {
      input.focus();
      fireEvent.paste(input, {
        clipboardData: {
          items: [],
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
    });
  };

  it("announces rejection, keeps the saved draft and clears feedback on recovery", () => {
    const h = mount();
    h.fill("Keep this draft.");
    act(() => h.input().blur());
    pasteText(h.input(), "x".repeat(16001));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This paste would make your message too long. Shorten the text and try again.",
    );
    expect(h.input()).toHaveAccessibleDescription(
      /This paste would make your message too long/,
    );
    expect(h.input()).toHaveValue("Keep this draft.");
    expect(readView("scope", "draft:channel", null)).toMatchObject({
      text: "Keep this draft.",
    });
    expect(h.messages.send).not.toHaveBeenCalled();
    pasteText(h.input(), " OK");
    expect(h.input()).toHaveValue("Keep this draft. OK");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(h.input()).not.toHaveAttribute("aria-describedby");
    pasteText(h.input(), "x".repeat(16001));
    h.retarget({ channelId: "other-channel" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retires feedback when an edit replaces the draft", () => {
    const h = mount({}, undefined, first.pubkey);
    h.setRows([editableMessage()]);
    pasteText(h.input(), "x".repeat(16001));
    expect(screen.getByRole("alert")).toHaveTextContent(
      /This paste would make your message too long/,
    );
    fireEvent.keyDown(h.input(), { key: "ArrowUp" });
    expect(h.input()).toHaveValue("Original message");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers a file only when the composer supports attachments", () => {
    const h = mount();
    h.retarget({ session: { ...h.session, attachments: { upload: vi.fn() } } });
    pasteText(h.input(), "x".repeat(16001));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Shorten it or attach the text as a file.",
    );
  });

  it("counts restored chat links against the ordinary editor paste budget", () => {
    const link = "[Session: PR 45 fixes](buzz://channel/session-id)";
    writeView("scope", "draft:channel", {
      text: "",
      recipients: [],
      chatCards: [link],
    });
    const h = mount();
    const initial = h.input().value;
    act(() => {
      h.input().focus();
      h.input().setSelectionRange(initial.length, initial.length);
    });
    const available = 16000 - initial.length;
    pasteText(h.input(), "x".repeat(available + 1));
    expect(h.input()).toHaveValue(initial);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This paste would make your message too long.",
    );
    pasteText(h.input(), "x".repeat(available));
    expect(h.input()).toHaveValue(initial + "x".repeat(available));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Chat attachments" }),
    ).toBeNull();
  });
});

it("shows an annotator's marks in the composer and retires them with the destination", async () => {
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  // A headless annotator that marks "teh" in channel drafts; in a thread it
  // publishes nothing, so marks there could only be left over.
  function Fixture({
    observation,
    publish,
    threadRootId,
  }: ComposerAnnotatorProps) {
    useEffect(() => {
      if (threadRootId) return;
      const start = observation.text.indexOf("teh");
      publish(
        start < 0
          ? []
          : [
              {
                start,
                end: start + 3,
                text: "teh",
                label: "Possible misspelling",
                kind: "spelling",
                replacements: [{ text: "the" }],
              },
            ],
      );
    }, [observation, publish, threadRootId]);
    return null;
  }
  const annotators: readonly Contribution<ComposerAnnotator>[] = [
    {
      id: "fixture",
      key: "example.annotator/fixture",
      pluginId: "example.annotator",
      revision: "1",
      title: "Fixture annotator",
      component: Fixture,
    },
  ];
  const h = mount({
    extensions: {
      tools: none,
      inline: none,
      completions: none,
      annotators: { snapshot: () => annotators, subscribe: () => () => {} },
    },
  });
  h.fill("teh cat");
  await waitFor(() =>
    expect(
      h.input().querySelector('[aria-invalid="spelling"]'),
    ).toHaveTextContent("teh"),
  );
  act(() => h.input().setSelectionRange(1, 1));
  fireEvent.keyDown(h.input(), { key: ".", ctrlKey: true });
  fireEvent.click(await screen.findByRole("menuitem", { name: "the" }));
  expect(h.input()).toHaveValue("the cat");
  h.fill("teh dog");
  await waitFor(() =>
    expect(h.input().querySelector('[aria-invalid="spelling"]')).not.toBeNull(),
  );
  h.retarget({ threadRootId: "root" });
  await waitFor(() =>
    expect(h.input().querySelector('[aria-invalid="spelling"]')).toBeNull(),
  );
});

it.each(["channel", "thread", "task"])(
  "pastes a source locator, preserves the card while typing, and forwards into a %s, past a send gate",
  async (target) => {
    const root = "b".repeat(64);
    const invocation = "c".repeat(64);
    const empty: [] = [];
    const none = { snapshot: () => empty, subscribe: () => () => {} };
    const gate = { id: "g", key: "t/g", pluginId: "t", revision: "1" };
    const hold = vi.fn(() => true);
    const kept = [{ ...gate, hold }];
    const gates = { ...none, snapshot: () => kept };
    const h = await mountUploadComposer({
      sourceMessages: true,
      ...(target === "thread" ? { threadRootId: root } : {}),
      ...(target === "task"
        ? {
            threadRootId: invocation,
            sourceRootId: root,
            replyParentId: invocation,
          }
        : {}),
      extensions: {
        tools: none,
        inline: none,
        completions: none,
        sendGates: gates,
      },
    });
    const id = h.owner.session.messages.send("channel", "Original **message**");
    await waitFor(() => expect(h.publish).toHaveBeenCalledOnce());
    const { forwardClipboard } = await import("./forward-clipboard");
    const { readForward } = await import("../relay/forwarded-message");
    const payload = forwardClipboard(
      {
        version: 1,
        origin: "https://relay.example.test",
        channelId: "channel",
        id,
      },
      "Untrusted clipboard text",
    );
    const paste = () =>
      fireEvent.paste(h.input(), {
        clipboardData: {
          getData: (type: string) =>
            type === "text/html" ? payload.html : payload.text,
          items: [],
        },
      });
    paste();
    await screen.findByRole("button", { name: "Remove forwarded message" });
    await waitFor(() => expect(h.send()).toBeEnabled());
    expect(
      screen.queryByText("Untrusted clipboard text"),
    ).not.toBeInTheDocument();
    fireEvent.change(h.input(), { target: { value: "My note" } });
    paste();
    expect(
      await screen.findByText(/Only one forwarded message can be attached/),
    ).toBeVisible();
    fireEvent.click(h.send());
    await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(2));
    const event = h.publish.mock.calls[1]?.[0];
    expect(event && readForward(event)?.snapshot.content).toBe(
      "Original **message**",
    );
    expect(event && readForward(event)?.note).toBe("My note");
    if (target === "thread")
      expect(event?.tags).toContainEqual(["e", root, "", "reply"]);
    if (target === "task")
      expect(event?.tags.filter(([name]) => name === "e")).toEqual([
        ["e", root, "", "root"],
        ["e", invocation, "", "reply"],
      ]);
    expect(hold).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Remove forwarded message" }),
      ).not.toBeInTheDocument(),
    );
  },
);
const heldReplies = [
  { name: "checked direct reply", subthread: false, broadcast: true },
  { name: "unchecked direct reply", subthread: false, broadcast: false },
  { name: "task subthread reply", subthread: true, broadcast: false },
];
it.each(heldReplies)("holds $name until release", async (testCase) => {
  const { subthread, broadcast } = testCase;
  const root = "b".repeat(64);
  const invocation = "c".repeat(64);
  const parentId = subthread ? invocation : undefined;
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const held = deferred<{ message: OutgoingMessage; session: RelaySession }>();
  const published = deferred<RelayEvent>();
  const gate = {
    id: "g",
    key: "t/g",
    pluginId: "t",
    revision: "1",
    hold: (message: OutgoingMessage, session: RelaySession) => {
      held.resolve({ message, session });
      return true;
    },
  };
  const h = await mountUploadComposer({
    threadRootId: parentId ?? root,
    ...(parentId ? { sourceRootId: root, replyParentId: parentId } : {}),
    allowChannelBroadcast: !subthread,
    publish: async (event) => published.resolve(event),
    extensions: {
      tools: none,
      inline: none,
      completions: none,
      sendGates: { ...none, snapshot: () => [gate] },
    },
  });
  fireEvent.change(h.input(), { target: { value: "Held reply" } });
  if (broadcast)
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Also send to channel" }),
    );
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.click(h.send());
  const { message, session } = await held.promise;
  expect(message).toMatchObject({
    channelId: "channel",
    threadRootId: root,
    ...(parentId ? { parentId } : {}),
    text: "Held reply",
  });
  await waitFor(() => expect(h.input()).toHaveValue(""));
  expect(h.publish).not.toHaveBeenCalled();
  await publishOutgoing(session, message);
  const event = await published.promise;
  expect(event.tags.filter(([name]) => name === "e")).toEqual([
    ...(subthread ? [["e", root, "", "root"]] : []),
    ["e", parentId ?? root, "", "reply"],
  ]);
  expect(event.tags.filter(([name]) => name === "broadcast")).toEqual(
    broadcast ? [["broadcast", "1"]] : [],
  );
  expect(h.publish).toHaveBeenCalledOnce();
});
it("gives a later send gate the recipients and chips the composer prepared, whatever an earlier gate tried to change", async () => {
  const chips = folderChips();
  const { folder } = chips;
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const held = deferred<{ message: OutgoingMessage; session: RelaySession }>();
  const published = deferred<RelayEvent>();
  const contribution = { pluginId: "t", revision: "1" };
  const gates = [
    {
      ...contribution,
      id: "b",
      key: "t/b",
      hold: (message: OutgoingMessage, session: RelaySession) => {
        held.resolve({ message, session });
        return true;
      },
    },
    {
      ...contribution,
      id: "a",
      key: "t/a",
      hold: (message: OutgoingMessage) => {
        Reflect.set(message.recipients, 1, second.pubkey);
        Reflect.set(message.picks, first.pubkey, { effort: "high" });
        Reflect.set(message.tokens?.[0] as object, "id", "/other");
        return false;
      },
    },
  ];
  const h = await mountUploadComposer({
    members: [first.pubkey, second.pubkey],
    publish: async (event) => published.resolve(event),
    extensions: {
      tools: firstMentionTool,
      inline: none,
      completions: chips.completions,
      sendGates: { ...none, snapshot: () => gates },
    },
  });
  chips.type(h, "Hold @no");
  fireEvent.click(screen.getByRole("button", { name: "First Honey" }));
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.click(h.send());
  const { message, session } = await held.promise;
  expect(message).toMatchObject({
    recipients: [first.pubkey],
    tokens: [folder],
  });
  expect(message.picks).toEqual({});
  await publishOutgoing(session, message);
  const event = await published.promise;
  expect(event.tags.filter(([name]) => name === "p")).toEqual([
    ["p", first.pubkey],
  ]);
  expect(event.tags.filter(([name]) => name === MESSAGE_TOKENS_TAG)).toEqual([
    [MESSAGE_TOKENS_TAG, JSON.stringify([folder])],
  ]);
});
it("keeps the note and disables Send for an inaccessible pasted forward until removed", async () => {
  const h = await mountUploadComposer();
  fireEvent.change(h.input(), { target: { value: "Keep this note" } });
  const { forwardClipboard } = await import("./forward-clipboard");
  const payload = forwardClipboard(
    {
      version: 1,
      origin: "https://another.example",
      channelId: "private",
      id: "c".repeat(64),
    },
    "fake text",
  );
  fireEvent.paste(h.input(), {
    clipboardData: {
      getData: (type: string) =>
        type === "text/html" ? payload.html : payload.text,
      items: [],
    },
  });
  expect(await screen.findByText(/belongs to another community/)).toBeVisible();
  expect(h.send()).toBeDisabled();
  expect(h.input()).toHaveValue("Keep this note");
  const remove = screen.getByRole("button", {
    name: "Remove forwarded message",
  });
  remove.focus();
  await userEvent.setup().keyboard("{Enter}");
  expect(h.input()).toHaveFocus();
  expect(h.send()).toBeEnabled();
  expect(h.input()).toHaveValue("Keep this note");
});

it("preserves the selected video when pasting a timed forward into a two-video thread", async () => {
  const second = `https://relay.example.test/media/${"b".repeat(64)}.mp4`;
  const options = {
    sourceMessages: true,
    threadRootId: "",
    mediaTimeSeconds: 21,
    mediaTargetUrl: second,
  };
  const h = await mountUploadComposer(options);
  const source = h.owner.session.messages.send("channel", "Original message");
  const root = h.owner.session.messages.send(
    "channel",
    "Two videos",
    [],
    [
      {
        ...uploadDescriptor("first.mp4"),
        url: `https://relay.example.test/media/${"a".repeat(64)}.mp4`,
        type: "video/mp4",
      },
      {
        ...uploadDescriptor("second.mp4"),
        url: second,
        sha256: "b".repeat(64),
        type: "video/mp4",
      },
    ],
  );
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(2));
  options.threadRootId = root;
  h.present(true);
  const { forwardClipboard } = await import("./forward-clipboard");
  const { readForward } = await import("../relay/forwarded-message");
  const { foldMessages } = await import("../relay/fold");
  const payload = forwardClipboard(
    {
      version: 1,
      origin: "https://relay.example.test",
      channelId: "channel",
      id: source,
    },
    "fallback",
  );
  fireEvent.paste(h.input(), {
    clipboardData: {
      getData: (type: string) =>
        type === "text/html" ? payload.html : payload.text,
      items: [],
    },
  });
  await waitFor(() => expect(h.send()).toBeEnabled());
  fireEvent.change(h.input(), { target: { value: "Review this cut" } });
  fireEvent.click(h.send());
  await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(3));
  const event = h.publish.mock.calls[2]?.[0];
  expect(event?.tags).toContainEqual(["e", root, "", "reply"]);
  expect(event?.tags).toContainEqual(["buzz:media", second]);
  expect(event && readForward(event)?.note).toBe("⏱ 0:21 — Review this cut");
  const rows = foldMessages(
    "channel",
    h.owner.session.viewer ?? "",
    h.publish.mock.calls.map(([value]) => value),
    { includeReplies: true },
  );
  expect(
    rows
      .find((row) => row.id === root)
      ?.attachments.filter((item) => item.kind === "video"),
  ).toHaveLength(2);
  expect(rows.find((row) => row.id === event?.id)?.mediaTargetUrl).toBe(second);
});

it.each([
  ["private", "other", true],
  ["dm", "other", true],
  ["solo", "other", true],
  ["private", "channel", false],
  ["public", "other", false],
] as const)(
  "discloses pasted %s source in %s only when privacy requires it",
  async (sourcePrivacy, destination, expected) => {
    const h = await mountUploadComposer({
      sourceMessages: true,
      sourcePrivacy,
      destination,
    });
    const id = h.owner.session.messages.send("channel", "Source message");
    await waitFor(() => expect(h.publish).toHaveBeenCalledOnce());
    const { forwardClipboard } = await import("./forward-clipboard");
    const payload = forwardClipboard(
      {
        version: 1,
        origin: "https://relay.example.test",
        channelId: "channel",
        id,
      },
      "Untrusted clipboard text",
    );
    fireEvent.paste(h.input(), {
      clipboardData: {
        getData: (type: string) =>
          type === "text/html" ? payload.html : payload.text,
        items: [],
      },
    });
    await waitFor(() => expect(h.send()).toBeEnabled());
    const composer = within(screen.getByRole("form"));
    const disclosure = composer.queryByText(
      /will be able to read this message, even if they can’t see where it came from/,
    );
    expect(Boolean(disclosure)).toBe(expected);
    if (expected) {
      expect(disclosure).toHaveTextContent("Everyone in #Random");
      expect(
        document.getElementById(`${h.input().id}-forward-announcement`),
      ).toHaveTextContent(/Everyone in #Random will be able to read/);
      expect(
        document.getElementById(`${h.input().id}-forward-announcement`),
      ).toHaveAttribute("aria-live", "polite");
      expect(
        document.getElementById(`${h.input().id}-forward-announcement`),
      ).toHaveAttribute("aria-atomic", "true");
      expect(h.send()).toHaveAccessibleDescription(
        /Everyone in #Random will be able to read/,
      );
      // Reopen the same saved forward in its source conversation: destination is
      // derived from the live composer, not persisted alongside the locator.
      await waitFor(() =>
        expect(readView(h.scope, "draft:other", null)).toHaveProperty(
          "forward",
        ),
      );
      writeView(
        h.scope,
        "draft:channel",
        readView(h.scope, "draft:other", null),
      );
      h.retargetChannel("channel");
      await waitFor(() => expect(h.send()).toBeEnabled());
      expect(
        within(screen.getByRole("form")).queryByText(
          /will be able to read this message/,
        ),
      ).not.toBeInTheDocument();
      h.retargetChannel("other");
      await waitFor(() =>
        expect(h.send()).toHaveAccessibleDescription(
          /Everyone in #Random will be able to read/,
        ),
      );
      const region = document.getElementById(
        `${h.input().id}-forward-announcement`,
      );
      for (const [active, shown] of [
        [false, true],
        [true, false],
      ] as const) {
        h.present(active, shown);
        expect(region).toBeInTheDocument();
        expect(region).toBeEmptyDOMElement();
        h.present(true);
        await waitFor(() =>
          expect(region).toHaveTextContent(
            /Everyone in #Random will be able to read/,
          ),
        );
      }

      fireEvent.click(
        screen.getByRole("button", { name: "Remove forwarded message" }),
      );
      expect(
        within(screen.getByRole("form")).queryByText(
          /will be able to read this message/,
        ),
      ).not.toBeInTheDocument();
      expect(region).toBeInTheDocument();
      expect(region?.parentElement).toBe(document.body);
      expect(region).toBeEmptyDOMElement();
      // The source is warm: repasting must update the existing live region.
      fireEvent.paste(h.input(), {
        clipboardData: {
          getData: (type: string) =>
            type === "text/html" ? payload.html : payload.text,
          items: [],
        },
      });
      await waitFor(() => expect(h.send()).toBeEnabled());
      expect(
        document.getElementById(`${h.input().id}-forward-announcement`),
      ).toBe(region);
      expect(region).toHaveTextContent(
        /Everyone in #Random will be able to read/,
      );
      expect(h.send()).toHaveAccessibleDescription(
        /Everyone in #Random will be able to read/,
      );
    }
  },
);

it("pastes a copied forward literally inside a code block", async () => {
  const h = mount();
  await h.user.type(h.input(), "```");
  expect(h.input().querySelector("pre")).not.toBeNull();
  const { forwardClipboard } = await import("./forward-clipboard");
  const payload = forwardClipboard(
    {
      version: 1,
      origin: "https://relay.example.test",
      channelId: "source",
      id: "ab".repeat(32),
    },
    "Literal copied text",
  );
  fireEvent.paste(h.input(), {
    clipboardData: {
      items: [],
      getData: (type: string) =>
        type === "text/html" ? payload.html : payload.text,
    },
  });
  expect(h.input().querySelector("pre code")).toHaveTextContent(payload.text);
  expect(
    screen.queryByRole("button", { name: "Remove forwarded message" }),
  ).not.toBeInTheDocument();
});

it("lets a send gate keep or refuse a message the composer would publish, and publishes when a gate throws", async () => {
  const kept: OutgoingMessage[] = [];
  let session: RelaySession | undefined;
  let hold: (message: OutgoingMessage) => boolean | { refuse: string } = (
    message,
  ) => {
    kept.push(message);
    return true;
  };
  const gate = {
    id: "gate",
    key: "test/gate",
    pluginId: "test",
    revision: "1",
    hold: (message: OutgoingMessage, from: RelaySession) => {
      session = from;
      return hold(message);
    },
  };
  const later: string[] = [];
  const gates = [
    {
      ...gate,
      id: "later",
      key: "test/later",
      hold: (message: OutgoingMessage) => later.push(message.text) < 0,
    },
    gate,
  ];
  const chips = folderChips();
  const { folder } = chips;
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const h = mount();
  h.retarget({
    extensions: {
      tools: none,
      inline: none,
      completions: chips.completions,
      sendGates: { snapshot: () => gates, subscribe: () => () => {} },
    },
  });
  chips.type(h, "Hold @no");
  h.submit();
  await waitFor(() => expect(h.input()).toHaveValue(""));
  expect(h.messages.send).not.toHaveBeenCalled();
  expect(later).toEqual([]);
  expect(kept).toEqual([
    {
      channelId: "channel",
      text: "Hold /notes ",
      recipients: [],
      references: [],
      attachments: [],
      picks: {},
      tokens: [folder],
    },
  ]);

  hold = () => ({ refuse: "The queue is full." });
  h.fill("Refuse me");
  h.submit();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The queue is full.",
  );
  expect(h.input()).toHaveValue("Refuse me");
  expect(h.messages.send).not.toHaveBeenCalled();

  hold = () => {
    throw new Error("Gate failed");
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h.fill("Send me");
  h.submit();
  await waitFor(() => expect(h.messages.send).toHaveBeenCalledOnce());
  expect(h.messages.send).toHaveBeenCalledWith("channel", "Send me", [], []);
  expect(later).toEqual(["Send me"]);

  let signed: string[][] = [];
  h.messages.send.mockImplementation((_to, content) => {
    signed = signedMessageTokenTags(content);
    return "channel-id";
  });
  await expect(
    publishOutgoing(session as RelaySession, kept[0] as OutgoingMessage),
  ).resolves.toBe("channel-id");
  expect(h.messages.send.mock.calls[1]?.[1]).toBe("Hold /notes ");
  expect(signed).toEqual([
    [MESSAGE_TOKENS_TAG, JSON.stringify([folder])],
    [
      MESSAGE_TOKENS_TEXT_TAG,
      tokensTextDigest(h.messages.send.mock.calls.at(-1)?.[1] ?? ""),
    ],
  ]);
});
it("never offers a scheduled edit to a send gate, which couldn't keep its send time", async () => {
  const hold = vi.fn(() => true);
  const gates = [
    { id: "gate", key: "test/gate", pluginId: "test", revision: "1", hold },
  ];
  const edit = vi.fn(async () => {});
  const schedules = { schedules: [] };
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const h = mount();
  h.retarget({
    extensions: {
      tools: none,
      inline: none,
      sendGates: { snapshot: () => gates, subscribe: () => () => {} },
    },
    session: {
      ...h.session,
      messages: {
        ...h.session.messages,
        sendTemplate: (channelId: string, content: string) => ({
          kind: 9,
          content,
          tags: [["h", channelId]],
        }),
      },
      scheduledSends: {
        edit,
        snapshot: () => schedules,
        subscribe: () => () => {},
        refresh: async () => {},
        limits: { accepting: true },
      },
    } as unknown as RelaySession,
  });
  const at = Math.floor(Date.now() / 1000) + 3600;
  act(() =>
    requestScheduledEdit({
      id: "a".repeat(32),
      eventId: "e",
      createdAt: at - 3600,
      generation: 1,
      state: "pending",
      sendAt: at,
      channelId: "channel",
      message: {
        id: "m",
        pubkey: "p",
        created_at: at,
        kind: 9,
        tags: [["h", "channel"]],
        content: "Ship it",
      },
    }),
  );
  h.fill("Ship it later");
  h.submit();
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  expect(hold).not.toHaveBeenCalled();
  expect(h.messages.send).not.toHaveBeenCalled();
});

it("sends no typing while a scheduled edit's chips come back, only for a real keystroke", async () => {
  const typing = vi.fn(async () => {});
  const schedules = { schedules: [] };
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const h = mount();
  h.retarget({
    extensions: { tools: none, inline: none },
    session: {
      ...h.session,
      typing: { ...h.session.typing, send: typing },
      scheduledSends: {
        edit: vi.fn(async () => {}),
        snapshot: () => schedules,
        subscribe: () => () => {},
        refresh: async () => {},
        limits: { accepting: true },
      },
    } as unknown as RelaySession,
  });
  // Its label's colon is escaped mid-line, so restoring it rewrites the text.
  const issue = {
    kind: "plugin" as const,
    id: "i",
    label: "#123: Draft",
    owner: "example/docs",
  };
  const content = "See #123&#58; Draft now";
  const at = Math.floor(Date.now() / 1000) + 3600;
  act(() =>
    requestScheduledEdit({
      id: "a".repeat(32),
      eventId: "e",
      createdAt: at - 3600,
      generation: 1,
      state: "pending",
      sendAt: at,
      channelId: "channel",
      message: {
        id: "m",
        pubkey: "p",
        created_at: at,
        kind: 9,
        tags: [["h", "channel"], ...messageTokenTags([issue])],
        content,
      },
    }),
  );
  await waitFor(() => expect(h.input()).toHaveValue("See #123: Draft now"));
  expect(typing).not.toHaveBeenCalled();
  h.fill("See #123: Draft now!");
  expect(typing).toHaveBeenCalledTimes(1);
});

function mountAccessory(component: ComponentType<ComposerAccessoryProps>) {
  const empty: [] = [];
  const none = { snapshot: () => empty, subscribe: () => () => {} };
  const accessories: readonly Contribution<ComposerAccessory>[] = [
    {
      id: "fixture",
      key: "test/fixture",
      pluginId: "test",
      revision: "1",
      title: "Fixture",
      component,
    },
  ];
  const h = mount();
  h.retarget({
    extensions: {
      tools: none,
      inline: none,
      completions: none,
      accessories: { snapshot: () => accessories, subscribe: () => () => {} },
    },
  });
  return h;
}

it("returns focus to the composer when a focused accessory control goes away", () => {
  function Accessory({ onFocusedRemoval }: ComposerAccessoryProps) {
    const [shown, setShown] = useState(true);
    useLayoutEffect(() => {
      if (!shown) onFocusedRemoval?.();
    }, [shown, onFocusedRemoval]);
    return shown ? (
      <button type="button" onClick={() => setShown(false)}>
        Dismiss
      </button>
    ) : null;
  }
  const h = mountAccessory(Accessory);
  const dismiss = screen.getByRole("button", { name: "Dismiss" });
  act(() => dismiss.focus());
  fireEvent.click(dismiss);
  expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  expect(h.input()).toHaveFocus();
});

/** Mac history at home, with Back to settings and then home again. */
async function composerHistory() {
  const platform = vi
    .spyOn(navigator, "platform", "get")
    .mockReturnValue("MacIntel");
  const ctx = new Context();
  ctx.provide("pluginStatus", {
    isActive: () => true,
    subscribe: () => () => {},
  });
  const bindings = createShortcutBindings(window);
  const shortcuts = new ShortcutsService(ctx, window, bindings);
  const controller = createNavigationController(createMemoryHistory());
  const navigation = controller.navigation;
  const remove = registerNavigationShortcuts(shortcuts, navigation);
  onTestFinished(async () => {
    remove();
    controller.dispose();
    bindings.dispose();
    await ctx.fiber.dispose();
    platform.mockRestore();
  });
  const at = () => navigation.snapshot().attempt.entry.target.kind;
  void navigation.open({ version: 1, kind: "home" });
  void navigation.open({ version: 1, kind: "settings" });
  void navigation.open({ version: 1, kind: "home" });
  await vi.waitFor(() => {
    expect(navigation.snapshot().canGoBack).toBe(true);
    expect(at()).toBe("home");
  });
  /** False when the press was taken from the caret. */
  const press = (input: HTMLElement, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(input, {
      key: "ArrowLeft",
      code: "ArrowLeft",
      metaKey: true,
      ...init,
    });
  return {
    bindings,
    press,
    async wentBack() {
      await vi.waitFor(() => expect(at()).toBe("settings"));
    },
    async stayed(kind = "home") {
      await act(async () => {});
      expect(at()).toBe(kind);
    },
  };
}

it("counts the automatic mention as empty for Command-arrow history until the user edits", async () => {
  const history = await composerHistory();
  const h = mount({ defaultMention: second });
  expect(h.input()).toHaveValue(`@${second.name} `);
  expect(history.press(h.input())).toBe(false);
  await history.wentBack();
  h.fill("my own draft");
  expect(history.press(h.input())).toBe(true);
  await history.stayed("settings");
});

it.each(["text", "a GIF"])(
  "keeps Command arrows for the caret in a composer with %s",
  async (content) => {
    const history = await composerHistory();
    if (content === "a GIF")
      writeView("scope", "draft:channel", {
        text: "",
        recipients: [],
        gifs: ["![Party](https://example.org/party.gif)"],
      });
    const h = mount({}, undefined, first.pubkey);
    if (content === "text") h.fill("draft");
    expect(history.press(h.input())).toBe(true);
    await history.stayed();
  },
);

it("keeps Command arrows for the caret in other empty inputs", async () => {
  const history = await composerHistory();
  const input = document.body.appendChild(document.createElement("input"));
  onTestFinished(() => input.remove());
  expect(history.press(input)).toBe(true);
  await history.stayed();
});

it("runs a modified-arrow Back rebinding from a composer with text", async () => {
  const history = await composerHistory();
  const h = mount();
  h.fill("draft");
  history.bindings.set("navigation-back", {
    key: "ArrowLeft",
    mod: true,
    shift: true,
  });
  expect(history.press(h.input(), { shiftKey: true })).toBe(false);
  await history.wentBack();
});

it("goes back on the control character WebKit can report for Command-Left", async () => {
  const history = await composerHistory();
  const h = mount();
  expect(history.press(h.input(), { key: "\u001c", keyCode: 37 })).toBe(false);
  await history.wentBack();
});

it.each(["no history that way", "a rebound Back"])(
  "moves the caret, not history, on a control-character Command arrow with %s",
  async (reason) => {
    const history = await composerHistory();
    const h = mount({ defaultMention: second });
    const arrow =
      reason === "a rebound Back"
        ? { key: "\u001c", keyCode: 37 }
        : { key: "\u001d", code: "ArrowRight", keyCode: 39 };
    if (reason === "a rebound Back")
      history.bindings.set("navigation-back", { key: "u", mod: true });
    // Taken by the caret handler rather than typed as the control character.
    expect(history.press(h.input(), arrow)).toBe(false);
    await history.stayed();
    expect(h.input()).toHaveValue(`@${second.name} `);
  },
);
