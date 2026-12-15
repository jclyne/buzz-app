// FOUNDATION: Preview conversation contribution contract; data and delivery stay session-owned.
import type { ComponentType, ReactElement, ReactNode, Ref } from "react";
import type { Contribution, MatchOrder } from "../../plugins/contributions";
import type { VoiceRecording } from "../relay/voice-media";
import type { MediaSize } from "../relay/transport";
import type { Attachment, ChannelMessage } from "../relay/contracts";
import type { RelaySession } from "../relay/session";
import type { PageNavigation } from "../navigation/service";
import type { ComposerSession } from "../messages/composer-session";
import type { OutgoingMessage } from "../messages/outgoing-message";
import type { Panels } from "../panels/service";

/**
 * Opens a target, such as a plugin panel URL, where the conversation host
 * places it. In a channel or thread, panel targets open as side-pane tabs.
 */
export type TargetOpener = Readonly<{
  /** Presentation only; the host re-resolves targets when opening. */
  canOpen(target: string): boolean;
  /** False when nothing can open the target, outside a conversation host,
   * or after this contribution or its placement retires. */
  open(target: string): boolean;
}>;
/** Editor-independent reference to plugin content. Not an access grant or recipient. */
export type ComposerResource = Readonly<{ uri: string; label: string }>;
export type ComposerToolProps = Readonly<{
  session: ComposerSession;
  scope: string;
  channelId: string;
  threadRootId?: string | undefined;
  /** Sessions may offer library agents; the host confirms channel admission before sending. */
  inviteAgents?: boolean | undefined;
  disabled: boolean;
  /** Read-only: who the draft mentions, in draft order. The tool re-renders when
   * this changes; the array keeps its identity while only the prose changes. */
  recipients: readonly Readonly<{ pubkey: string; name: string }>[];
  /** Solo, alone with agents: who hears the message. A draft that opens with
   * an inline mention is for whoever its mentions name; otherwise its
   * mentions join the toolbar's agents. `only` replaces those agents with a
   * non-empty list and `toggle` adds or removes one, never the last unless a
   * mention remains; they also follow each send. `toggle` removes a mention
   * from the text, and while mentions decide, `only` and `toggle` edit the
   * mentions instead. Absent elsewhere, where mentions alone decide. */
  audience?:
    | Readonly<{
        recipients: readonly Readonly<{ pubkey: string; name: string }>[];
        /** True while inline mentions alone decide, as when the draft opens with one, so picks edit them. */
        named: boolean;
        only(
          recipients: readonly Readonly<{ pubkey: string; name: string }>[],
        ): void;
        toggle(recipient: Readonly<{ pubkey: string; name: string }>): void;
      }>
    | undefined;
  /** Insert text at the caret. Emoji-only text is followed by a space unless a
   * space or tab already follows, which the caret then moves past. False after
   * removal, destination change, read-only state or a rejected edit. */
  insertText(text: string): boolean;
  /** Atomically insert display text and explicit notification intent at the caret.
   * Prose never resolves to identities. Membership is checked by session delivery.
   * Like insertText, this command is revoked with the tool/destination lifetime.
   * `agent` says the chooser offered the recipient as an agent. */
  insertMention(
    recipient: Readonly<{ pubkey: string; name: string; agent?: true }>,
  ): boolean;
  /** All-or-nothing insertion of a saved selection as individual mentions. */
  insertMentions(
    recipients: readonly Readonly<{
      pubkey: string;
      name: string;
      agent?: true;
    }>[],
  ): boolean;
  /** Replace all selected mentions in one undoable edit, preserving prose and focus.
   * An empty selection clears mentions. Rejected while editing a sent message. */
  replaceRecipients(
    recipients: readonly Readonly<{ pubkey: string; name: string }>[],
  ): boolean;
  /** Automatic targeting only: reject when text outside selected mentions is nonempty.
   * Older hosts may omit this command. A rejected edit must not trigger unrestricted replacement. */
  replaceRecipientsIfEmpty?(
    recipients: readonly Readonly<{ pubkey: string; name: string }>[],
  ): boolean;
  /** Atomically insert a host-owned inline resource at the caret. The host validates
   * the link, escapes the label and sends exactly `[label](uri)` there; the draft
   * keeps it after tool removal. Otherwise returns the host's user-facing reason. */
  insertResource(resource: ComposerResource): true | string;
  capture?(
    component: ComponentType<ComposerCaptureProps>,
  ): (() => void) | false;
  focus(): void;
}> &
  TargetOpener;
export type ComposerCaptureProps = Readonly<{
  accept(recording: VoiceRecording): boolean;
  cancel(): void;
}>;
export type FileCardProps = Readonly<{
  attachment: Attachment;
  source: string;
  onOpenLink(url: string): boolean;
  onPreview?: (() => void) | undefined;
  typeLabel?: string | undefined;
  /** One more button on a card with `onPreview`, before Download, drawn
   * like it, such as Copy or Show files. The renderer decides when it shows
   * and what it does. Hosts without `FileCardComponent.supportsAction`
   * leave it out. */
  action?: FileCardAction | undefined;
}>;
export type FileCardAction = Readonly<{
  /** The button's accessible name and tooltip. It never changes. */
  label: string;
  icon: ReactElement;
}> &
  (
    | Readonly<{ onClick(): void; copy?: undefined }>
    | Readonly<{
        /** The text to copy. The host writes it and confirms it, as every
         * host copy button does: a check and a "Copied" announcement for
         * 1.5 seconds, or an error toast when this rejects, resolves to
         * anything but a string, or the write fails. The button stays
         * disabled until the promise settles, so one that never settles
         * leaves it that way. A copy that finishes after the card is gone,
         * after any newer copy in Buzz, or after Buzz lost focus, is dropped. */
        copy(): string | Promise<string>;
        onClick?: undefined;
      }>
  );
/** The host's file card, as attachment renderers receive it. */
export type FileCardComponent = ComponentType<FileCardProps> &
  Readonly<{
    /** Draws `FileCardProps.action`. Older hosts lack it and ignore the
     * prop, so a renderer checks it before relying on its action. */
    supportsAction?: true;
  }>;
export type AttachmentRendererProps = Readonly<{
  attachment: Attachment;
  source: string;
  placement?: "message" | "composer";
  message?: ChannelMessage | undefined;
  FileCard?: FileCardComponent | undefined;
  onRemove?: (() => void) | undefined;
  /** The slot the host draws the card in, present only when the card sits in
   * a message's preview rail, as `LinkPreviewProps.size` is: `large` only when
   * its `sizes` declared it.
   * Buzz 1.0.16 and later; `large` with `AttachmentRenderer.sizes`. */
  size?: "small" | "large" | undefined;
}> &
  TargetOpener;
export type AttachmentRenderer = Readonly<{
  id: string;
  title: string;
  matches(attachment: Attachment): boolean;
  /** Claim strength when several renderers match an attachment; see `MatchOrder`. */
  order?: MatchOrder<Attachment> | undefined;
  /** @deprecated Every file or audio card is drawn in the message's preview
   * rail, as `LinkPreviewRenderer.rail` once opted in, so this does nothing.
   * Videos and images stay out of the rail, except, from Buzz 1.0.21, an image
   * some attachment renderer claims. */
  rail?: true | undefined;
  /** The sizes this renderer can draw an attachment's card at, with the rules
   * of `LinkPreviewRenderer.sizes`: asked once per attachment, with only what
   * the message says about it before anything loads, so it must be
   * synchronous and side-effect free. Undefined means small only. A large
   * card goes in the message's rail of large cards, ahead of its large link
   * cards. The composer's row has no large slot: a draft's card that can be
   * small draws small, and one that can only be large is replaced by the
   * host's fallback. Hosts that honour it set `conversation.attachmentSizes`;
   * older ones ignore it. */
  sizes?:
    | ((attachment: AttachmentSummary) => CardSizes | undefined)
    | undefined;
  component: ComponentType<AttachmentRendererProps>;
}>;
export type ReactionToolProps = Readonly<{
  session: RelaySession;
  scope: string;
  disabled: boolean;
  /** Host-owned reaction intent; revoked when the tool or target is removed. */
  select(emoji: string): boolean;
  /** Whether the viewer already reacted with this emoji, so selecting it removes that reaction. */
  reacted?: ((emoji: string) => boolean) | undefined;
}>;
export type ComposerTool = Readonly<{
  id: string;
  title: string;
  /** Lower values appear first; defaults to zero. Equal values sort by contribution key. */
  order?: number;
  /** `send` puts the tool just before the Send button, as a compact control,
   * instead of in the tool row. The host shows it only while composing a new
   * message, not while editing a sent one. Hosts that support it set
   * `conversation.sendTools`; older hosts ignore it and show the tool in the
   * row. */
  placement?: "send" | undefined;
  component: ComponentType<ComposerToolProps>;
  /** Optional emoji-only chooser for the message reaction row. */
  reactionComponent?: ComponentType<ReactionToolProps>;
}>;
export type InlineContent = Readonly<{
  text: string;
  message: ChannelMessage;
  reaction?: ChannelMessage["reactions"][number] | undefined;
}>;
export type InlineRange = Readonly<{ start: number; end: number }>;
export type InlineRenderer = Readonly<{
  id: string;
  title: string;
  /** UTF-16 ranges within this plain-text segment. Links are never offered. */
  matches(content: InlineContent): readonly InlineRange[];
  component: ComponentType<
    TargetOpener & {
      text: string;
      content: InlineContent;
      /** `size` asks a relay image for a smaller variant (see `MediaSize`). */
      media(url: string, size?: MediaSize): string | undefined;
    }
  >;
}>;
/** How a link appeared in the message source. */
export type LinkWritten = "bare" | "angle" | "labeled";

/** Link presentation only. The host retains the anchor, destination and activation. */
export type LinkRenderer = Readonly<{
  id: string;
  title: string;
  matches(url: string): boolean;
  /** Claim strength when several renderers match a URL; see `MatchOrder`. */
  order?: MatchOrder | undefined;
  className?: string | undefined;
  /** `written` is how the author wrote the link: bare, in angle brackets, or
   * with a label. Angle brackets mean no preview was asked for, so draw the link
   * inline with no card. `messageId` names the message holding the link, absent
   * outside one. `interactive` is false for a composer decoration or preview.
   * `dismiss` is present only when the viewer may edit that message and the
   * link can be rewritten to angle brackets; it publishes that single edit. */
  component: ComponentType<{
    url: string;
    written: LinkWritten;
    messageId?: string | undefined;
    interactive: boolean;
    dismiss?: (() => Promise<void>) | undefined;
  }>;
}>;
export type LinkPreviewProps = Readonly<{
  url: string;
  /** The host's id for the message the link is in. */
  messageId: string;
  /** Opens `url` through the host, as clicking the link does. False once the
   * contribution or message retires. */
  open(): boolean;
  /** The message's `TargetOpener`, for targets other than `url`, such as the
   * plugin's own panel. Absent on hosts that predate it. */
  opener?: TargetOpener | undefined;
  /** Tells the host what the card has to show. Among a message's cards the
   * host hides the empty ones, keeping only the first when every card is
   * empty. A card that never reports counts as `found`. Absent on hosts that
   * predate it. */
  report?: ((content: LinkPreviewContent) => void) | undefined;
  /** Present only when the viewer may edit the message and the link that
   * earned this card can be rewritten without losing anything the author wrote.
   * Publishes one edit that rewrites that link to `<url>`, which asks for no
   * preview, and rejects with an `Error` if the message has changed so that the
   * link is no longer there as drawn. */
  dismiss?: (() => Promise<void>) | undefined;
  /** The slot the host draws the card in: only a size the renderer's `sizes`
   * declared for the link, and `small` without them. `small` is 58px tall at
   * the default text size, scaling with it, and at most 24rem wide, narrowing
   * with the column: an optional 40px tile, a one-line title and one caption
   * line, as `ui.SmallCard` draws them.
   * `large` is 15rem tall and as wide as the declared aspect, narrowed to
   * the column.
   * In a sent message, a card alone in its row widens up to 40rem, narrowed
   * the same way, at the same height: a `ui.SmallCard` to fit its text, so
   * its width can change as the text loads, and a large card to the full
   * 40rem, so fill it, cropping rather than letterboxing. A small card that
   * draws itself keeps the 24rem slot. Drafts in the composer keep these
   * sizes. Absent on hosts that predate it. */
  size?: "small" | "large" | undefined;
}>;
/** What `AttachmentRenderer.sizes` is told about an attachment. */
export type AttachmentSummary = Readonly<{
  url: string;
  name?: string | undefined;
  mime?: string | undefined;
  size?: number | undefined;
}>;
/** What a link's or attachment's card can draw, from `LinkPreviewRenderer.sizes`
 * or `AttachmentRenderer.sizes`. */
export type CardSizes = Readonly<{
  /** Can draw the host's small card. */
  small?: true | undefined;
  /** Can draw large, at this shape: `aspect` is width over height, held
   * between 0.6 and 2. */
  large?: Readonly<{ aspect: number }> | undefined;
  /** A hint; the host decides. Default `small`. */
  prefer?: "small" | "large" | undefined;
}>;
/** What a link preview has to show: `empty` when it adds nothing the link
 * doesn't already say, `loading` until it knows. */
export type LinkPreviewContent = "loading" | "found" | "empty";
/** What a renderer that sets `drafts` gets: `messageId` is absent while the
 * card previews a link in the composer's draft, which no message holds yet. */
export type DraftLinkPreviewProps = Omit<LinkPreviewProps, "messageId"> &
  Readonly<{ messageId?: string | undefined }>;
/** Whether a link preview renderer can draw its cards. */
export type LinkPreviewStatus = "checking" | "ready" | "needs-setup";
/** A card below a message for one of its links. The lowest `order` among
 * matches draws it, so a plugin can claim its own URLs ahead of the default
 * web card; a component that renders nothing, or only hidden elements, leaves
 * the link without a card: the card is hidden and takes no space in the rail,
 * though its link still counts toward the five a message previews. Draw a
 * placeholder while loading, so a card keeps its place.
 * Links written `<url>`, in code, or naming an attachment get no card.
 *
 * With `drafts`, the card also previews the link while it is still in the
 * composer, so the author can remove it before sending. A card for a link
 * whose winning renderer doesn't set it waits until the message is sent. */
export type LinkPreviewRenderer = Readonly<{
  id: string;
  title: string;
  matches(url: string): boolean;
  /** Claim strength when several renderers match a URL; see `MatchOrder`. */
  order?: MatchOrder | undefined;
  /** Side-effect free, like a decision provider's `status()`. While it is
   * `checking` the link has no card; while it is `needs-setup` the host draws
   * a card that opens `settings`. Absent means always `ready`. Needs
   * `subscribe` and `settings`. */
  status?: (() => LinkPreviewStatus) | undefined;
  /** Calls `listener` when `status()` may have changed. */
  subscribe?: ((listener: () => void) => () => void) | undefined;
  /** The id of a Settings card this plugin registers, where setup happens. */
  settings?: string | undefined;
  /** @deprecated Every card is drawn in the message's preview rail now, so
   * this does nothing. The host gives each card the same fixed slot, clips
   * whatever draws past it and passes `size`. The card should fill the slot
   * (`width: 100%; height: 100%`), be its final size on the first frame, keep
   * one line of title and one of caption, and leave the top-right 28px square
   * to the remove control when `dismiss` is present; `ui.SmallCard` does all
   * of this. */
  rail?: true | undefined;
  /** The sizes this renderer can draw `url`'s card at. The host calls it
   * only for links this renderer claimed, where `matches` returned true and
   * it won on `order`, once per link before the card renders, so it must be
   * synchronous and side-effect free. Undefined means small only. A card
   * draws large when it can only be large or prefers large, and small
   * otherwise, whatever the cards beside it draw.
   * Large cards get a rail of their own apart from the small ones, the
   * host's file and audio cards included. The composer follows the same
   * rules. The host passes only a size the card declared, and ignores keys
   * it doesn't know, so later sizes and hints won't change what an existing
   * renderer gets. A card that can only be large, where a surface can't fit
   * large, gets the host's own small link card instead. Buzz 1.0.16 and
   * later; set `minBuzzVersion` rather than checking. */
  sizes?: ((url: string) => CardSizes | undefined) | undefined;
}> &
  (
    | Readonly<{
        drafts?: false | undefined;
        component: ComponentType<LinkPreviewProps>;
      }>
    | Readonly<{
        drafts: true;
        component: ComponentType<DraftLinkPreviewProps>;
      }>
  );
/** Presentation for a fenced code block, chosen by its info-string language.
 * The host retains the frame and copy action; failure or removal restores the code. */
/** Renders a language-tagged fenced code block in conversations. To also reject
 * invalid blocks before `buzz-mcp` publishes them, pair with a
 * `CodeBlockValidator` (`src/features/markdown/code-fences.ts`) and register it
 * in `src/buzz-mcp/code-blocks.ts`. */
export type CodeBlockRenderer = Readonly<{
  id: string;
  title: string;
  matches(language: string): boolean;
  component: ComponentType<{ code: string; language: string }>;
  /** A control the host places before its copy action, such as expanding the block. */
  action?: ComponentType<{ code: string; language: string }> | undefined;
}>;
export type ContributionReader<T> = Readonly<{
  snapshot(): readonly Contribution<T>[];
  subscribe(listener: () => void): () => void;
}>;
/** Optional presentation supplied to the host-owned thread button. */
export type MessageSummaryActivity = Readonly<{
  participants: readonly string[];
  content: ReactNode;
  label: string;
  ref: Ref<HTMLButtonElement>;
}>;
export type ComposerAccessoryProps = Readonly<{
  session: RelaySession;
  scope: string;
  channelId: string;
  threadRootId?: string | undefined;
  /** Present only for message-placed accessories; the exact triggering row. */
  message?: ChannelMessage;
  /** Agents already represented by subsequent content in this request's visible run. */
  representedAgents?: readonly string[] | undefined;
  /** Agents with a later public reply to this request; their outcome captions
   * follow that reply instead of this message. */
  repliedAgents?: readonly string[] | undefined;
  /** Agents with a later public message in this message's conversation,
   * whatever it answers. A host passes one of these two lists, by where it
   * shows their work still running.
   *
   * `followingAgents`: in the conversation's own activity cue, at its end.
   * The work stays under this message until that cue shows it. */
  followingAgents?: readonly string[] | undefined;
  /** `anchoredAgents`: under a later message of the agent's, which the host
   * names with `useWorkPlaces` and marks with `anchorsWork`. The work stays
   * under this message while the host names none or its row is not mounted,
   * and never goes to the conversation's cue. A host may pass every row the
   * same list, of agents with a later message anywhere in the conversation:
   * the places it names say which follow this message. */
  anchoredAgents?: readonly string[] | undefined;
  /** This row is where its host places its author's work still running on an
   * earlier message. */
  anchorsWork?: boolean | undefined;
  /** The request this row is its author's latest public reply to; that
   * author's outcome caption follows this row. */
  stoppedRequest?: ChannelMessage | undefined;
  /** Host geometry for response- and summary-placed accessories. */
  messageLayout?: "timeline" | "thread" | "continuation" | undefined;
  /** A single selected decorator may wrap the host summary with its preview.
   * Render without activity when idle; the host owns reply counts/navigation. */
  renderMessageSummary?:
    | ((activity?: MessageSummaryActivity) => ReactElement | null)
    | undefined;
  /** Host-owned thread navigation from a timeline message, even before replies.
   * Absent inside the thread. False after this contribution or message retires. */
  openThread?: (() => boolean) | undefined;
  /** Return keyboard focus to a stable host control when a focused accessory retires. */
  onFocusedRemoval?: (() => void) | undefined;
  /** A composer accessory that registered `chip`: its own chips in this
   * draft, in draft order. They ride with the sent message (their `context`
   * in its signed chip tag, for agents) and leave the draft when it sends.
   * The commands return false once the draft can't take the edit. */
  chips?: ComposerChips | undefined;
  /** Presentation only; the host re-resolves targets. No editor or access grant. */
  canOpen(target: string): boolean;
  /** False after contribution removal or the originating composer retires.
   * A message-placed accessory's target opens in that message's thread, like
   * a link in its body. */
  open(target: string): boolean;
}>;
/** A chip a plugin puts in the composer draft. `label` shows in the chip and
 * stands in the message text; `context` (up to 4 KB of UTF-8, and the whole
 * chip, JSON-escaped, within 8 KB) rides with the message, unshown, in its
 * signed chip tag, which channel readers can see. A scheduled message carries
 * the chip's label but not its context. */
export type ComposerChip = Readonly<{
  id: string;
  label: string;
  context?: string | undefined;
}>;
export type ComposerChips = Readonly<{
  list: readonly ComposerChip[];
  /** At the caret; false when the draft can't take it, `id` is in use, or
   * the message's chips would outgrow its 16 KB chip tag. */
  insert(chip: ComposerChip): boolean;
  remove(id: string): boolean;
  /** Change a chip's label or context in place; false when it isn't there
   * or the change wouldn't fit. */
  update(chip: ComposerChip): boolean;
}>;
export type ComposerChipProps = Readonly<{
  chip: ComposerChip;
  remove(): boolean;
  /** Close the chip's popover and put the caret after the chip. */
  close(): void;
}>;
export type ComposerAccessory = Readonly<{
  /** Defaults to the composer. Message accessories sit beside reactions;
   * response accessories occupy an incoming row after the triggering message.
   * Summary accessories sit inline after a message's reply summary, on the
   * host's summary line, only while that summary shows; every matching one
   * renders. Hosts that support it set `conversation.summaryAccessories`;
   * older hosts refuse the placement. */
  placement?: "composer" | "message" | "response" | "summary";
  /** Opt into decorating the message summary; only the first ordered owner wins. */
  decoratesMessageSummary?: boolean;
  id: string;
  title: string;
  order?: number;
  component: ComponentType<ComposerAccessoryProps>;
  /** Composer accessories only: this accessory owns chips in the draft
   * (`props.chips`). Pressing one opens `component` in a popover from the
   * chip, or calls `open` instead. With neither, the chip only shows. */
  chip?:
    | Readonly<{
        component?: ComponentType<ComposerChipProps> | undefined;
        open?: ((chip: ComposerChip) => void) | undefined;
        /** Drawn before each chip's label, scaled to the chip's icon box. */
        icon?: ComponentType<{ chip: ComposerChip }> | undefined;
      }>
    | undefined;
}>;
/** A whole message body, not an inline Markdown segment. No data or delivery ownership. */
export type MessageRenderer = Readonly<{
  id: string;
  title: string;
  matches(message: ChannelMessage): boolean;
  /** True for each attachment the component draws itself. The host leaves
   * those out of its attachment list only while it draws the component, and
   * lists them again if the component fails. A throwing claim is treated as
   * false. */
  ownsAttachment?(
    message: ChannelMessage,
    attachment: ChannelMessage["attachments"][number],
  ): boolean;
  component: ComponentType<TargetOpener & { message: ChannelMessage }>;
  /** True when the component is the whole message and draws its own surface:
   * the host leaves out the message bubble's padding and fill, as it does for
   * a diff. The bubble returns if the component fails and the text shows. */
  ownsSurface?: boolean;
}>;
/** The message menu groups a message action can join. */
export type MessageActionGroup = "primary" | "share" | "more";
/** A message action. The host owns placement, focus and row lifetime. */
export type MessageAction = Readonly<{
  id: string;
  title: string;
  /** Gets `pressed` when the action is a toggle, to draw its on state. */
  icon?: ComponentType<{ pressed?: boolean | undefined }>;
  matches(message: ChannelMessage, session: RelaySession): boolean;
  /** Makes the action a toggle, such as Save: the host shows its toolbar
   * button pressed and its menu entry checked while this answers true, keeps
   * `title` as the name, and reads it again on `subscribe`. */
  pressed?: (message: ChannelMessage, session: RelaySession) => boolean;
  /** Notifies rendered rows when `matches` may give a different answer for an
   * already visible message, such as after an asynchronous check settles. */
  subscribe?: (listener: () => void) => () => void;
  /** `menu` mounts inside the menu. `toolbar` uses a host icon button.
   * `open` takes over the tap on a message row that opens its thread, such as
   * a one-line thread title: the host mounts the component instead of
   * opening the thread, and keeps Reply and the reply count opening the
   * thread. The first matching `open` action by `order`, then contribution
   * key, wins; it shows in no menu or toolbar there. Elsewhere it shows only
   * at `openFallback`. Hosts that support it set
   * `conversation.messageOpenActions`; older hosts list it in the menu.
   * Without a placement, the host adds a menu entry that opens the component. */
  placement?: "menu" | "toolbar" | "open";
  /** Where an `open` action shows on rows whose tap it does not claim, such
   * as a title shown in full in its thread, a reply, or a title row another
   * `open` action claims. `toolbar` uses a host icon button; `menuItem` adds
   * a menu entry that opens the component, as an action without a placement
   * does. Without it, the action shows nowhere on those rows. */
  openFallback?: "toolbar" | "menuItem";
  /** Where the action sits in the message menu, beside the host's items:
   * `primary`, the first and most prominent group (mark as unread), `share`
   * (reply, forward, copy) or `more` (follow thread, pin, view activity),
   * shown in that order, with the host's edit and delete items between
   * `share` and `more`. Defaults to `more`, as does a group the host does
   * not know. */
  group?: MessageActionGroup;
  /** Sorts the action among the other plugin actions of its group, and among
   * toolbar actions; lower first, then by contribution key. Defaults to 0. */
  order?: number;
  /** Mounted on activation, or inside the menu for `menu`; call close() to dismiss. */
  component: ComponentType<
    TargetOpener & {
      message: ChannelMessage;
      session: RelaySession;
      close(): void;
    }
  >;
  /**
   * Optional presentation beside the message timestamp, such as a state mark.
   * Rendered only while `matches` passes: hiding the menu entry hides the mark.
   */
  marker?: ComponentType<{ message: ChannelMessage; session: RelaySession }>;
}>;
/** Presentation after a person's name in @mention suggestions, such as an
 * identity check. The host owns placement, focus and the row; the component
 * decides from `pubkey` whether to draw anything. */
export type IdentityMark = Readonly<{
  id: string;
  title: string;
  component: ComponentType<IdentityMarkProps>;
}>;
/** `profiles` is the session's shared profile directory, whose entries carry
 * community verification (`verified`) when the community provides it. */
export type IdentityMarkProps = Readonly<{
  pubkey: string;
  profiles: RelaySession["profiles"];
}>;
export type LinkPreviewSettings = Readonly<{
  /** True while that plugin Settings card is registered and visible, so Settings can open it. */
  has(section: string): boolean;
  subscribe(listener: () => void): () => void;
  open(section: string): void;
}>;
/** Optional presentation for an eligible thread-title message. The host still
 * owns grouping, reading state, the tray and the default thread destination. */
export type GutterMark = Readonly<{
  id: string;
  title: string;
  matches(message: ChannelMessage): boolean;
  /** The host draws the kind badge on single marks, in hover rows and on the
   * message's thread-title line. */
  badge: ComponentType<{ className?: string }>;
  /** Opens a matching thread from a hover-card row, a title line in the
   * expanded tray, or a Command/Control-click on a single mark. A plain click
   * or Enter on any mark expands it. Return true after opening the
   * destination; other results open the host thread. Reply and the reply
   * count still open the host thread. */
  open?(message: ChannelMessage): boolean;
}>;

export type ConversationExtensions = Readonly<{
  gutterMarks?: ContributionReader<GutterMark>;
  attachments?: ContributionReader<AttachmentRenderer>;
  messages?: ContributionReader<MessageRenderer>;
  actions?: ContributionReader<MessageAction>;
  identityMarks?: ContributionReader<IdentityMark>;
  accessories?: ContributionReader<ComposerAccessory>;
  tools: ContributionReader<ComposerTool>;
  inline: ContributionReader<InlineRenderer>;
  completions?: ContributionReader<ComposerCompletion>;
  links?: ContributionReader<LinkRenderer>;
  linkPanels?: Pick<Panels, "resolve" | "subscribe"> | undefined;
  linkPreviews?: ContributionReader<LinkPreviewRenderer>;
  /** Plugin Settings cards by `plugin/card` key, for a link preview's setup card. */
  settings?: LinkPreviewSettings | undefined;
  codeBlocks?: ContributionReader<CodeBlockRenderer>;
  annotators?: ContributionReader<ComposerAnnotator>;
  sendGates?: ContributionReader<SendGate>;
  detailsPolicies?: ContributionReader<DetailsPolicy>;
  composerDefaults?: ContributionReader<ComposerDefault>;
}>;
/** Who a conversation's top-level composer starts addressed to, such as the
 * agent a channel is assigned to. While the composer holds nothing the viewer
 * typed, edited or attached, Buzz tags this recipient instead of the agents
 * the viewer's latest top-level message notified, and tags it again after a
 * send that left the next message addressed to no one. Until the viewer
 * changes the draft, the tag follows later answers, and is removed when no
 * default answers. A draft the viewer saved,
 * including one whose tag they removed, keeps its own recipients. Thread
 * replies, edits and composers whose page supplies its own default are
 * unaffected.
 *
 * Buzz asks defaults in contribution-key order; the first whose `recipient`
 * answers a key that can be tagged in that conversation wins. Any other
 * answer, or a throw, passes to the next. `recipient` must answer at once
 * from local state: Buzz asks on render. Call the listener given to
 * `subscribe` whenever an answer may have changed. */
export type ComposerDefault = Readonly<{
  id: string;
  recipient(channelId: string, session: RelaySession): string | undefined;
  subscribe(listener: () => void): () => void;
}>;
/** Decides whether a message a conversation composer is about to publish
 * goes out now. The host asks gates in contribution-key order, after the
 * composer's own prompts and uploads; the first gate that answers true or
 * `{ refuse }` with a non-blank reason decides. `hold` must answer at once:
 * true keeps the message, so the host clears the draft as sent and forgets
 * the message (save it first, then publish it later with `publish`).
 * `{ refuse }` sends nothing: the draft stays as it is and the composer shows
 * `refuse` as its send error. Any other answer, such as false, a blank
 * reason, a promise or a throw, passes to the next gate, and the host
 * publishes the message now when no gate decides. A message with a pasted
 * forward is never offered to gates: it publishes at once, and can't be
 * refused. Neither is a scheduled message or a scheduled edit: it doesn't go
 * out now, and a held message couldn't keep its send time. */
export type SendGate = Readonly<{
  id: string;
  hold(
    message: OutgoingMessage,
    session: RelaySession,
  ): boolean | Readonly<{ refuse: string }>;
}>;
export type { OutgoingMessage };
/** The kind of conversation a message shows in. */
export type ConversationKind = "solo" | "dm" | "channel";
/** Where a details message shows, for a `DetailsPolicy`. */
export type DetailsPolicyContext = Readonly<{
  /** A Solo chat, a DM or any other channel. */
  conversationKind: ConversationKind;
  /** Whether it is the last public message in this view, a channel's or a
   * thread's. In a thread without replies, that is the root. It is not the
   * latest details message. */
  isLatest: boolean;
}>;
/** Opens a details message in full where it first shows, instead of its
 * opening brief with Show more. Answer true to open it; any other answer,
 * including a throw, leaves it to the host and to other policies, and any one
 * policy that answers true opens it. Policies can only open: once one opens a
 * message, it stays open as newer messages arrive, until the reader folds it,
 * and the reader's own Show more or Show less always wins. Asked only in a
 * conversation's timeline or thread, never elsewhere a message shows, and on
 * renders until one opens it, so answer at once. The message is a frozen
 * copy. */
export type DetailsPolicy = Readonly<{
  id: string;
  title: string;
  opensByDefault(
    message: ChannelMessage,
    context: DetailsPolicyContext,
  ): true | undefined;
}>;

/** One document revision of the draft an annotator may mark: the projected text
 * completion providers observe, without the selection. `prose` lists its
 * ascending, disjoint runs of ordinary prose, outside code, links, chips, line
 * breaks and raw Markdown syntax. */
export type AnnotationObservation = Pick<
  ComposerObservation,
  "revision" | "text"
> &
  Readonly<{ prose: readonly InlineRange[] }>;
/** Text the person may put in place of an annotation's range. `label` names the
 * choice when the text alone would not, and is required for an empty `text`. */
export type ComposerReplacement = Readonly<{ text: string; label?: string }>;
/** A mark on UTF-16 `[start, end)` of the observed text, which must equal `text`
 * and lie within one prose run. `label` says what is wrong; `kind` announces a
 * spelling or grammar error rather than a general one. */
export type ComposerAnnotation = Readonly<{
  start: number;
  end: number;
  text: string;
  label: string;
  kind?: "spelling" | "grammar" | undefined;
  replacements?: readonly ComposerReplacement[] | undefined;
}>;
export type ComposerAnnotatorProps = CompletionContext &
  Readonly<{
    observation: AnnotationObservation;
    /** Shows annotations for this observation, replacing this annotator's
     * earlier ones. Returns false once the draft has changed or the annotator
     * retired; cleanup of the returned disposer withdraws them. */
    publish(annotations: readonly ComposerAnnotation[]): (() => void) | false;
  }>;
/** A headless component that marks ranges of the focused composer's prose. The
 * host draws the marks and replaces text only when the person picks a
 * replacement; scheduling and the annotations themselves are the plugin's. */
export type ComposerAnnotator = Readonly<{
  id: string;
  title: string;
  component: ComponentType<ComposerAnnotatorProps>;
}>;

/** Immutable host-issued evidence, scoped to one live editor observation. */
export type ComposerObservation = Readonly<{
  revision: number;
  text: string;
  start: number;
  end: number;
}>;
export type CompletionContext = Pick<
  ComposerToolProps,
  "session" | "scope" | "channelId" | "threadRootId" | "inviteAgents"
>;
export type CompletionQuery = Readonly<{
  start: number;
  end: number;
  query: string;
}>;
/** A name the provider cannot decide on yet. The host may hold it as a chip
 * with no recipient and ask `resolve` for the recipient the terminator would
 * have selected once the provider's evidence is complete; null returns the
 * name to prose. `resolve` is headless: the provider has unmounted by then. */
export type CompletionPending = Readonly<{
  name: string;
  resolve(signal: AbortSignal): Promise<CompletionResolution>;
}>;
/** The recipient; null for prose; or, when only longer known names kept the
 * name from selecting over the complete choice set, those names, each
 * resolvable under the same rule. The host may extend the chip over the words
 * typed after it when they complete one of them, and ask that one. */
export type CompletionResolution =
  | Readonly<{ pubkey: string; name: string }>
  | Readonly<{ continued: readonly CompletionPending[] }>
  | null;
export type CompletionEdit =
  | Readonly<{
      text: string;
      mention?: never;
      mentions?: never;
      pending?: never;
    }>
  | Readonly<{
      mention: Readonly<{ pubkey: string; name: string }>;
      text?: never;
      mentions?: never;
      pending?: never;
    }>
  | Readonly<{
      mentions: readonly Readonly<{ pubkey: string; name: string }>[];
      text?: never;
      mention?: never;
      pending?: never;
    }>
  /** Host-only: the terminator typed over an undecided name. Never a suggestion's edit. */
  | Readonly<{
      pending: CompletionPending;
      text?: never;
      mention?: never;
      mentions?: never;
    }>;
export type CompletionSuggestion = Readonly<{
  id: string;
  label: string;
  detail?: string;
  /** Decorative presentation only; the host owns option semantics and interaction. */
  preview?: import("react").ReactNode;
  /**
   * An agent, not a person. The host marks the name and announces "Agent" only
   * for its bundled people providers (mentions, channels); others are ignored.
   */
  agent?: boolean;
  edit: CompletionEdit;
  /** Keep an installed identity in place after eligibility is revoked. */
  disabled?: string | undefined;
  /** Final synchronous evidence check; false never falls through to sending. */
  canSelect?: ((key: string) => boolean) | undefined;
  /** Bundled providers only: called once after the host inserts this choice. */
  onSelect?: (() => void) | undefined;
}>;
export type CompletionResult = Readonly<{
  items: readonly CompletionSuggestion[];
  /** Provider-verified unique exact match across its uncapped candidate set. */
  spaceId?: string | undefined;
  /** No `spaceId` yet only because evidence is still arriving; the terminator
   * may hold the query as a pending mention instead of typing a literal. */
  spacePending?: CompletionPending | undefined;
  status?: string;
  /** Optional explicit recovery. A new query or disposal revokes this action. */
  retry?: () => void;
  /** Supplements only: something in the provider's whole source, not only its
   * shown rows, has or extends the typed name, or that source is still
   * loading. A terminator then never accepts the winner's exact match. */
  holdAutoSelect?: boolean;
}>;
export type ComposerCompletionProps = CompletionContext &
  Readonly<{
    observation: ComposerObservation;
    query: CompletionQuery;
    /** Publishes only for this query/lifetime; returns false after revocation.
     * Cleanup of the returned disposer withdraws that exact publication. */
    publish(result: CompletionResult): (() => void) | false;
  }>;
export type ComposerCompletion = Readonly<{
  id: string;
  title: string;
  order?: number;
  /** Typed keys that accept this provider's exact match (`spaceId`), as `:`
   * closes `:tada:`. Each is Space or one punctuation or symbol character, as
   * `KeyboardEvent.key` reports it; the host ignores any other entry. Absent,
   * Space alone; empty, none, so only Enter, Tab or a click picks a row. Shift
   * may type any of them; Alt (Option) may too when one is outside ASCII, as
   * curly quotes are. A supplement's end keys are ignored.
   *
   * What becomes of the key depends on the picked row's edit. After a
   * `mention` it takes the place of the space that follows the name, so
   * `@Ann,` keeps its comma. A `text` or `mentions` edit replaces the query,
   * followed by a space, and the key is dropped; when `:` picks a `text`
   * edit, it is typed before the swap so Undo brings back what was typed.
   * Inside Markdown code nothing is picked and the key is typed as usual. */
  endKeys?: readonly string[];
  /** How the host draws this provider's popup; absent, the plain list. Each
   * value means "draw like Buzz's own X picker", whatever the rows are. The
   * set is closed: a new look is a host change, and any other value is
   * ignored. `channel` does not include the prose-only `#` gating, so a
   * plugin's matcher must skip code and links itself. Only presentation: the
   * agent mark, identity marks and `group` headings stay with Buzz's own
   * providers. */
  style?: "emoji" | "mention" | "channel";
  /** Set only by `registerCompletionSupplement`; `registerCompletion` refuses
   * it. Adds rows beside the provider that owns the caret when this one's match
   * has the same `start`; never owns it, so never opens alone. Its rows sit
   * under a host-drawn `title`, sections in `order` then key. A supplement
   * that has published nothing holds nothing, so one whose source is still
   * loading publishes `holdAutoSelect: true` in its mount effect, for every
   * query. Its `spaceId`, `spacePending`, `agent` and `group` are ignored. */
  supplement?: true;
  /** Pure syntax matcher. Host prefers the closest trigger; order/key break ties. */
  match(
    observation: ComposerObservation,
    context: CompletionContext,
  ): CompletionQuery | null;
  component: ComponentType<ComposerCompletionProps>;
}>;

/** A conversation a page opens in a tab beside its own. `messageId` opens at
 * that message: in its thread when `threadId` is given, or else in the
 * conversation, or its thread if it is a reply or too old to find. Without
 * `messageId`, keyboard focus moves to the tab's composer once it is ready,
 * unless the user clicks or types first. With `threadId` and no `messageId`,
 * `unreadSince` is the thread's read time from before a page's own read as it
 * opens it, so the New messages divider goes above the replies after it. */
export type PageTabTarget = {
  channelId: string;
  threadId?: string;
  /** Invocation branch within threadId, for a page-owned conversation. */
  subthreadId?: string;
  messageId?: string;
  unreadSince?: number;
};
/** Optional `ConversationWorkspaceProps` a workspace provider renders. */
/** An aside's width in pixels. A later host may also accept an object form,
 * such as a share of a wide reader. */
export type WorkspaceAsideWidth = number;
export type WorkspaceSlots = Readonly<{
  body?: true;
  headerActions?: true;
  trailing?: true;
  aside?: true;
  replyHold?: true;
  composerDefault?: true;
  /** The workspace's `ref` takes a `ConversationWorkspaceHandle`. */
  openMessage?: true;
}>;
/** The ordinary Solo New chat editor in a plugin-owned page. */
export type NewChatProps = Readonly<{
  visit: PageNavigation;
  initialWorkspaceId?: string | undefined;
  initialAgentPubkey?: string | undefined;
  onCreated(result: {
    channelId: string;
    requestedWorkspaceId?: string | undefined;
  }): void;
}>;
/** A message a page shows from its workspace, as a conversation link names
 * it: `threadRootId` is a hint, and without it `messageId` reads as its
 * thread's root until the thread finds the real one. */
export type WorkspaceMessageTarget = {
  channelId: string;
  messageId: string;
  threadRootId?: string;
};
/** What a page can ask of its mounted workspace through `ref`. */
export type ConversationWorkspaceHandle = {
  /** Shows the message's thread where the viewer's thread setting puts
   * threads opened in the workspace: under Inline, in a sheet over the main
   * composer, which leaves the page as it was when it closes; otherwise, or
   * when a tab already shows the thread, in a side-pane tab. The thread may
   * belong to another conversation the viewer can read. False when the
   * workspace can't show it: unmounted, or the viewer can't read that
   * conversation. */
  openMessage(target: WorkspaceMessageTarget): boolean;
  /** Closes the workspace's inline thread sheet, if one is open, so a
   * control in it that moves the reader to the page underneath, such as a
   * card the page also shows, can reveal it. Unlike ✕, it leaves focus to
   * the page. Side-pane tabs stay. */
  closeMessage(): void;
  /** False requests the caller's full-page fallback (including Main placement). */
  openPanel?(target: string): boolean;
};
export const WORKSPACE_BODY_RECENT_ROWS = 8;

/** A page-owned conversation with the host's reader, composer, and side pane. */
export type ConversationWorkspaceProps = {
  /** Render only the reader and composer inside an existing panel. Omits
   * workspace controls, ref and body. An explicit message still opens in place. */
  embedded?: boolean;
  /** Replace the main history while retaining its composer. Up to eight
   * loaded rows (thread replies), oldest first. An explicit message takes priority. */
  body?: ((recent: readonly ChannelMessage[]) => ReactNode) | undefined;
  /** Set when `workspaceSlots.openMessage` is true; older hosts leave it
   * unset. */
  ref?: Ref<ConversationWorkspaceHandle> | undefined;
  id: string;
  session: RelaySession;
  scope: string;
  target: PageTabTarget;
  /** A fresh signal opens the main transcript at its latest message once.
   * Scope it to this opening. Omit it on history traversal. An aborted signal
   * is ignored, and an explicit target.messageId takes precedence. */
  latestRequest?: AbortSignal | undefined;
  label: string;
  /** Content at the start of history. It scrolls with the messages. */
  intro?: ReactNode;
  /** Controls in the main tab's toolbar, before the actions menu. */
  headerActions?: ReactNode;
  /** A card over the bottom of the main tab's history: the channel
   * timeline, or the replies when `target` names a thread, so the page
   * already knows which. At rest its first `restHeight` pixels show below
   * the latest message. Scrolling over the card grows it, then slides it
   * up; `expanded` is true once it has grown. `toggle()` grows it to near
   * the view's top, or back. Render the whole card at rest too: growing
   * scrolls it into view. */
  trailing?: {
    restHeight: number;
    content(state: { expanded: boolean; toggle(): void }): ReactNode;
  };
  /** Content beside the main tab's history. The host places it in a box of
   * `asideWidth` over the history's end edge, beside its scrollbar, from the
   * history's top to the reader's bottom; the history and composer keep to
   * the width beside it. When the reader would get too narrow, the aside
   * floats over the history and the composer's end instead, shown only
   * while open. The box draws nothing: the content draws its own card, sizes
   * to it, and scrolls itself when taller than the box.
   * Only the content takes pointer input, so the wheel beside or below it
   * scrolls the history. */
  aside?: ReactNode;
  /** The aside's width. Defaults to 320. */
  asideWidth?: WorkspaceAsideWidth;
  /** Whether the aside shows: docked by default, floating once opened. The
   * host closes a floating aside when the reader narrows to it, restores the
   * docked state when it widens again, and closes the overlay on Escape or a
   * press outside it, reporting each change. A page drives it from its own
   * control; without one, a floating aside stays closed. */
  asideOpen?: boolean;
  onAsideOpenChange?(open: boolean): void;
  /** Called with whether the aside floats, once the host first places it and
   * whenever it moves between docked and floating. */
  onAsideFloatingChange?(floating: boolean): void;
  /** Actions in the pane's menu and the main tab's context menu. */
  actions?: readonly { label: string; run(): void }[];
  /** Select this panel on entry. Closing it keeps the main conversation. */
  detail?: { target: string; rootId?: string };
  /** While true, the workspace shows as usual and its composers take typing,
   * but nothing in it sends: Send is disabled, and Enter, commands, edits and
   * queued follow-ups wait. Its messages offer no Send to channel, and its
   * composers publish no typing and take no files or voice notes. Set it while the page confirms `target`; set the
   * confirmed `target` in the same render that clears it. The main composer
   * keeps text typed while held for this `id` only, apart from any target's
   * draft. Clearing the hold adds that text to the confirmed target's draft,
   * after any saved text. Until then, no other `id` or conversation shows it.
   * Keep `id` the same through a hold and its release. */
  replyHold?: boolean;
  /** Who the workspace's main composer, in the thread or channel that
   * `target` names, starts addressed to: a pubkey, such as the agent working
   * on the page's subject. It is treated like a `ComposerDefault`, ahead of any
   * plugin's: the composer tags it while it holds nothing the viewer typed,
   * edited or attached, follows a changed value, and tags it again after a
   * send that addressed no one. A saved draft keeps its own recipients.
   * Conversations the workspace opens beside it, and the same thread shown
   * elsewhere, keep their usual seed. */
  composerDefault?: string | undefined;
};
/** `keep` opens a tab beside the others instead of in place of the last.
 * `markRead: false` keeps a conversation tab from marking what it shows read,
 * so the page decides; threads read as in Channels. */
export type PageTabOptions = { keep?: boolean; markRead?: boolean };
export type PageTabsProps = {
  /** Keys the page's tabs, which last as long as its community session. */
  id: string;
  session: RelaySession;
  scope: string;
  label: string;
  icon?: ReactNode;
  /** The page's own first tab. `open` shows a joined conversation in a host tab. */
  children(
    open: (target: PageTabTarget, options?: PageTabOptions) => boolean,
    close: (target: PageTabTarget) => boolean,
    isOpen: (target: PageTabTarget) => boolean,
  ): ReactNode;
  /** `false` keeps showing a tab out of its channel visit, so the page decides
   * what is read; tabs visit as Channels tabs do by default. */
  visits?: boolean | undefined;
  /** The page's visit. While given, the tab in view, a chat or thread the
   * viewer can read, is published as `conversationFocus` until the visit
   * ends or another page, Settings for one, covers it. Without it the tabs
   * publish nothing, as the host can't tell when the page leaves view. */
  navigation?: PageNavigation | undefined;
};
