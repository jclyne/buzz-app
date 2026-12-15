// FOUNDATION: Shared conversation UI and plugin-owned tools/renderers; never another data owner.
import type {
  ComponentType,
  ForwardRefExoticComponent,
  ReactNode,
} from "react";
import { SubtaskIcon } from "../../shared/design-system/icons";
import type { IconProps } from "../../shared/design-system/icons/createDecorativeIcon";
import {
  EmbeddedConversation,
  EmbeddedThread,
  type EmbeddedConversationProps,
  type EmbeddedThreadProps,
} from "./EmbeddedThread";
import { EmbeddedNewChat } from "../solo/EmbeddedNewChat";
import { Service, type Context } from "@deepseek-ai/cordis";
import { createContributions } from "../../plugins/contributions";
import {
  isBundledOwner,
  isHostOnlyContribution,
} from "../../plugins/provenance";
import {
  MessageComposer,
  type MessageComposerProps,
} from "../messages/MessageComposer";
import { MessageRow, type MessageRowProps } from "../messages/MessageRow";
import {
  PluginMessageBody,
  type MessageBodyProps,
} from "../messages/PluginMessageBody";
import { ReplyBranch, type ReplyBranchProps } from "../messages/ReplyBranch";
import { ReplySummary } from "../messages/ReplySummary";
import {
  formatDayGroupLabel,
  formatFullTimestamp,
  formatItemTimestamp,
} from "../../shared/datetime";
import { relativeTimestamp } from "../../shared/relative-timestamp";
import type {
  AttachmentRenderer,
  CodeBlockRenderer,
  ComposerTool,
  ComposerAccessory,
  ComposerCompletion,
  ComposerAnnotator,
  InlineRenderer,
  LinkRenderer,
  LinkPreviewRenderer,
  LinkPreviewSettings,
  GutterMark,
  MessageRenderer,
  IdentityMark,
  DetailsPolicy,
  ThreadBroadcastPolicy,
  ComposerDefault,
  MessageAction,
  ContributionReader,
  PageTabsProps,
  ConversationWorkspaceProps,
  NewChatProps,
  SendGate,
  WorkspaceSlots,
} from "./contracts";
import { PluginMarkdown, type MarkdownProps } from "../messages/PluginMarkdown";
import { SmallCard, type SmallCardProps } from "../messages/SmallCard";
import {
  publishOutgoing,
  type OutgoingMessage,
} from "../messages/outgoing-message";
import {
  RelayImageViewer,
  type ImageViewerProps,
} from "../messages/ImageViewer";
import type { RelaySession } from "../relay/session";
import {
  ChannelMembersDialog,
  type ChannelMembersDialogProps,
} from "../../bundled/channels/ChannelMembersDialog";
import {
  ChannelGeneralAccess,
  type ChannelGeneralAccessProps,
} from "../../bundled/channels/ChannelGeneralAccess";
import {
  DocumentEditor,
  type DocumentEditorProps,
} from "../messages/DocumentEditor";

/** A Solo chat's sidebar icon: what the plugin knows about the chat, or
 * `fallback` when it has nothing to show. */
export type ChatIconProps = Readonly<{
  session: RelaySession;
  channelId: string;
  fallback: ReactNode;
}>;
export type ChatIcon = Readonly<{
  id: string;
  component: ComponentType<ChatIconProps>;
}>;

export type ChatMenuProps = Readonly<{
  session: RelaySession;
  channelId: string;
}>;
export type ChatMenu = Readonly<{
  id: string;
  component: ComponentType<ChatMenuProps>;
}>;

export type Conversation = {
  chatMenus: ContributionReader<ChatMenu>;
  registerChatMenu(component: ComponentType<ChatMenuProps>): void;
  attachments: ContributionReader<AttachmentRenderer>;
  registerAttachment(renderer: AttachmentRenderer): void;
  messages: ContributionReader<MessageRenderer>;
  registerMessage(renderer: MessageRenderer): void;
  gutterMarks?: ContributionReader<GutterMark>;
  /** Optional on older hosts: plugins feature-detect before registering. */
  registerGutterMark?(mark: GutterMark): void;
  accessories: ContributionReader<ComposerAccessory>;
  registerAccessory(accessory: ComposerAccessory): void;
  tools: ContributionReader<ComposerTool>;
  registerTool(tool: ComposerTool): void;
  completions: ContributionReader<ComposerCompletion>;
  registerCompletion(provider: ComposerCompletion): void;
  /** Registers `provider` with `supplement: true`. Hosts without supplements
   * lack this method, so plugins call it as `registerCompletionSupplement?.()`. */
  registerCompletionSupplement(provider: ComposerCompletion): void;
  annotators: ContributionReader<ComposerAnnotator>;
  /** Marks on the focused composer's prose; see `ComposerAnnotator`. */
  registerAnnotator(annotator: ComposerAnnotator): void;
  inline: ContributionReader<InlineRenderer>;
  registerInline(renderer: InlineRenderer): void;
  links: ContributionReader<LinkRenderer>;
  registerLink(renderer: LinkRenderer): void;
  /** Cards below messages for their links; see `LinkPreviewRenderer`. */
  linkPreviews: ContributionReader<LinkPreviewRenderer>;
  registerLinkPreview(renderer: LinkPreviewRenderer): void;
  codeBlocks: ContributionReader<CodeBlockRenderer>;
  registerCodeBlock(renderer: CodeBlockRenderer): void;
  actions: ContributionReader<MessageAction>;
  registerMessageAction(action: MessageAction): void;
  /** `registerMessageAction` accepts `placement: "open"`. Absent on older
   * hosts, which list such an action in the message menu instead. */
  readonly messageOpenActions?: true;
  /** `registerAccessory` accepts `placement: "summary"`. Absent on older
   * hosts, which refuse that placement. */
  readonly summaryAccessories?: true;
  /** `registerAttachment` honours `sizes`. Absent on older hosts, which give
   * every rail attachment card the small slot. */
  readonly attachmentSizes?: true;
  /** `registerTool` accepts `placement: "send"`. Absent on older hosts, which
   * ignore the placement and show the tool in the tool row. */
  readonly sendTools?: true;
  identityMarks: ContributionReader<IdentityMark>;
  registerIdentityMark(mark: IdentityMark): void;
  /** Lets a plugin keep messages a composer is about to publish; see `SendGate`. */
  registerSendGate(gate: SendGate): void;
  detailsPolicies: ContributionReader<DetailsPolicy>;
  /** Opens details messages in full where they first show; see `DetailsPolicy`. */
  registerDetailsPolicy(policy: DetailsPolicy): void;
  threadBroadcastPolicies: ContributionReader<ThreadBroadcastPolicy>;
  registerThreadBroadcastPolicy?(value: ThreadBroadcastPolicy): void;
  composerDefaults: ContributionReader<ComposerDefault>;
  /** Names who a top-level composer starts addressed to; see `ComposerDefault`. */
  registerComposerDefault(value: ComposerDefault): void;
  /** Publishes a message a send gate kept, as the same event the composer
   * would have sent, and resolves to its event id. It doesn't repeat the
   * composer's checks. Rejects when the session can't send it. */
  publish(session: RelaySession, message: OutgoingMessage): Promise<string>;
  ui: {
    /**
     * @deprecated Pass your own artwork as a gutter mark's `badge` or a
     * message action's `icon`. Kept so plugins built against it keep their
     * badge; it was never a general icon set. Absent on hosts from before
     * gutter contributions.
     */
    readonly SubtaskIcon?: ForwardRefExoticComponent<IconProps> | undefined;
    /** Host member picker, with optional plugin-owned actions, settings and link. */
    MembersDialog: ComponentType<ChannelMembersDialogProps>;
    /** Signed General access editor with optional resource wording and policy. */
    GeneralAccess: ComponentType<ChannelGeneralAccessProps>;
    /** Controlled document editing with the host engine, formatting and link policy. */
    DocumentEditor: ComponentType<DocumentEditorProps>;
    /** Bounded document Markdown with host-owned link and image trust rules. */
    Markdown: (props: MarkdownProps) => ReactNode;
    /** Controlled fullscreen viewer for an https image that is not a message attachment. */
    ImageViewer: (props: ImageViewerProps) => ReactNode;
    Thread: (props: EmbeddedThreadProps) => ReactNode;
    /** One channel's message management, edit target and overlays for a page's
     * own `Message` rows and `Composer`, without visiting the channel. */
    Conversation: (props: EmbeddedConversationProps) => ReactNode;
    Composer: (props: Omit<MessageComposerProps, "extensions">) => ReactNode;
    Message: ((props: Omit<MessageRowProps, "extensions">) => ReactNode) & {
      /** `actionHeaderRef` keeps floating message actions below a caller-owned
       * pinned heading in the same scroll container. Absent on older hosts,
       * which ignore the prop and retain their existing placement. */
      readonly supportsActionHeaderRef?: true;
    };
    /** A message's body without its row: the plugin renderer that claims it,
     * or host Markdown with inline, link and code block renderers. */
    MessageBody: (props: MessageBodyProps) => ReactNode;
    /** The host's card for a preview rail's small slot: an optional tile, a
     * title, a caption, an optional status pill with `statusTone` and one
     * action. A link preview renderer can draw it to look like the host's own
     * cards.
     * Buzz 1.0.16 and later; set `minBuzzVersion` rather than checking. */
    SmallCard: (props: SmallCardProps) => ReactNode;
    /** Controlled native reply grouping for caller-owned retained readers. */
    ReplyBranch: (props: ReplyBranchProps) => ReactNode;
    /** Native reply summary from the caller's count and participant facts. */
    ReplySummary: typeof ReplySummary;
    /** The page's content as the first tab, beside conversations it opens;
     * absent until a plugin provides the tab workspace, as Channels does. */
    readonly Tabs?: ((props: PageTabsProps) => ReactNode) | undefined;
    /** Native ordinary Solo New chat, when the host provides it. */
    readonly NewChat?: ((props: NewChatProps) => ReactNode) | undefined;
    /** A permanent conversation with a side pane; supplied by Channels. */
    readonly Workspace?:
      | ((props: ConversationWorkspaceProps) => ReactNode)
      | undefined;
  };
  /** Provides `ui.Tabs` while the providing plugin runs; the first one wins. */
  registerTabs(component: ComponentType<PageTabsProps>): void;
  /** Provides `ui.Workspace` while the plugin runs; the first one wins.
   * `slots` names the optional props the component renders. */
  registerWorkspace(
    component: ComponentType<ConversationWorkspaceProps>,
    options?: Readonly<{ slots?: WorkspaceSlots }>,
  ): void;
  /** The optional props the active `ui.Workspace` provider renders. Absent
   * when the provider declares none or the host predates slots; a caller
   * then keeps the controls in its own page. */
  readonly workspaceSlots?: WorkspaceSlots | undefined;
  /** Solo chat icons; the sidebar shows the first one. */
  chatIcons: ContributionReader<ChatIcon>;
  /** Shows `component` as each Solo chat's sidebar icon while the providing
   * plugin runs. */
  registerChatIcon(component: ComponentType<ChatIconProps>): void;
  /** The host's date labels, so plugin text reads like the message rows. */
  format: {
    /** "9:05 AM", "Yesterday", "Monday", "Sat, Jun 20", "Jun 20, 2025";
     * `withTime` appends " at 9:05 AM" outside today. */
    itemTimestamp: typeof formatItemTimestamp;
    /** The day divider: "Today", "Yesterday", "Monday", "Saturday, June 20",
     * "June 20, 2025". */
    dayGroupLabel: typeof formatDayGroupLabel;
    /** The hover text on a byline: "Friday, October 2, 2026 at 3:05:09 PM EDT". */
    fullTimestamp: typeof formatFullTimestamp;
    /** Link previews: "just now", "5 minutes ago", "3 days ago", "on Jun 20". */
    relativeTimestamp: typeof relativeTimestamp;
  };
};
declare module "@deepseek-ai/cordis" {
  interface Context {
    conversation: Conversation;
  }
}
function validate(
  value:
    | AttachmentRenderer
    | ComposerTool
    | InlineRenderer
    | ComposerCompletion
    | ComposerAnnotator
    | ComposerAccessory
    | LinkRenderer
    | LinkPreviewRenderer
    | CodeBlockRenderer
    | MessageRenderer
    | MessageAction
    | IdentityMark,
) {
  if (
    !value ||
    !/^[a-z0-9][a-z0-9._-]*$/.test(value.id) ||
    typeof value.title !== "string" ||
    !value.title.trim() ||
    typeof value.component !== "function"
  )
    throw new Error(
      "A conversation contribution needs an id, title and component",
    );
}
// The navigation target grammar for the card half of a `plugin/card` section.
const settingsCardId = /^[a-z0-9][a-z0-9._-]{0,127}$/;

export class ConversationService extends Service implements Conversation {
  readonly messageOpenActions = true as const;
  readonly summaryAccessories = true as const;
  readonly attachmentSizes = true as const;
  readonly sendTools = true as const;
  readonly attachments;
  private readonly attachmentEntries;
  // An accessor defined in the constructor: it reads its caller's context, and
  // no field holds the full list.
  declare readonly messages: ContributionReader<MessageRenderer>;
  private readonly messageEntries;
  readonly gutterMarks;
  private readonly gutterMarkEntries;
  readonly tools;
  readonly accessories;
  private readonly accessoryEntries;
  readonly completions;
  private readonly completionEntries;
  readonly annotators;
  private readonly annotatorEntries;
  readonly inline;
  private readonly toolEntries;
  private readonly inlineEntries;
  readonly links;
  private readonly linkEntries;
  readonly linkPreviews;
  private readonly linkPreviewEntries;
  readonly codeBlocks;
  private readonly codeBlockEntries;
  readonly actions;
  private readonly actionEntries;
  readonly identityMarks;
  private readonly identityMarkEntries;
  readonly sendGates;
  private readonly sendGateEntries;
  readonly detailsPolicies;
  private readonly detailsPolicyEntries;
  readonly threadBroadcastPolicies;
  private readonly threadBroadcastPolicyEntries;
  readonly composerDefaults;
  private readonly composerDefaultEntries;
  private readonly tabEntries;
  private readonly workspaceEntries;
  readonly chatMenus;
  private readonly chatMenuEntries;
  readonly chatIcons;
  private readonly chatIconEntries;
  readonly ui: Conversation["ui"];
  constructor(ctx: Context) {
    super(ctx, "conversation");
    const attachments = createContributions<AttachmentRenderer>(ctx);
    this.attachmentEntries = attachments;
    this.attachments = {
      snapshot: attachments.snapshot,
      subscribe: attachments.subscribe,
    };
    const messages = createContributions<MessageRenderer>(ctx);
    this.messageEntries = { register: messages.register };
    const allMessages: ContributionReader<MessageRenderer> = {
      snapshot: messages.snapshot,
      subscribe: messages.subscribe,
    };
    let shown: ReturnType<typeof messages.snapshot> | undefined;
    let visible: ReturnType<typeof messages.snapshot> = [];
    const pluginMessages: ContributionReader<MessageRenderer> = {
      snapshot: () => {
        const next = messages.snapshot();
        if (next !== shown) {
          shown = next;
          visible = Object.freeze(
            next.filter((entry) => !isHostOnlyContribution(entry)),
          );
        }
        return visible;
      },
      subscribe: messages.subscribe,
    };
    // Bundled features, which draw Buzz's conversations, see every renderer.
    // Any other caller, including the views `ui` itself draws for plugins and
    // the unwrapped service, sees all but host-only ones. `ui.Tabs` and
    // `ui.Workspace` are Channels' own and read as Channels does. A plugin that
    // gets hold of a bundled feature's `ctx` or `ctx.conversation`, such as
    // from a page's element props, reads it as that feature does.
    Object.defineProperty(this, "messages", {
      get(this: { ctx: Context }) {
        const owner = this.ctx.pluginOwner;
        return owner && isBundledOwner(owner) ? allMessages : pluginMessages;
      },
    });
    const gutterMarks = createContributions<GutterMark>(ctx);
    this.gutterMarkEntries = gutterMarks;
    this.gutterMarks = {
      snapshot: gutterMarks.snapshot,
      subscribe: gutterMarks.subscribe,
    };
    const accessories = createContributions<ComposerAccessory>(ctx);
    this.accessoryEntries = accessories;
    this.accessories = {
      snapshot: accessories.snapshot,
      subscribe: accessories.subscribe,
    };
    const tools = createContributions<ComposerTool>(ctx);
    const completions = createContributions<ComposerCompletion>(ctx);
    this.completionEntries = completions;
    this.completions = {
      snapshot: completions.snapshot,
      subscribe: completions.subscribe,
    };
    const annotators = createContributions<ComposerAnnotator>(ctx);
    this.annotatorEntries = annotators;
    this.annotators = {
      snapshot: annotators.snapshot,
      subscribe: annotators.subscribe,
    };
    const inline = createContributions<InlineRenderer>(ctx);
    this.toolEntries = tools;
    this.inlineEntries = inline;
    this.tools = { snapshot: tools.snapshot, subscribe: tools.subscribe };
    this.inline = { snapshot: inline.snapshot, subscribe: inline.subscribe };
    const links = createContributions<LinkRenderer>(ctx);
    this.linkEntries = links;
    this.links = { snapshot: links.snapshot, subscribe: links.subscribe };
    const linkPreviews = createContributions<LinkPreviewRenderer>(ctx);
    this.linkPreviewEntries = linkPreviews;
    this.linkPreviews = {
      snapshot: linkPreviews.snapshot,
      subscribe: linkPreviews.subscribe,
    };
    const codeBlocks = createContributions<CodeBlockRenderer>(ctx);
    this.codeBlockEntries = codeBlocks;
    this.codeBlocks = {
      snapshot: codeBlocks.snapshot,
      subscribe: codeBlocks.subscribe,
    };
    const actions = createContributions<MessageAction>(ctx);
    this.actionEntries = actions;
    this.actions = { snapshot: actions.snapshot, subscribe: actions.subscribe };
    const identityMarks = createContributions<IdentityMark>(ctx);
    this.identityMarkEntries = identityMarks;
    this.identityMarks = {
      snapshot: identityMarks.snapshot,
      subscribe: identityMarks.subscribe,
    };
    const sendGates = createContributions<SendGate>(ctx);
    this.sendGateEntries = sendGates;
    this.sendGates = {
      snapshot: sendGates.snapshot,
      subscribe: sendGates.subscribe,
    };
    const detailsPolicies = createContributions<DetailsPolicy>(ctx);
    this.detailsPolicyEntries = detailsPolicies;
    this.detailsPolicies = {
      snapshot: detailsPolicies.snapshot,
      subscribe: detailsPolicies.subscribe,
    };
    const threadBroadcastPolicies =
      createContributions<ThreadBroadcastPolicy>(ctx);
    this.threadBroadcastPolicyEntries = threadBroadcastPolicies;
    this.threadBroadcastPolicies = {
      snapshot: threadBroadcastPolicies.snapshot,
      subscribe: threadBroadcastPolicies.subscribe,
    };
    const composerDefaults = createContributions<ComposerDefault>(ctx);
    this.composerDefaultEntries = composerDefaults;
    this.composerDefaults = {
      snapshot: composerDefaults.snapshot,
      subscribe: composerDefaults.subscribe,
    };
    const tabs = createContributions<{
      id: string;
      component: ComponentType<PageTabsProps>;
    }>(ctx);
    this.tabEntries = tabs;
    const workspaces = createContributions<{
      id: string;
      component: ComponentType<ConversationWorkspaceProps>;
      slots?: WorkspaceSlots | undefined;
    }>(ctx);
    this.workspaceEntries = workspaces;
    const chatMenus = createContributions<ChatMenu>(ctx);
    this.chatMenuEntries = chatMenus;
    this.chatMenus = {
      snapshot: chatMenus.snapshot,
      subscribe: chatMenus.subscribe,
    };
    const chatIcons = createContributions<ChatIcon>(ctx);
    this.chatIconEntries = chatIcons;
    this.chatIcons = {
      snapshot: chatIcons.snapshot,
      subscribe: chatIcons.subscribe,
    };
    const Tabs = (props: PageTabsProps) => {
      const Provided = tabs.snapshot()[0]?.component;
      return Provided ? <Provided {...props} /> : null;
    };
    const Workspace = (props: ConversationWorkspaceProps) => {
      const Provided = workspaces.snapshot()[0]?.component;
      return Provided ? <Provided {...props} /> : null;
    };
    const Message: Conversation["ui"]["Message"] = Object.assign(
      (props: Omit<MessageRowProps, "extensions">) => (
        <MessageRow {...props} extensions={this} />
      ),
      { supportsActionHeaderRef: true as const },
    );
    this.ui = {
      SubtaskIcon,
      MembersDialog: ChannelMembersDialog,
      GeneralAccess: ChannelGeneralAccess,
      DocumentEditor,
      ImageViewer: (props: ImageViewerProps) => (
        <RelayImageViewer {...props} relay={this.ctx.reflect.get("relay")} />
      ),
      Markdown: (props: MarkdownProps) => (
        <PluginMarkdown
          {...props}
          navigation={this.ctx.reflect.get("navigation")}
        />
      ),
      Thread: (props: EmbeddedThreadProps) => (
        <EmbeddedThread {...props} host={this.ctx} extensions={this} />
      ),
      Conversation: (props: EmbeddedConversationProps) => (
        <EmbeddedConversation {...props} host={this.ctx} extensions={this} />
      ),
      Composer: (props: Omit<MessageComposerProps, "extensions">) => (
        <MessageComposer {...props} extensions={this} />
      ),
      Message,
      MessageBody: (props: MessageBodyProps) => (
        <PluginMessageBody {...props} extensions={this} />
      ),
      SmallCard,
      ReplyBranch,
      ReplySummary,
      NewChat: (props: NewChatProps) => (
        <EmbeddedNewChat
          {...props}
          relay={this.ctx.relay}
          navigation={this.ctx.navigation}
          extensions={this}
        />
      ),
      get Tabs() {
        return tabs.snapshot().length ? Tabs : undefined;
      },
      get Workspace() {
        return workspaces.snapshot().length ? Workspace : undefined;
      },
    };
  }
  registerTabs(component: ComponentType<PageTabsProps>) {
    if (typeof component !== "function")
      throw new Error("Page tabs need a component");
    this.tabEntries.register(this.ctx, { id: "tabs", component });
  }
  registerWorkspace(
    component: ComponentType<ConversationWorkspaceProps>,
    options?: Readonly<{ slots?: WorkspaceSlots }>,
  ) {
    if (typeof component !== "function")
      throw new Error("A conversation workspace needs a component");
    const slots = options?.slots && Object.freeze({ ...options.slots });
    this.workspaceEntries.register(this.ctx, {
      id: "workspace",
      component,
      slots,
    });
  }
  get workspaceSlots() {
    return this.workspaceEntries.snapshot()[0]?.slots;
  }
  registerChatMenu(component: ComponentType<ChatMenuProps>) {
    if (typeof component !== "function")
      throw new Error("A chat menu needs a component");
    this.chatMenuEntries.register(this.ctx, { id: "chat-menu", component });
  }
  registerChatIcon(component: ComponentType<ChatIconProps>) {
    if (typeof component !== "function")
      throw new Error("A chat icon needs a component");
    this.chatIconEntries.register(this.ctx, { id: "chat-icon", component });
  }
  registerMessageAction(value: MessageAction) {
    validate(value);
    if (
      typeof value.matches !== "function" ||
      (value.subscribe !== undefined &&
        typeof value.subscribe !== "function") ||
      (value.icon !== undefined && typeof value.icon !== "function") ||
      (value.marker !== undefined && typeof value.marker !== "function") ||
      (value.pressed !== undefined && typeof value.pressed !== "function")
    )
      throw new Error("A message action needs a matcher");
    // An unknown group is not an error: an older host files it under `more`.
    if (value.order !== undefined && typeof value.order !== "number")
      throw new Error("A message action order must be a number");
    this.actionEntries.register(this.ctx, value);
  }
  registerIdentityMark(value: IdentityMark) {
    validate(value);
    this.identityMarkEntries.register(this.ctx, value);
  }
  registerSendGate(value: SendGate) {
    if (
      !value ||
      !/^[a-z0-9][a-z0-9._-]*$/.test(value.id) ||
      typeof value.hold !== "function"
    )
      throw new Error("A send gate needs an id and hold function");
    this.sendGateEntries.register(this.ctx, value);
  }
  registerDetailsPolicy(value: DetailsPolicy) {
    if (
      !value ||
      !/^[a-z0-9][a-z0-9._-]*$/.test(value.id) ||
      typeof value.title !== "string" ||
      !value.title.trim() ||
      typeof value.opensByDefault !== "function"
    )
      throw new Error("A details policy needs an id, title and opensByDefault");
    this.detailsPolicyEntries.register(this.ctx, value);
  }
  registerThreadBroadcastPolicy(value: ThreadBroadcastPolicy) {
    if (
      !value ||
      !/^[a-z0-9][a-z0-9._-]*$/.test(value.id) ||
      typeof value.hideWhenAlone !== "function" ||
      typeof value.subscribe !== "function"
    )
      throw new Error(
        "A thread broadcast policy needs an id, hideWhenAlone and subscribe functions",
      );
    this.threadBroadcastPolicyEntries.register(this.ctx, value);
  }
  registerComposerDefault(value: ComposerDefault) {
    if (
      !value ||
      !/^[a-z0-9][a-z0-9._-]*$/.test(value.id) ||
      typeof value.recipient !== "function" ||
      typeof value.subscribe !== "function"
    )
      throw new Error(
        "A composer default needs an id, recipient and subscribe functions",
      );
    this.composerDefaultEntries.register(this.ctx, value);
  }
  publish(session: RelaySession, message: OutgoingMessage) {
    return publishOutgoing(session, message);
  }
  registerAttachment(value: AttachmentRenderer) {
    validate(value);
    if (typeof value.matches !== "function")
      throw new Error("An attachment renderer needs a matcher");
    if (
      value.order !== undefined &&
      typeof value.order !== "number" &&
      typeof value.order !== "function"
    )
      throw new Error(
        "An attachment renderer order must be a number or function",
      );
    this.attachmentEntries.register(this.ctx, value);
  }
  registerMessage(value: MessageRenderer) {
    validate(value);
    if (typeof value.matches !== "function")
      throw new Error("A message renderer needs a matcher");
    if (
      value.ownsAttachment !== undefined &&
      typeof value.ownsAttachment !== "function"
    )
      throw new Error("A message renderer's ownsAttachment must be a function");
    if (
      value.ownsSurface !== undefined &&
      typeof value.ownsSurface !== "boolean"
    )
      throw new Error("A message renderer's ownsSurface must be a boolean");
    this.messageEntries.register(this.ctx, value);
  }
  registerGutterMark(value: GutterMark) {
    if (
      !value ||
      typeof value.id !== "string" ||
      !/^[a-z0-9][a-z0-9._-]*$/.test(value.id) ||
      typeof value.title !== "string" ||
      !value.title.trim() ||
      typeof value.matches !== "function" ||
      !gutterComponent(value.badge) ||
      (value.open !== undefined && typeof value.open !== "function")
    )
      throw new Error(
        "A gutter mark needs an id, title, matcher and badge, with an optional open handler",
      );
    this.gutterMarkEntries.register(this.ctx, value);
  }
  registerAccessory(value: ComposerAccessory) {
    validate(value);
    if (
      value.placement !== undefined &&
      !["composer", "message", "response", "summary"].includes(value.placement)
    )
      throw new Error("Invalid accessory placement");
    this.accessoryEntries.register(this.ctx, value);
  }
  registerTool(value: ComposerTool) {
    validate(value);
    if (value.placement !== undefined && value.placement !== "send")
      throw new Error("Invalid tool placement");
    this.toolEntries.register(this.ctx, value);
  }
  registerCompletion(value: ComposerCompletion) {
    if (value?.supplement !== undefined)
      throw new Error(
        "Register a supplement with registerCompletionSupplement",
      );
    this.addCompletion(value);
  }
  registerCompletionSupplement(value: ComposerCompletion) {
    this.addCompletion(value, true);
  }
  private addCompletion(value: ComposerCompletion, supplement?: true) {
    validate(value);
    if (typeof value.match !== "function")
      throw new Error("A completion provider needs a matcher");
    this.completionEntries.register(
      this.ctx,
      supplement ? { ...value, supplement } : value,
    );
  }
  registerAnnotator(value: ComposerAnnotator) {
    validate(value);
    this.annotatorEntries.register(this.ctx, value);
  }
  registerInline(value: InlineRenderer) {
    validate(value);
    if (typeof value.matches !== "function")
      throw new Error("An inline renderer needs a matcher");
    this.inlineEntries.register(this.ctx, value);
  }
  registerLink(value: LinkRenderer) {
    validate(value);
    if (typeof value.matches !== "function")
      throw new Error("A link renderer needs a matcher");
    if (
      value.order !== undefined &&
      typeof value.order !== "number" &&
      typeof value.order !== "function"
    )
      throw new Error("A link renderer order must be a number or function");
    if (value.className !== undefined && typeof value.className !== "string")
      throw new Error("A link renderer class must be a string");
    this.linkEntries.register(this.ctx, value);
  }
  registerLinkPreview(value: LinkPreviewRenderer) {
    validate(value);
    if (typeof value.matches !== "function")
      throw new Error("A link preview renderer needs a matcher");
    if (
      value.order !== undefined &&
      typeof value.order !== "number" &&
      typeof value.order !== "function"
    )
      throw new Error(
        "A link preview renderer order must be a number or function",
      );
    if (value.drafts !== undefined && typeof value.drafts !== "boolean")
      throw new Error("A link preview renderer's drafts must be a boolean");
    if (value.status !== undefined || value.subscribe !== undefined) {
      if (
        typeof value.status !== "function" ||
        typeof value.subscribe !== "function"
      )
        throw new Error(
          "A link preview renderer status needs both status and subscribe functions",
        );
      if (value.settings === undefined)
        throw new Error(
          "A link preview renderer status needs a settings card id",
        );
    }
    if (
      value.settings !== undefined &&
      (typeof value.settings !== "string" ||
        !settingsCardId.test(value.settings))
    )
      throw new Error(
        "A link preview renderer settings card id must be a Settings card id",
      );
    this.linkPreviewEntries.register(this.ctx, value);
  }
  readonly settings: LinkPreviewSettings = Object.freeze({
    has: (section: string) =>
      this.ctx.reflect.get("settingsCards")?.visibility(section) === true,
    subscribe: (listener: () => void) =>
      this.ctx.reflect.get("settingsCards")?.subscribe(listener) ?? (() => {}),
    open: (section: string) => {
      void this.ctx.reflect
        .get("navigation")
        ?.open({ version: 1, kind: "settings", section });
    },
  });
  get linkPanels() {
    const panels = this.ctx.reflect.get("panels");
    return (
      panels &&
      Object.freeze({
        resolve: panels.resolve,
        subscribe: panels.subscribe,
      })
    );
  }
  registerCodeBlock(value: CodeBlockRenderer) {
    validate(value);
    if (typeof value.matches !== "function")
      throw new Error("A code block renderer needs a matcher");
    if (value.action !== undefined && typeof value.action !== "function")
      throw new Error("A code block action must be a component");
    this.codeBlockEntries.register(this.ctx, value);
  }
  readonly format = Object.freeze({
    itemTimestamp: formatItemTimestamp,
    dayGroupLabel: formatDayGroupLabel,
    fullTimestamp: formatFullTimestamp,
    relativeTimestamp,
  });
}

// Host icons are forwardRef components; plugins may also memoize their badge.
function gutterComponent(value: unknown) {
  return (
    typeof value === "function" ||
    (typeof value === "object" &&
      value !== null &&
      "$$typeof" in value &&
      (value.$$typeof === Symbol.for("react.forward_ref") ||
        value.$$typeof === Symbol.for("react.memo")))
  );
}
