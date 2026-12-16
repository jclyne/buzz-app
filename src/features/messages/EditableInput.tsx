import {
  controlCharacterText,
  isPlainCommandArrow,
  keyboardKey,
} from "../../shared/keyboard-key";
import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent,
  type RefObject,
  type HTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import {
  EditorState,
  Plugin,
  Selection,
  AllSelection,
  NodeSelection,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import { EditorView, Decoration, DecorationSet } from "prosemirror-view";
import {
  history,
  undo,
  redo,
  closeHistory,
  isHistoryTransaction,
} from "prosemirror-history";
import {
  toggleMark,
  joinBackward,
  joinForward,
  deleteSelection,
  selectAll,
  splitBlockKeepMarks,
  createParagraphNear,
  selectNodeBackward,
  selectNodeForward,
} from "prosemirror-commands";
import { sinkListItem, liftListItem } from "prosemirror-schema-list";
import {
  Fragment,
  Slice,
  type Node as EditorNode,
  type ResolvedPos,
} from "prosemirror-model";
import {
  composerSchema,
  readComposerDocument,
  projectComposerDocument,
  composerMarkdownContext,
  markdownRanges,
  composerResource,
  brokenResources,
  resourceBlockingMarks,
} from "./composer-document";
import { scanMarkdown } from "../relay/message-content";
import { pastedMentionRanges } from "./pasted-mentions";
import type {
  AnnotationObservation,
  ComposerResource,
} from "../conversation/contracts";
import {
  composerToken,
  composerTokenName,
  composerTokenText,
  type ComposerToken,
} from "./composer-token";
import { ComposerSkillChip } from "./ComposerSkillChip";
import { chipTextForms, messageTokenTags } from "./message-tokens";
import {
  activeBlockFormats,
  apply,
  toggleComposerBlock,
  composerBlockLineBreak,
  composerBlockPrefix,
  composerCodeBlockExit,
  composerCodeFence,
  composerFenceDelimiters,
  composerPrefixDelimiters,
  composerJoinBackward,
  composerJoinForward,
} from "./composer-blocks";
import { composerLinkLabel } from "./composer-link-label";
import {
  applyComposerInlineInput,
  composerInlineDelimiters,
} from "./composer-inline-input";
import {
  composerMarkdown,
  type ComposerMarkdownMode,
  plainChatLength,
} from "./composer-markdown";
import {
  applyDocumentImageInput,
  documentEditorDraft,
  documentEditorMarkdown,
  limitDocumentImageAtoms,
} from "./document-editor-markdown";
import { documentTaskControls } from "./document-task-item";
import {
  DOCUMENT_PROFILE,
  fitsDocumentRenderBudget,
} from "../markdown/document-profile";
import {
  MarkdownDocument,
  MarkdownImage,
  MarkdownTable,
  sharedComponents,
} from "../markdown/MarkdownDocument";
import { composerEmoticon } from "./composer-emoticons";
import { useEmoticonPreference } from "./emoticon-preference";
import {
  MARKDOWN_IMAGE_LIMIT,
  type MarkdownImageOptions,
} from "../markdown/image-options";
import { parseGfm } from "../markdown/parse-cache";
import {
  annotationAt,
  annotationPlugin,
  annotationRevision,
  proseSpans,
  replaceAnnotation,
  showAnnotations,
  shownAnnotations,
  type AnnotationMark,
} from "./composer-annotations";
import {
  buzzCopyDocument,
  externalLinkMarkdown,
  externalTableMarkdown,
  composerClipboard,
  hasProtectedClipboardMentions,
  identityLink,
  pastedFiles,
} from "./composer-clipboard";
import {
  mentionBoundary,
  mentionDraft,
  type MentionDraft,
  type MentionRecipient,
} from "./mention-draft";
import {
  inlineFormats,
  blockFormats,
  composerFormats,
  formatBindings,
  linkBindings,
  type ComposerFormat,
  type ComposerFormatBinding,
  type ComposerLinkEdit,
  type ComposerInputElement,
  type AnnotationMenuRequest,
} from "./composer-dom";
import { isApplePlatform } from "../shortcuts/format";
import { macWebKit, webKit } from "./mac-webkit";
import { useMessageAutocorrectPreference } from "./autocorrect-preference";
import { useMarkdownAsTypedPreference } from "./markdown-input-preference";
import { composerLinkUrl } from "./composer-link";
import { messageLinkParts } from "./message-link-parts";
import { updatePlainLinks, type PlainLink } from "./composer-link-edit";
import {
  InlineChip,
  InlineChipFrame,
} from "../../shared/design-system/ui/InlineChip";
import "prosemirror-view/style/prosemirror.css";
import styles from "./EditableInput.module.css";

export type EditorDecoration = {
  start: number;
  end: number;
  content: ReactNode;
  editAsText?: boolean;
};
/** Pastes from this length paint as text before their chips render. */
const deferredPasteLength = 1000;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** The visual direction each arrow key moves the caret. */
const arrowDirections: Partial<
  Record<string, "left" | "right" | "up" | "down">
> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};
/** An empty inline image, as ProseMirror's own separator, that gives the
 * browser a caret position before a token that starts a line. */
function lineStartSeparator() {
  const separator = document.createElement("img");
  separator.className = "ProseMirror-separator";
  separator.alt = "";
  return separator;
}
/** The source offsets of the line edges, between line breaks, around `offset`. */
function lineBounds(text: string, offset: number) {
  const end = text.indexOf("\n", offset);
  return {
    start: offset === 0 ? 0 : text.lastIndexOf("\n", offset - 1) + 1,
    end: end < 0 ? text.length : end,
  };
}
/** Moves the selection head to a document position, keeping the anchor when
 * extending, and scrolls it into view. */
function moveHead(editor: EditorView, head: number, extend: boolean) {
  const { tr, selection, doc } = editor.state;
  editor.dispatch(
    tr
      .setSelection(
        TextSelection.create(doc, extend ? selection.anchor : head, head),
      )
      .scrollIntoView(),
  );
}
/** Moves the head for plain or Shift Up and Down where the browser cannot. A
 * line that holds nothing but a token, or part of a wrapped one, offers no
 * caret position besides the token's edge, so native Up and Down stall there
 * in WebKit and jump to a document edge in Chromium, entering such a line and
 * leaving it alike. Such a line is entered at the token edge it holds, or
 * crossed to the far edge when it holds neither, and left for the position on
 * the neighbouring line nearest the caret's column. The token's client rects
 * give its lines, so a line scrolled out of the composer still counts.
 * A caret at a soft wrap is measured on the line it leaves: a move may go one
 * line too far but never stalls. Every other line move stays native, from a
 * DOM caret the browser can move. The Mac's emacs-style Ctrl+N and Ctrl+P
 * line moves stay native too, and can still stall on such a line: they are
 * rare in a composer and would need a platform key binding here. */
function crossTokenLine(
  editor: EditorView,
  tokens: ReadonlyMap<HTMLElement, { position(): number | undefined }>,
  key: string,
  event: Pick<
    globalThis.KeyboardEvent,
    "altKey" | "ctrlKey" | "metaKey" | "shiftKey"
  >,
) {
  const up = key === "ArrowUp";
  const extend = event.shiftKey;
  const { selection, doc } = editor.state;
  if (
    (!up && key !== "ArrowDown") ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    !(selection instanceof TextSelection) ||
    !tokens.size
  )
    return false;
  const origin = extend ? selection.head : up ? selection.from : selection.to;
  // A line break, a hard break or a typed newline, directly before `pos`.
  const broken = (pos: number) =>
    doc.textBetween(Math.max(pos - 1, 0), pos) === "\n";
  // Where a caret at `pos` is drawn. Side -1 measures the character before,
  // which keeps a token's end on the token's line, but past a line break that
  // is the break itself, drawn at the end of the line above. A textblock start
  // has nothing before it, and Chromium draws no rect before a leading newline.
  const at = (pos: number, side: -1 | 1) =>
    editor.coordsAtPos(
      pos,
      broken(pos) || !doc.resolve(pos).parentOffset ? 1 : side,
    );
  const caret = at(origin, up ? -1 : 1);
  const level = (line: { top: number; bottom: number }) =>
    (line.top + line.bottom) / 2;
  const holds = (line?: { top: number; bottom: number }, point = caret) =>
    !!line && line.top <= level(point) && level(point) <= line.bottom;
  // The position beside a token that is drawn on the neighbouring line when
  // the token starts or ends its own: past a line break, into the adjacent
  // textblock, or else the token edge.
  const outside = (pos: number, dir: -1 | 1) => {
    const $pos = doc.resolve(pos);
    if (!(dir < 0 ? $pos.nodeBefore : $pos.nodeAfter))
      return Selection.findFrom(doc.resolve(pos + dir), dir, true)?.head;
    const next = pos + dir;
    return broken(dir < 0 ? pos : next) ? next : pos;
  };
  // Stepping off a token keeps the caret's column, as a browser does between
  // lines: from `edge`, the near end of the neighbouring `line`, the position
  // on that line drawn nearest the caret. Landing at the near end instead adds
  // only the line break to a Shift selection, which looks like no move at all.
  // Positions are measured rather than hit-tested, so a line scrolled out of
  // the composer still counts. Each is measured where a caret there is drawn,
  // so a soft wrap belongs to the line after it. Only grapheme boundaries
  // count: a position inside an emoji is drawn at its glyph, and a Shift
  // selection ending there splits the character. Each inline leaf reads as a
  // newline, one character that nothing after it can join, so the text's
  // offsets are the textblock's positions and the edge after a token counts.
  const column = (
    edge: number | undefined,
    line?: { top: number; bottom: number },
  ) => {
    if (edge === undefined) return edge;
    const $edge = doc.resolve(edge);
    const { parent } = $edge;
    const text = parent.textBetween(0, parent.content.size, undefined, "\n");
    const positions = [...graphemes.segment(text), { index: text.length }]
      .map(({ index }) => $edge.start() + index)
      .filter((pos) => (up ? pos <= edge : pos >= edge));
    let head = edge;
    let gap = Number.POSITIVE_INFINITY;
    for (const pos of up ? positions.reverse() : positions) {
      const point = editor.coordsAtPos(pos, 1);
      if (!holds(line, point)) break;
      const distance = Math.abs(point.left - caret.left);
      if (distance < gap) [head, gap] = [pos, distance];
    }
    return head;
  };
  // A Shift press then settles the head by the selection it leaves. Toward
  // the anchor, it may reach the anchor but never pass it, and it collapses
  // there rather than leave a lone line break selected, which looks collapsed
  // and which typing would replace, joining two lines. Away from the anchor,
  // growing by a lone break onto a token's near edge looks like no move at
  // all, so it takes the token. Collapsing only applies toward the anchor: from
  // a collapsed caret, a lone break onto an empty line is the whole move, as
  // that line holds nothing else.
  const { anchor } = selection;
  const lone = (start: number, end: number) =>
    doc.textBetween(Math.min(start, end), Math.max(start, end), "\n") === "\n";
  const shifted = (head: number) => {
    if (up ? origin > anchor : origin < anchor)
      return (up ? head <= anchor : head >= anchor) || lone(anchor, head)
        ? anchor
        : head;
    const from = up ? head - 1 : head;
    const token = [...tokens.values()].some((host) => host.position() === from);
    return token && lone(origin, head) ? (up ? from : from + 1) : head;
  };
  for (const [element, host] of tokens) {
    const from = host.position();
    if (from === undefined) continue;
    const to = from + 1;
    // Bidi reordering can split a token into several rects on one line, as
    // WebKit reports them, so a rect on its predecessor's line is folded in.
    const rects = [...element.getClientRects()];
    const lines = rects.filter((rect, index) => !holds(rects[index - 1], rect));
    const last = lines.length - 1;
    const before = outside(from, -1);
    const after = outside(to, 1);
    const above = before === undefined ? undefined : at(before, -1);
    const below = after === undefined ? undefined : at(after, 1);
    for (const [index, line] of lines.entries()) {
      const alone =
        (index > 0 || !above || level(above) < line.top) &&
        (index < last || !below || level(below) > line.bottom);
      // WebKit's native move onto a line the token is split across can put
      // the caret inside the token, so such a line is entered here too. It is
      // left natively, which works from either edge. Text beside the token can
      // put `previous` on this very line, so a caret already on it is not
      // entering.
      const split = rects.filter((rect) => holds(line, rect)).length > 1;
      if (!alone && !split) continue;
      const previous = up
        ? (lines[index + 1] ?? below)
        : (lines[index - 1] ?? above);
      let head: number | undefined;
      // Entering: stop at the edge this line holds, or cross a middle line.
      if (holds(previous) && !holds(line))
        head = up ? (index === last ? to : from) : index === 0 ? from : to;
      // Leaving from the edge: cross the rest of the token, or step off it.
      else if (
        alone &&
        holds(line) &&
        ((index === 0 && origin === from) || (index === last && origin === to))
      )
        head = up
          ? index > 0
            ? from
            : column(before, above)
          : index < last
            ? to
            : column(after, below);
      if (head === undefined || (up ? head >= origin : head <= origin))
        continue;
      moveHead(editor, extend ? shifted(head) : head, extend);
      return true;
    }
  }
  // After a token, the DOM caret sits between its element and the text that
  // follows. Once WebKit, on any platform, has drawn the caret there beside a
  // wrapped token, Down stalls; from the text's start, the same position, it
  // moves. The step is harmless beside a token that does not wrap, so it is
  // not limited to wrapped ones. Up and Chromium need no help.
  const native = editor.dom.ownerDocument.getSelection();
  const next = native?.focusNode?.childNodes[native.focusOffset];
  const token = native?.focusNode?.childNodes[native.focusOffset - 1];
  if (
    !up &&
    webKit() &&
    native &&
    next?.nodeType === Node.TEXT_NODE &&
    token instanceof HTMLElement &&
    tokens.has(token)
  ) {
    if (native.isCollapsed) native.collapse(next, 0);
    else native.extend(next, 0);
  }
  return false;
}
type PendingChip = { id: string; name: string };
// Pending chip ids outlive an editor: a host keeps its resolvers across remounts.
let pendingChips = 0;
// Token hosts are keyed so one chip leaving keeps every later chip mounted.
let tokenHosts = 0;
export type EditableInputProps = Omit<
  HTMLAttributes<ComposerInputElement>,
  "onChange" | "onInput"
> & {
  ref: RefObject<ComposerInputElement | null>;
  value: string;
  disabled: boolean;
  placeholder: string;
  maxLength: number;
  /** One policy for wire output, editing budgets and both clipboard flavors. */
  markdownMode?: ComposerMarkdownMode;
  preservePlainTextLineBreaks?: boolean;
  onDraftChange(draft: MentionDraft): void;
  onFormatsChange(active: readonly ComposerFormat[]): void;
  onScrollCaret?(bottom: number): void;
  /** The composer owns draft content and lifecycle eligibility for empty-input shortcuts. */
  isEmptyForShortcuts?(): boolean;
  onEditLink?(edit: ComposerLinkEdit): void;
  /** A paste would exceed the serialized message budget; nothing was inserted. */
  onPasteTooLong?(): void;
  /** Handle semantic clipboard content only when prose paste permits it. */
  onSemanticPaste?(data: DataTransfer): boolean;
  /** Vet a pasted identity link as a notification recipient: the recipient under
   * its current name, or null to keep the display-only chip. */
  acceptRecipient?(pubkey: string): MentionRecipient | null;
  /** Register resolvers for plain handles held in the paste's own undo step. */
  onPastedMentions?: ((chips: readonly PendingChip[]) => void) | undefined;
  /** Draws a plugin's chip (`kind: "plugin"`); without it the host draws its label.
   * `remove` deletes this chip only, and returns false once it has left the draft. */
  renderChip?:
    | ((
        token: Extract<ComposerToken, { kind: "plugin" }>,
        returnCaret: () => boolean,
        remove: () => boolean,
      ) => ReactNode)
    | undefined;
  /** Right-click or Mod+. on a shown annotation. Without it, marks are inert. */
  onAnnotationMenu?: ((request: AnnotationMenuRequest) => void) | undefined;
};

const tableComponents: typeof sharedComponents = {
  ...sharedComponents,
  a: ({ children }) => children,
  table: (props) => (
    <MarkdownTable
      {...props}
      tabIndex={0}
      onKeyDown={(event) => {
        const table = event.currentTarget;
        if (
          table.scrollWidth <= table.clientWidth ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey
        )
          return;
        const direction =
          event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!direction) return;
        event.preventDefault();
        table.scrollLeft += (direction * table.clientWidth) / 4;
      }}
    />
  ),
};
const DocumentTable = memo(function DocumentTable({
  source,
  images,
  imageLimit,
}: {
  source: string;
  images: MarkdownImageOptions | undefined;
  imageLimit: number;
}) {
  return (
    <MarkdownDocument
      content={source}
      profile={DOCUMENT_PROFILE}
      components={tableComponents}
      capabilities={{ images }}
      imageLimit={imageLimit}
      scale="inherit"
    />
  );
});

/** ProseMirror owns editing and history. React renders noneditable content
 * and the surrounding composer. */
export function EditableInput({
  ref,
  draft,
  decorationsFor,
  value: _value,
  disabled,
  placeholder,
  maxLength,
  markdownMode = "chat",
  images,
  preservePlainTextLineBreaks = false,
  onDraftChange,
  onFormatsChange,
  onScrollCaret,
  isEmptyForShortcuts,
  onEditLink,
  onPasteTooLong,
  onSemanticPaste,
  acceptRecipient,
  onPastedMentions,
  onAnnotationMenu,
  renderChip,
  ...events
}: EditableInputProps & {
  draft: MentionDraft;
  images?: MarkdownImageOptions | undefined;
  decorationsFor(draft: MentionDraft): readonly EditorDecoration[];
}) {
  const serializeDraft =
    markdownMode === "document" ? documentEditorMarkdown : composerMarkdown;
  const mount = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const { enabled: autocorrect } = useMessageAutocorrectPreference();
  const { enabled: markdownAsTyped } = useMarkdownAsTypedPreference();
  const { enabled: emoticons } = useEmoticonPreference();
  const current = useRef({
    draft,
    decorationsFor,
    maxLength,
    markdownMode,
    images,
    preservePlainTextLineBreaks,
    serializeDraft,
    onDraftChange,
    onFormatsChange,
    onScrollCaret,
    isEmptyForShortcuts,
    onEditLink,
    onPasteTooLong,
    onSemanticPaste,
    acceptRecipient,
    onAnnotationMenu,
    onPastedMentions,
    disabled,
    placeholder,
    autocorrect,
    markdownAsTyped,
    emoticons,
  });
  current.current = {
    draft,
    decorationsFor,
    maxLength,
    markdownMode,
    images,
    preservePlainTextLineBreaks,
    serializeDraft,
    onDraftChange,
    onFormatsChange,
    onScrollCaret,
    isEmptyForShortcuts,
    onEditLink,
    onPasteTooLong,
    onSemanticPaste,
    acceptRecipient,
    onAnnotationMenu,
    onPastedMentions,
    disabled,
    placeholder,
    autocorrect,
    markdownAsTyped,
    emoticons,
  };
  const tokenClassName = styles.token ?? "";
  const tokenClass = useRef(tokenClassName);
  tokenClass.current = tokenClassName;
  const hosts = useRef(
    new Map<
      HTMLElement,
      {
        key: string;
        source: string;
        resource: ComposerResource | null;
        semantic: ComposerToken | null;
        pending: PendingChip | null;
        position(): number | undefined;
      }
    >(),
  );
  const [, refresh] = useState(0);
  const tableHosts = useRef(
    new Map<HTMLElement, { key: number; source: string }>(),
  );
  const imageHosts = useRef(
    new Map<HTMLElement, { key: number; node: EditorNode }>(),
  );
  const scrollAfterTokens = useRef(false);
  const composing = useRef(false);
  /** Pending-chip settles and extensions that landed during an IME
   * composition, applied when it ends. */
  const heldSettles = useRef<
    { apply(): boolean; resolve(applied: boolean): void }[]
  >([]);
  const pointing = useRef(false);
  const nativeEditing = useRef(false);
  const plain = useRef<PlainLink[]>([]);
  const locked = useRef(false);
  const emitted = useRef(draft);
  /** Opens the actions for the annotation at a document position, if any. */
  const openAnnotation = useRef<(position: number) => boolean>(undefined);
  const api = useRef<{
    sync(draft: MentionDraft, reset?: boolean): void;
    /** Applies the settles held through the composition that has just ended. */
    settleHeld(): void;
    /** Nests the caret's list item, or outdents it; false outside a list. */
    indent(outdent: boolean): boolean;
  } | null>(null);

  useLayoutEffect(() => {
    const root = mount.current;
    const document = root?.ownerDocument;
    if (!root || !document) return;
    // A drag that sweeps a selection across chips keeps their artwork; a
    // press on a chip's remove X is not a selection. Native, since a token's
    // portal is not a React child of the editor and its presses skip the
    // editor's React handlers.
    const select = (event: PointerEvent) => {
      if (!(event.target as Element | null)?.closest?.(".inline-chip-remove"))
        root.setAttribute("data-pointer-selecting", "");
    };
    const release = () => {
      pointing.current = false;
      root.removeAttribute("data-pointer-selecting");
    };
    root.addEventListener("pointerdown", select);
    document.addEventListener("pointerup", release);
    document.addEventListener("pointercancel", release);
    document.defaultView?.addEventListener("blur", release);
    return () => {
      release();
      root.removeEventListener("pointerdown", select);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", release);
      document.defaultView?.removeEventListener("blur", release);
    };
  }, []);

  // A selection keeps painting after focus leaves the editor or its window,
  // where :focus no longer matches. Selected tokens follow the selection.
  useLayoutEffect(() => {
    const root = mount.current;
    const document = root?.ownerDocument;
    if (!root || !document) return;
    const track = () => {
      const selection = document.getSelection();
      root.toggleAttribute(
        "data-selection-inside",
        !!selection?.rangeCount &&
          root.contains(selection.anchorNode) &&
          root.contains(selection.focusNode),
      );
    };
    document.addEventListener("selectionchange", track);
    return () => document.removeEventListener("selectionchange", track);
  }, []);

  const pendingDestroy = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (!mount.current) return;
    // React can replay this effect on the same node.
    pendingDestroy.current?.();
    const initial = readComposerDocument(
      current.current.draft,
      current.current.decorationsFor(current.current.draft),
      current.current.markdownMode,
    );
    let editor: EditorView;
    let released = false;
    // Retained by the pending token/history, including mixed inline marks.
    const pastedMentionFragments = new WeakMap<object, Fragment>();
    const literalMention = (token: EditorNode): EditorNode | Fragment => {
      const literal = pastedMentionFragments.get(token.attrs.pending);
      if (!literal) return composerSchema.text(token.attrs.source, token.marks);
      const originalMarks = literal.firstChild?.marks ?? [];
      const added = token.marks.filter((mark) => !mark.isInSet(originalMarks));
      const removed = originalMarks.filter(
        (mark) => !mark.isInSet(token.marks),
      );
      return Fragment.fromArray(
        literal.content.map((node) => {
          let marks = node.marks;
          for (const mark of removed) marks = mark.type.removeFromSet(marks);
          for (const mark of added) marks = mark.addToSet(marks);
          return node.mark(marks);
        }),
      );
    };
    const maxPendingPastedHandles = 128;
    let separateHistory = false;
    // A block's source, such as a table, pasted with no marks at all: the
    // caret's or a replaced selection's would wrap each line in delimiters.
    let pastingUnmarked = false;
    // WebKit saves the caret as a character count before a system text
    // replacement (smart quotes, autocorrect) and restores it by that count
    // afterwards. Beside an uneditable chip that restore can fail, and WebKit
    // falls back to one character past the replacement, so typing resumes
    // inside the corrected word ("I’ltakel"). The caret from
    // before the replacement, mapped through later edits, is put back before
    // the next key or at the end of the task, whichever comes first.
    let replacedCaret: number | undefined;
    const restoreReplacedCaret = () => {
      const head = replacedCaret;
      replacedCaret = undefined;
      if (head === undefined || released) return;
      const { selection, doc } = editor.state;
      if (
        !selection.empty ||
        selection.head === head ||
        head > doc.content.size
      )
        return;
      editor.dispatch(
        editor.state.tr.setSelection(TextSelection.create(doc, head)),
      );
    };
    const rememberReplacedCaret = (event: InputEvent) => {
      replacedCaret = undefined;
      const { selection } = editor.state;
      const [range] = event.getTargetRanges?.() ?? [];
      if (
        !selection.empty ||
        !range ||
        !editor.dom.contains(range.endContainer)
      )
        return;
      if (
        editor.posAtDOM(range.endContainer, range.endOffset) >= selection.head
      )
        return;
      replacedCaret = selection.head;
      setTimeout(restoreReplacedCaret);
    };
    // Mod+Shift+V (and Apple's ⌥⇧⌘V) pastes plain text verbatim. The native
    // command fires the paste event; the held chord, or the desktop menu's
    // `buzz:paste-plain` sent just before its command, marks it as raw.
    let plainPaste = false;
    const editable = () => !current.current.disabled && !locked.current;
    // A chat composer whose device keeps Markdown as typed is plain source: no
    // typed conversion and no formatting commands, as the toolbar is hidden.
    const markdownAsTyped = () =>
      current.current.markdownAsTyped &&
      current.current.markdownMode === "chat";
    // Selection events and completion read value/selection several times per
    // keystroke; projectComposerDocument memoizes per immutable document.
    const projection = () => projectComposerDocument(editor.state.doc);
    const isEmptyForShortcuts = () =>
      current.current.isEmptyForShortcuts?.() ?? false;
    const tokenViews = () => {
      if (!released) refresh((revision) => revision + 1);
    };
    const { markdown_table: table, paragraph } = composerSchema.nodes;
    const endsWithTable = (doc: EditorNode) => doc.lastChild?.type === table;
    const preserveTableSources = (tr: Transaction, overBudget = false) => {
      const roots = new Set<number>();
      for (const { from } of projectComposerDocument(tr.doc).tables) {
        const position = tr.doc.resolve(from);
        if (position.depth) roots.add(position.before(1));
        else if (overBudget) roots.add(from);
      }
      // Source fallback keeps the enclosing list/quote prefixes and matches
      // the editor's representation after a save and reload.
      for (const position of [...roots].reverse()) {
        const block = tr.doc.nodeAt(position);
        if (!block) continue;
        const source = documentEditorMarkdown(
          projectComposerDocument(composerSchema.nodes.doc.create(null, block))
            .draft,
        );
        const end = position + block.nodeSize;
        const { head } = tr.selection;
        tr.replaceWith(
          position,
          end,
          paragraph.create(null, composerSchema.text(source)),
        );
        if (head >= position && head <= end)
          tr.setSelection(
            TextSelection.create(tr.doc, position + 1 + source.length),
          );
      }
    };
    const tableTextSelection = () => {
      if (!tableHosts.current.size) return;
      const selection = editor.dom.ownerDocument.getSelection();
      if (!selection?.anchorNode || !selection.focusNode) return;
      for (const element of tableHosts.current.keys())
        if (
          element.contains(selection.anchorNode) &&
          element.contains(selection.focusNode)
        )
          return selection;
    };
    const copyTableText = (event: ClipboardEvent) => {
      const selection = tableTextSelection();
      if (!selection) return false;
      if (!selection.isCollapsed)
        event.clipboardData?.setData("text/plain", selection.toString());
      event.preventDefault();
      return true;
    };
    const selectAdjacentTable = (backward: boolean) => {
      if (!projection().tables.length) return false;
      let selected = false;
      (backward ? selectNodeBackward : selectNodeForward)(
        editor.state,
        (tr) => {
          if (
            tr.selection instanceof NodeSelection &&
            tr.selection.node.type === table
          ) {
            selected = true;
            editor.dispatch(tr);
          }
        },
      );
      return selected;
    };
    let formats: string | undefined;
    const selected = () => {
      const { from, to, empty, $from } = editor.state.selection;
      const active = inlineFormats
        .filter(({ mark }) => {
          const type = composerSchema.marks[mark];
          let present = empty
            ? !!type.isInSet(editor.state.storedMarks ?? $from.marks())
            : true;
          if (!empty)
            editor.state.doc.nodesBetween(from, to, (node) => {
              if (node.isInline && !type.isInSet(node.marks)) present = false;
            });
          return present;
        })
        .map(({ mark }) => mark);
      const next = [...active, ...activeBlockFormats(editor.state)];
      // Every transaction lands here; an unchanged toolbar state must not
      // re-render the whole composer once more per keystroke.
      if (next.join() !== formats) {
        formats = next.join();
        current.current.onFormatsChange(next);
      }
      editor.dom.dispatchEvent(new Event("select"));
    };
    // A long paste paints as text first; its chips follow after that paint, so
    // building every chip's artwork never delays the pasted text appearing.
    // Until then no pass adopts chips inside the pasted text, so none enters
    // a history event; the reconcile that adopts them stays out of history.
    // Input and history commands adopt them first: a history step inside the
    // unconverted text would lose its inverse positions to the conversion.
    let pendingTokens: { from: number; to: number }[] = [];
    const mapPending = (mapping: Transaction["mapping"]) => {
      pendingTokens = pendingTokens
        .map(({ from, to }) => ({
          from: mapping.map(from, 1),
          to: mapping.map(to, -1),
        }))
        .filter(({ from, to }) => from < to);
    };
    const flushTokens = () => {
      if (released || editor.composing || !pendingTokens.length) return;
      pendingTokens = [];
      const tr = editor.state.tr
        .setMeta("composer-decorations", true)
        .setMeta("addToHistory", false);
      editor.dispatch(editor.hasFocus() ? tr.scrollIntoView() : tr);
    };
    /** The editor's own length rule: what a command checks before it
     * reports success is what the transaction filter enforces. */
    const fits = (doc: EditorNode) => {
      const { markdownMode, maxLength, serializeDraft } = current.current;
      const length = markdownMode === "chat" ? plainChatLength(doc) : undefined;
      return (
        (length ?? serializeDraft(projectComposerDocument(doc).draft).length) <=
        maxLength
      );
    };
    const normalize = new Plugin({
      filterTransaction(tr) {
        return !tr.docChanged || fits(tr.doc);
      },
      appendTransaction(transactions, old, state) {
        for (const tr of transactions) {
          mapPending(tr.mapping);
          const pasted = tr.getMeta("composer-defer-tokens");
          if (!pasted) continue;
          if (!pendingTokens.length)
            requestAnimationFrame(() => setTimeout(flushTokens));
          pendingTokens.push(pasted);
        }
        if (
          !transactions.some(
            (tr) => tr.docChanged || tr.getMeta("composer-decorations"),
          ) ||
          transactions.some((tr) => tr.getMeta("composer-normalized"))
        )
          return;
        const before = projectComposerDocument(old.doc);
        const next = projectComposerDocument(state.doc);
        plain.current = updatePlainLinks(
          before.draft.text,
          next.draft.text,
          before.tokens.filter((token) => token.editAsText),
          plain.current,
          transactions
            .find((tr) => tr.getMeta("composer-edit"))
            ?.getMeta("composer-edit"),
        );
        const deferred = pendingTokens.map(({ from, to }) => ({
          start: next.source(from),
          end: next.source(to),
        }));
        const safe = mentionDraft(next.draft);
        const decorations = current.current
          .decorationsFor(safe)
          .filter((item) => {
            // A decoration never adopts a semantic chip.
            if (
              next.tokens.some(
                (token) =>
                  token.node.attrs.semantic &&
                  item.start < token.end &&
                  item.end > token.start,
              )
            )
              return false;
            const from = next.position(item.start),
              to = next.position(item.end, -1);
            if (
              next.blocks.some(
                (block) => block.code && from >= block.from && to <= block.to,
              )
            )
              return false;
            return (
              (safe.recipients.some(
                (recipient) =>
                  recipient.start === item.start && recipient.end === item.end,
              ) ||
                !state.doc.rangeHasMark(
                  from,
                  to,
                  composerSchema.marks.literal,
                )) &&
              !state.doc.rangeHasMark(from, to, composerSchema.marks.code) &&
              !state.doc.rangeHasMark(from, to, composerSchema.marks.link) &&
              !plain.current.some(
                (range) => item.start < range.end && item.end > range.start,
              )
            );
          });
        const tr = state.tr;
        // Only adopt newly recognized tokens. Never rebuild editable text from
        // Markdown here: that would discard stored marks/whitespace on each key.
        // A restored presentation token takes its renderer's editing mode.
        for (const item of [...decorations].reverse()) {
          const existing = next.tokens.find(
            (token) => token.start === item.start && token.end === item.end,
          );
          if (existing) {
            const { attrs } = existing.node;
            if (
              attrs.editAsText !== !!item.editAsText &&
              !attrs.recipient &&
              !attrs.resource &&
              !attrs.semantic &&
              !attrs.pending
            )
              tr.setNodeAttribute(
                existing.from,
                "editAsText",
                !!item.editAsText,
              );
            continue;
          }
          const from = next.position(item.start),
            to = next.position(item.end, -1);
          if (next.source(from) !== item.start || next.source(to) !== item.end)
            continue;
          if (
            deferred.some(
              (range) => item.start >= range.start && item.end <= range.end,
            )
          )
            continue;
          tr.replaceWith(
            from,
            to,
            composerSchema.nodes.token.create(
              {
                source: safe.text.slice(item.start, item.end),
                editAsText: !!item.editAsText,
                recipient:
                  safe.recipients.find(
                    (recipient) =>
                      recipient.start === item.start &&
                      recipient.end === item.end,
                  ) ?? null,
              },
              null,
              state.doc.resolve(from).marks(),
            ),
          );
        }
        // Keep semantic recipient/resource/pending-mention atoms, but demote
        // presentation-only tokens when their renderer disappears so the source
        // is editable again. Mention-boundary edits also remove invalidated
        // recipient provenance, and return a pending mention to its typed query.
        for (const token of next.tokens) {
          if (
            token.node.attrs.recipient
              ? safe.recipients.some(
                  (item) =>
                    item.start === token.start && item.end === token.end,
                )
              : token.node.attrs.semantic ||
                token.node.attrs.resource ||
                (token.node.attrs.pending &&
                  mentionBoundary(next.draft.text, token.end)) ||
                decorations.some(
                  // A larger decoration has already adopted any tokens inside it.
                  (item) => item.start <= token.start && item.end >= token.end,
                )
          )
            continue;
          const from = tr.mapping.map(token.from),
            to = tr.mapping.map(token.to);
          tr.replaceWith(from, to, literalMention(token.node));
        }
        // Adjacent edits (a leading `!`, surrounding backticks) can change what
        // a resource sends. Demote it to that text, in the same history event.
        for (const token of brokenResources(tr.doc).reverse())
          tr.replaceWith(
            token.from,
            token.to,
            composerSchema.text(token.node.attrs.source, token.node.marks),
          );
        // Joins and HTML paste can bring hard breaks into single-line headings.
        // Keep the first line as a heading and the rest as a paragraph.
        if (current.current.markdownMode === "document") {
          const { heading, hard_break } = composerSchema.nodes;
          const splits: number[] = [];
          tr.doc.descendants((node, pos) => {
            if (!node.isTextblock) return;
            if (node.type === heading && node.attrs.level > 2) {
              let split: number | undefined;
              node.forEach((child, offset) => {
                if (split === undefined && child.type === hard_break)
                  split = pos + 1 + offset;
              });
              if (split !== undefined) splits.push(split);
            }
            return false;
          });
          for (const split of splits.reverse()) {
            tr.delete(split, split + 1);
            tr.split(split, 1, [{ type: paragraph }]);
          }
        }
        if (endsWithTable(tr.doc)) {
          tr.insert(tr.doc.content.size, paragraph.create());
          if (
            tr.selection instanceof NodeSelection &&
            tr.selection.node.type === table
          )
            tr.setSelection(Selection.atEnd(tr.doc));
        }
        if (!tr.docChanged) return;
        // ProseMirror never passes a plugin its own appended transaction.
        mapPending(tr.mapping);
        if (state.storedMarks) tr.setStoredMarks(state.storedMarks);
        return tr.setMeta("composer-normalized", true);
      },
      props: {
        decorations(state) {
          const { from, to } = state.selection;
          const ranges: Decoration[] = [];
          const first = state.doc.firstChild;
          if (
            state.doc.childCount === 1 &&
            first?.type === composerSchema.nodes.paragraph &&
            first.content.size === 0
          ) {
            ranges.push(
              Decoration.node(0, first.nodeSize, {
                "data-placeholder": current.current.placeholder,
              }),
            );
          }
          state.doc.descendants((node, pos, parent, index) => {
            if (node.type.name !== "token") return;
            if (from < to && from <= pos && to >= pos + node.nodeSize)
              ranges.push(
                Decoration.node(pos, pos + node.nodeSize, {
                  "data-editor-selected": "",
                }),
              );
            // Browsers have no caret position between a line break and an
            // uneditable node: a caret before a token that starts a line is
            // drawn and typed into on the line above in WebKit, and after the
            // token in Chromium. ProseMirror gives a token that ends a line
            // the same separator.
            const before = index > 0 ? parent?.child(index - 1) : undefined;
            if (
              before?.type === composerSchema.nodes.hard_break ||
              before?.text?.endsWith("\n")
            )
              ranges.push(
                Decoration.widget(pos, lineStartSeparator, {
                  side: -1,
                  key: "line-start-separator",
                }),
              );
          });
          return DecorationSet.create(state.doc, ranges);
        },
      },
    });
    let observed: { doc: EditorNode; value: AnnotationObservation } | undefined;
    const annotations = annotationPlugin(
      styles.annotation ?? "",
      () => composing.current || !!editor?.composing,
    );
    const state = (doc = initial) => {
      if (endsWithTable(doc))
        doc = doc.copy(doc.content.addToEnd(paragraph.create()));
      const selection =
        doc.firstChild?.type === table
          ? Selection.findFrom(doc.resolve(0), 1, true)
          : null;
      return EditorState.create({
        doc,
        ...(selection ? { selection } : {}),
        plugins: [
          history(),
          normalize,
          annotations,
          ...(current.current.markdownMode === "document"
            ? [documentTaskControls]
            : []),
        ],
      });
    };
    const setRange = (start: number, end: number, direction?: string) => {
      replacedCaret = undefined;
      openTokens(start, end);
      // A plugin can restore an exact saved source range inside a table. Open
      // just that table as source, just as openTokens opens an indivisible chip.
      const inside = projection().tables.filter(
        (table) =>
          (start > table.start && start < table.end) ||
          (end > table.start && end < table.end),
      );
      if (inside.length) {
        const tr = editor.state.tr;
        const trailing = tr.doc.lastChild;
        const last = inside.at(-1);
        if (
          tr.doc.childCount > 1 &&
          trailing?.type === paragraph &&
          !trailing.content.size &&
          last?.to === tr.doc.content.size - trailing.nodeSize
        )
          tr.delete(last.to, tr.doc.content.size);
        for (const { from, to, node } of inside.reverse())
          tr.replaceWith(
            from,
            to,
            paragraph.create(null, composerSchema.text(node.attrs.source)),
          );
        editor.dispatch(tr.setMeta("addToHistory", false));
      }
      const source = projection();
      const first = source.position(start),
        last = source.position(end, -1);
      const doc = editor.state.doc;
      const selectedTable = source.tables.find(
        (item) => item.start === start && item.end === end,
      );
      const selection = selectedTable
        ? NodeSelection.create(doc, selectedTable.from)
        : start === 0 &&
            end === source.draft.text.length &&
            doc.firstChild?.type === table
          ? new AllSelection(doc)
          : TextSelection.create(
              doc,
              direction === "backward" ? last : first,
              direction === "backward" ? first : last,
            );
      editor.dispatch(closeHistory(editor.state.tr).setSelection(selection));
    };
    const openTokens = (start: number, end: number) => {
      const source = projection();
      const inside = source.tokens.filter(
        (token) =>
          (start > token.start && start < token.end) ||
          (end > token.start && end < token.end),
      );
      if (!inside.length) return;
      const tr = editor.state.tr;
      for (const token of inside.reverse()) {
        plain.current.push({ start: token.start, end: token.end });
        tr.replaceWith(
          token.from,
          token.to,
          composerSchema.text(
            token.node.attrs.source,
            token.node.attrs.recipient
              ? [
                  ...token.node.marks,
                  composerSchema.marks.recipient.create(
                    token.node.attrs.recipient,
                  ),
                ]
              : token.node.marks,
          ),
        );
      }
      editor.dispatch(
        tr.setMeta("composer-normalized", true).setMeta("addToHistory", false),
      );
    };
    const insert = (
      text: string,
      recipient?: MentionRecipient | readonly MentionRecipient[],
      range?: { start: number; end: number },
      terminator?: string,
      focus = true,
      onTooLong?: () => void,
    ) => {
      if (!editable() || composing.current || editor.composing) return false;
      flushTokens();
      // The key that ended a name follows its mention in place of the space;
      // only text records its terminator before converting.
      const after = (recipient && terminator) || " ";
      if (recipient) terminator = undefined;
      if (terminator) {
        const source = projection();
        if (
          !range ||
          !editor.state.selection.empty ||
          source.source(editor.state.selection.from) !== range.end
        )
          return false;
        // Like inline input rules, keep the typed source as the undo target.
        const typed = editor.state.tr.insertText(terminator);
        if (
          current.current.serializeDraft(
            projectComposerDocument(typed.doc).draft,
          ).length > current.current.maxLength
        )
          return false;
        const previous = editor.state;
        editor.dispatch(typed);
        if (editor.state === previous) return false;
        range = { start: range.start, end: range.end + terminator.length };
        openTokens(range.start, range.end);
      } else if (range && focus) setRange(range.start, range.end);
      const source = projection();
      // Do not select the shortcode in a separate transaction: undo must retain
      // the collapsed caret following the colon, not the replacement range.
      const from = range
        ? source.position(range.start)
        : editor.state.selection.from;
      const to = range
        ? source.position(range.end, -1)
        : editor.state.selection.to;
      const $from = editor.state.doc.resolve(from);
      const marks = pastingUnmarked
        ? []
        : $from.parent.type
            .allowedMarks(editor.state.storedMarks ?? $from.marks())
            .filter((mark) => mark.type !== composerSchema.marks.recipient);
      text = text.replace(/\r\n?/g, "\n");
      const tr = closeHistory(editor.state.tr);
      if (recipient) {
        const recipients: readonly MentionRecipient[] = Array.isArray(recipient)
          ? recipient
          : [recipient as MentionRecipient];
        tr.replaceWith(
          from,
          to,
          Fragment.fromArray(
            recipients.flatMap((person) => [
              $from.parent.type.spec.code
                ? composerSchema.text(`@${person.name}`, [
                    composerSchema.marks.recipient.create(person),
                  ])
                : composerSchema.nodes.token.create(
                    {
                      source: `@${person.name}`,
                      recipient: person,
                      editAsText: false,
                    },
                    null,
                    // A mention typed inside a link splits it, never joins it.
                    marks.filter(
                      (mark) =>
                        mark.type !== composerSchema.marks.link &&
                        mark.type !== composerSchema.marks.literal,
                    ),
                  ),
              composerSchema.text(after, marks),
            ]),
          ),
        );
      } else if (text)
        tr.replaceWith(from, to, composerSchema.text(text, marks));
      else tr.delete(from, to);
      tr.setSelection(
        focus || !source.draft.text
          ? Selection.near(tr.doc.resolve(tr.mapping.map(to, 1)), -1)
          : editor.state.selection.map(tr.doc, tr.mapping),
      );
      if (
        Array.isArray(recipient) &&
        projectComposerDocument(tr.doc).draft.recipients.length > 32
      )
        return false;
      if (
        text &&
        composerSchema.marks.code.isInSet(editor.state.storedMarks ?? [])
      )
        tr.setStoredMarks(marks);
      if (
        current.current.serializeDraft(projectComposerDocument(tr.doc).draft)
          .length > current.current.maxLength
      ) {
        onTooLong?.();
        // The typed colon landed even if conversion cannot.
        return terminator ? "typed" : false;
      }
      // Only pastes report overlong text. Pasted identity links become
      // recipients at once, so they need their chips in this transaction.
      if (
        onTooLong &&
        text.length >= deferredPasteLength &&
        !text.includes("nostr:")
      )
        tr.setMeta("composer-defer-tokens", { from, to: from + text.length });
      const unconverted = editor.state;
      editor.dispatch(focus ? tr.scrollIntoView() : tr);
      if (terminator && editor.state !== unconverted) separateHistory = true;
      if (focus) editor.focus();
      return true;
    };
    const insertPastedText = (
      text: string,
      onTooLong: (() => void) | undefined = current.current.onPasteTooLong,
    ) => insert(text, undefined, undefined, undefined, true, onTooLong);
    const pasteUnmarked = (paste: () => boolean) => {
      pastingUnmarked = true;
      try {
        return paste();
      } finally {
        pastingUnmarked = false;
      }
    };
    /** Without formatting, this app's copy pastes as its Markdown source. Its
     * identity links stay source, so they become recipients as typed ones do. */
    const flattenedSource = (copy: EditorNode) => {
      const markdown = composerMarkdown(projectComposerDocument(copy).draft, {
        authored: true,
      });
      const single =
        copy.childCount === 1 &&
        copy.firstChild?.type === composerSchema.nodes.paragraph;
      return single || !markdown ? markdown : ownBlockSource(markdown);
    };
    /** A blank line keeps neighbouring text out of a pasted block's source: a
     * lazy line would join a quote, list or table, and some lists cannot
     * interrupt prose. */
    const ownBlockSource = (markdown: string) => {
      const source = projection();
      const { from, to } = editor.state.selection;
      const before = source.draft.text.slice(0, source.source(from));
      const after = source.draft.text.slice(source.source(to));
      const gap = (text: string, edge: RegExp) =>
        /[^\n]/.test(text)
          ? "\n".repeat(Math.max(0, 2 - (edge.exec(text)?.[0].length ?? 0)))
          : "";
      return `${gap(before, /\n*$/)}${markdown}${gap(after, /^\n*/)}`;
    };
    /** Paste this app's own copied blocks and marks as the nodes they are. One
     * paragraph joins the caret's line; anything else lands as sibling blocks,
     * splitting the caret's paragraph rather than merging into its text. The
     * caret then ends inside the last pasted block, as ProseMirror leaves it,
     * so Enter continues a pasted list or quote; that is deliberate. Returns
     * the range the paste occupies, which can start after the caret's text. */
    const insertDocument = (
      doc: EditorNode,
      onTooLong: (() => void) | undefined = current.current.onPasteTooLong,
    ) => {
      if (!editable() || composing.current || editor.composing) return null;
      const { nodes } = composerSchema;
      const single = doc.childCount === 1 ? doc.firstChild : null;
      const tr = closeHistory(editor.state.tr);
      let from = tr.selection.from;
      if (single?.type === nodes.paragraph)
        tr.replaceSelection(new Slice(single.content, 0, 0));
      else {
        // Delete first so a selection from an item's start is placed like a
        // caret there, and a fully selected item text like an empty item.
        tr.deleteSelection();
        const { $from } = tr.selection;
        const item = $from.node(-1);
        const list =
          item.type === nodes.list_item && single?.type === $from.node(-2).type
            ? single
            : null;
        const blank = $from.parent.content.size === 0;
        if (
          $from.parentOffset === 0 &&
          $from.index(-1) === 0 &&
          item.type === nodes.list_item &&
          (list || !blank)
        ) {
          // A list item is `paragraph block*`, so no block can precede its
          // first paragraph; ProseMirror would close that paragraph empty,
          // which sends as an empty `- ` item. A pasted list of this list's
          // kind has its items join before the item instead, or take a blank
          // item's place; any other block, including a list of the other kind,
          // which keeps its own numbering, follows the item's paragraph.
          from = list ? $from.before(-1) : $from.after();
          const to =
            list && blank && item.childCount === 1 ? $from.after(-1) : from;
          const content = list ? list.content : doc.content;
          tr.replaceWith(from, to, content);
          tr.setSelection(
            Selection.near(tr.doc.resolve(from + content.size), -1),
          );
        } else {
          // A blank item that no same-kind list replaces leaves its list
          // first, as Enter there does, until its empty paragraph is no item's
          // first; a lift can move the following items under it, and they
          // leave with it. ProseMirror would otherwise keep the empty
          // paragraph beside the paste, which sends as an empty `- `.
          const blankItem = ($pos: ResolvedPos) =>
            $pos.parent.content.size === 0 &&
            $pos.node(-1).type === nodes.list_item &&
            $pos.index(-1) === 0;
          while (blankItem(tr.selection.$from)) {
            if (!apply(tr, liftListItem(nodes.list_item))) break;
          }
          from = tr.selection.from;
          tr.replaceSelection(new Slice(doc.content, 0, 0));
        }
      }
      const projected = projectComposerDocument(tr.doc);
      const markdown = current.current.serializeDraft(projected.draft);
      if (markdown.length > current.current.maxLength) {
        onTooLong?.();
        return null;
      }
      if (
        projected.tables.length &&
        !fitsDocumentRenderBudget(
          markdown,
          undefined,
          current.current.markdownMode === "document"
            ? current.current.maxLength
            : undefined,
        )
      )
        preserveTableSources(tr, true);
      editor.dispatch(tr.scrollIntoView());
      editor.focus();
      return { from, to: editor.state.selection.to };
    };
    /** Quote copied timeline content with its source links after the draft,
     * wherever its caret is, and leave a blank line for the reply.
     * A blank last paragraph, such as an empty draft's, gives way to the quote.
     * Quoted identity links stay references: unlike a paste, quoting someone
     * never notifies them. */
    const insertQuote = (html: string, sourceLinks: readonly string[] = []) => {
      if (!editable() || composing.current || editor.composing) return false;
      const copy = buzzCopyDocument(html);
      if (!copy?.textContent.trim()) return false;
      const { nodes } = composerSchema;
      const tr = closeHistory(editor.state.tr);
      const end = tr.doc.content.size;
      const last = tr.doc.lastChild;
      const from =
        last?.type === nodes.paragraph && !last.content.size
          ? end - last.nodeSize
          : end;
      const previous = tr.doc.resolve(from).nodeBefore;
      tr.replaceWith(from, end, [
        ...(sourceLinks.length &&
        previous?.type === nodes.paragraph &&
        previous.content.size
          ? [nodes.paragraph.create()]
          : []),
        ...sourceLinks.map((link) =>
          nodes.paragraph.create(null, composerSchema.text(`From ${link}:`)),
        ),
        nodes.blockquote.create(null, copy.content),
        ...(sourceLinks.length ? [nodes.paragraph.create()] : []),
        nodes.paragraph.create(),
      ]);
      tr.setSelection(Selection.atEnd(tr.doc));
      if (
        composerMarkdown(projectComposerDocument(tr.doc).draft).length >
        current.current.maxLength
      ) {
        current.current.onPasteTooLong?.();
        return false;
      }
      const before = editor.state;
      editor.dispatch(tr.scrollIntoView());
      if (editor.state === before) return false;
      // The reply typed below the quote is its own undo step.
      separateHistory = true;
      editor.focus();
      return true;
    };
    /** Deletes each mention of a matching recipient with one space after it,
     * last first so earlier positions hold. */
    const deleteMentions = (
      tr: Transaction,
      source: ReturnType<typeof projection>,
      remove: (pubkey: string) => boolean,
    ) => {
      for (const person of [...source.draft.recipients].reverse()) {
        if (!remove(person.pubkey)) continue;
        const end =
          person.end + (source.draft.text[person.end] === " " ? 1 : 0);
        tr.delete(source.position(person.start), source.position(end, -1));
      }
    };
    /** Applies a change to the draft's mentions, opened with closeHistory,
     * as one undo step: the caret and stored marks carry over, and typing
     * right after is a step of its own, as after a quote. */
    const commitMentions = (tr: Transaction) => {
      tr.setSelection(editor.state.selection.map(tr.doc, tr.mapping));
      if (editor.state.storedMarks)
        tr.setStoredMarks(
          tr.selection.$from.parent.type.allowedMarks(editor.state.storedMarks),
        );
      const before = editor.state;
      editor.dispatch(tr);
      if (editor.state === before) return false;
      separateHistory = true;
      return true;
    };
    /** The chip's X: the mention leaves the draft, not just its tag. */
    const removeRecipient = (pubkey: string) => {
      if (!editable() || composing.current || editor.composing) return;
      const tr = closeHistory(editor.state.tr);
      deleteMentions(tr, projection(), (key) => key === pubkey);
      if (tr.docChanged) commitMentions(tr);
    };
    const replaceRecipients = (recipients: readonly MentionRecipient[]) => {
      if (!editable() || composing.current || editor.composing) return false;
      const source = projection();
      const existing = new Set(
        source.draft.recipients.map((person) => person.pubkey),
      );
      const requested = new Set(recipients.map((person) => person.pubkey));
      if (
        existing.size === requested.size &&
        [...existing].every((key) => requested.has(key))
      )
        return true;
      const added = recipients.filter((person) => !existing.has(person.pubkey));
      const tr = closeHistory(editor.state.tr);
      deleteMentions(tr, source, (pubkey) => !requested.has(pubkey));
      if (added.length) {
        const at = Selection.atStart(tr.doc).from;
        const code = tr.doc.resolve(at).parent.type.spec.code;
        tr.insert(
          at,
          Fragment.fromArray(
            added.flatMap((person) => [
              code
                ? composerSchema.text(`@${person.name}`, [
                    composerSchema.marks.recipient.create(person),
                  ])
                : composerSchema.nodes.token.create({
                    source: `@${person.name}`,
                    recipient: person,
                    editAsText: false,
                  }),
              composerSchema.text(" "),
            ]),
          ),
        );
      }
      const next = projectComposerDocument(tr.doc).draft;
      if (
        next.recipients.length > 32 ||
        current.current.serializeDraft(next).length > current.current.maxLength
      )
        return false;
      return commitMentions(tr);
    };
    /** The typed `@name` becomes one atom the host resolves later: one undo
     * step, like a selected mention, and the caret moves past the key that
     * ended it. */
    const insertPendingMention = (
      name: string,
      range: { start: number; end: number },
      terminator = " ",
    ): string | false => {
      if (!editable() || composing.current || editor.composing) return false;
      const source = projection();
      const from = source.position(range.start),
        to = source.position(range.end, -1);
      const $from = editor.state.doc.resolve(from);
      if (
        !editor.state.selection.empty ||
        source.source(editor.state.selection.from) !== range.end ||
        source.draft.text.slice(range.start, range.end) !== `@${name}` ||
        $from.parent.type.spec.code
      )
        return false;
      const marks = $from.parent.type
        .allowedMarks(editor.state.storedMarks ?? $from.marks())
        .filter((mark) => mark.type !== composerSchema.marks.recipient);
      const id = `pending-${++pendingChips}`;
      const tr = closeHistory(editor.state.tr).replaceWith(
        from,
        to,
        Fragment.fromArray([
          composerSchema.nodes.token.create(
            { source: `@${name}`, pending: { id, name }, editAsText: false },
            null,
            // Like a chosen mention, a typed one splits a link, never joins it.
            marks.filter(
              (mark) =>
                mark.type !== composerSchema.marks.link &&
                mark.type !== composerSchema.marks.literal,
            ),
          ),
          composerSchema.text(terminator, marks),
        ]),
      );
      tr.setSelection(
        Selection.near(tr.doc.resolve(tr.mapping.map(to, 1)), -1),
      );
      if (
        current.current.serializeDraft(projectComposerDocument(tr.doc).draft)
          .length > current.current.maxLength
      )
        return false;
      const before = editor.state;
      editor.dispatch(tr.scrollIntoView());
      if (editor.state === before) return false;
      separateHistory = true;
      editor.focus();
      return id;
    };
    const pendingToken = (id: string) =>
      projection().tokens.find((token) => token.node.attrs.pending?.id === id);
    /** Settling is not an edit: it happens outside history, while sending too,
     * and a later undo still restores the typed text through it. */
    const settlePendingMention = (
      id: string,
      recipient: MentionRecipient | null,
    ): boolean | Promise<boolean> => {
      if (released || !pendingToken(id)) return false;
      // A document change under a composition can drop or commit it early,
      // and this runs from a promise at any time. Hold it until compositionend
      // and answer with the replay's outcome, so the host does not treat a
      // chip that is still in the draft as settled. Only React's flag decides:
      // the event that clears it is the one that replays, while ProseMirror's
      // `composing` stays set after a composition that ended while the view
      // was not editable (a Send under the IME), and a settle held on it
      // would wait for a compositionend that never comes.
      if (composing.current) return hold(() => applySettle(id, recipient));
      return applySettle(id, recipient);
    };
    const hold = (apply: () => boolean) =>
      new Promise<boolean>((resolve) => {
        heldSettles.current.push({ apply, resolve });
      });
    const applySettle = (id: string, recipient: MentionRecipient | null) => {
      const token = pendingToken(id);
      if (!token) return false;
      // Capacity can change between identity resolution and an IME replay.
      if (projection().draft.recipients.length >= 32) recipient = null;
      const convert = (person: MentionRecipient | null) =>
        editor.state.tr
          .replaceWith(
            token.from,
            token.to,
            person
              ? composerSchema.nodes.token.create(
                  { source: `@${person.name}`, recipient: person },
                  null,
                  token.node.marks,
                )
              : literalMention(token.node),
          )
          .setMeta("composer-normalized", true)
          .setMeta("addToHistory", false);
      let tr = convert(recipient);
      // A longer current name can overrun the limit; the typed text then stands.
      if (
        recipient &&
        current.current.serializeDraft(projectComposerDocument(tr.doc).draft)
          .length > current.current.maxLength
      )
        tr = convert(null);
      editor.dispatch(tr);
      return true;
    };
    /** The words typed after a pending chip that complete a longer known name
     * join the chip, which the host then resolves under the whole name. Like a
     * settle: outside history, while sending too, held under a composition. */
    const extendPendingMention = (
      id: string,
      remainder: string,
    ): boolean | Promise<boolean> => {
      if (released || !remainder || !pendingToken(id)) return false;
      if (composing.current) return hold(() => applyExtend(id, remainder));
      return applyExtend(id, remainder);
    };
    const applyExtend = (id: string, remainder: string) => {
      const token = pendingToken(id);
      if (!token) return false;
      const pending: PendingChip = token.node.attrs.pending;
      const after = editor.state.doc.resolve(token.to).nodeAfter;
      // The host read the words at a name boundary; they, or what follows
      // them, may have changed since (an IME can commit ` Examples`).
      if (
        !after?.isText ||
        !after.text?.startsWith(remainder) ||
        !mentionBoundary(projection().draft.text, token.end + remainder.length)
      )
        return false;
      const name = pending.name + remainder;
      // Two steps, so the typed text stays the undo target: the chip changes
      // in place (one atom for one atom, as a settle does) and the words after
      // it leave separately.
      editor.dispatch(
        editor.state.tr
          .replaceWith(
            token.from,
            token.to,
            composerSchema.nodes.token.create(
              { source: `@${name}`, pending: { id, name }, editAsText: false },
              null,
              token.node.marks,
            ),
          )
          .delete(token.to, token.to + remainder.length)
          .setMeta("composer-normalized", true)
          .setMeta("addToHistory", false),
      );
      return true;
    };
    /** One undo step over an open query outside literal Markdown, apart from
     * typing after it; the caret moves past the chip's trailing space. */
    const insertToken = (
      value: ComposerToken,
      range: { start: number; end: number },
    ) => {
      if (!editable() || composing.current || editor.composing) return false;
      const token = composerToken(value);
      if (!token) return false;
      const source = projection();
      const from = source.position(range.start),
        to = source.position(range.end, -1);
      if (
        source.source(from) !== range.start ||
        source.source(to) !== range.end
      )
        return false;
      // A code block holds only text; a chip at its edge would split it.
      if (
        editor.state.doc.resolve(from).parent.type.spec.code ||
        editor.state.doc.resolve(to).parent.type.spec.code
      )
        return false;
      const context = composerMarkdownContext(editor.state.doc, source);
      if (
        [...context.protected, ...markdownRanges(context.text).literal].some(
          (span) => range.start < span.end && range.end > span.start,
        )
      )
        return false;
      const tr = closeHistory(editor.state.tr).replaceWith(
        from,
        to,
        Fragment.fromArray([
          composerSchema.nodes.token.create({
            source: composerTokenText(token),
            semantic: token,
          }),
          composerSchema.text(" "),
        ]),
      );
      if (!accepts(tr.doc)) return false;
      tr.setSelection(
        Selection.near(tr.doc.resolve(tr.mapping.map(to, 1)), -1),
      );
      editor.dispatch(tr.scrollIntoView());
      // Typing right after is an undo step of its own, so Undo keeps the chip.
      separateHistory = true;
      editor.focus();
      return true;
    };
    /** False when the message couldn't sign these chips: a duplicate, or
     * more than the message's chip tag holds. */
    const signable = (tokens: readonly ComposerToken[], content: string) => {
      try {
        messageTokenTags(tokens, content);
        return true;
      } catch {
        return false;
      }
    };
    /** Every chip edit, a plugin's or a folder or skill completion's, keeps
     * the draft sendable: within the editor's length and signable as a
     * whole. */
    const accepts = (doc: EditorNode) => {
      let chips = 0;
      const tokens: ComposerToken[] = [];
      doc.descendants((node) => {
        if (node.type.name !== "token" || !node.attrs.semantic) return;
        chips++;
        const token = composerToken(node.attrs.semantic);
        if (token) tokens.push(token);
      });
      return (
        chips <= 32 &&
        fits(doc) &&
        (!tokens.length ||
          signable(
            tokens,
            current.current.serializeDraft(projectComposerDocument(doc).draft),
          ))
      );
    };
    const insertChip = (value: ComposerToken) => {
      if (!editable() || composing.current || editor.composing) return false;
      // An id in use refuses, even when the selection would replace that chip.
      const token = composerToken(value);
      let used = false;
      editor.state.doc.descendants((node) => {
        const item =
          node.type.name === "token"
            ? composerToken(node.attrs.semantic)
            : null;
        if (
          item?.kind === "plugin" &&
          token?.kind === "plugin" &&
          item.owner === token.owner &&
          item.id === token.id
        )
          used = true;
      });
      if (used) return false;
      const source = projection();
      const { from, to } = editor.state.selection;
      const start = source.source(from),
        end = source.source(to);
      if (typeof start !== "number" || typeof end !== "number") return false;
      return insertToken(value, { start, end });
    };
    const restoreChips = (tokens: readonly ComposerToken[]) => {
      const source = projection();
      const text = source.draft.text;
      const context = composerMarkdownContext(editor.state.doc, source);
      const blocked = [
        ...context.protected,
        ...markdownRanges(context.text).literal,
      ];
      const ranges: { start: number; end: number; token: ComposerToken }[] = [];
      for (const value of tokens) {
        const token = composerToken(value);
        if (!token) continue;
        const found = new Map<string, { start: number; end: number }>();
        for (const form of chipTextForms(token))
          for (
            let at = text.indexOf(form);
            at >= 0;
            at = text.indexOf(form, at + 1)
          )
            found.set(`${at}:${at + form.length}`, {
              start: at,
              end: at + form.length,
            });
        // One form can hold another, as an escaped one holds its unescaped
        // rest: that is one place, not two. The text names one place only
        // when the widest match that starts first holds every other match.
        // Ambiguous or absent text stays text, and so does its context.
        let only: { start: number; end: number } | undefined;
        for (const place of found.values())
          if (
            !only ||
            place.start < only.start ||
            (place.start === only.start && place.end > only.end)
          )
            only = place;
        if (!only) continue;
        const outer = only;
        if (
          [...found.values()].some(
            (place) => place.start < outer.start || place.end > outer.end,
          )
        )
          continue;
        const { start, end } = outer;
        const word = /[\p{L}\p{N}_]/u;
        if (word.test(text[start - 1] ?? "") || word.test(text[end] ?? ""))
          continue;
        if (
          blocked.some((span) => start < span.end && end > span.start) ||
          ranges.some((range) => start < range.end && end > range.start)
        )
          continue;
        ranges.push({ start, end, token });
      }
      if (!ranges.length) return;
      const tr = editor.state.tr;
      for (const { start, end, token } of ranges.sort(
        (a, b) => b.start - a.start,
      )) {
        const from = source.position(start),
          to = source.position(end, -1);
        if (source.source(from) !== start || source.source(to) !== end)
          continue;
        if (
          editor.state.doc.resolve(from).parent.type.spec.code ||
          editor.state.doc.resolve(to).parent.type.spec.code
        )
          continue;
        tr.replaceWith(
          from,
          to,
          composerSchema.nodes.token.create({
            source: composerTokenText(token),
            semantic: token,
          }),
        );
      }
      if (!tr.docChanged || !accepts(tr.doc)) return;
      editor.dispatch(tr.setMeta("addToHistory", false));
    };
    const removeChips = (match: (token: ComposerToken) => boolean) => {
      if (!editable() || composing.current || editor.composing) return false;
      const ranges: [number, number][] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== "token") return;
        const token = composerToken(node.attrs.semantic);
        if (token && match(token)) ranges.push([pos, pos + node.nodeSize]);
      });
      if (!ranges.length) return false;
      const tr = closeHistory(editor.state.tr);
      for (const [from, to] of ranges.reverse()) {
        const next = Math.min(to + 1, tr.doc.content.size);
        tr.delete(from, tr.doc.textBetween(to, next) === " " ? next : to);
      }
      editor.dispatch(tr);
      // Typing right after is an undo step of its own, as after an insert.
      separateHistory = true;
      return true;
    };
    const updateChips = (
      match: (token: ComposerToken) => boolean,
      value: ComposerToken,
    ) => {
      if (!editable() || composing.current || editor.composing) return false;
      const token = composerToken(value);
      if (!token) return false;
      const tr = closeHistory(editor.state.tr);
      let hit = false;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== "token") return;
        const item = composerToken(node.attrs.semantic);
        if (!item || !match(item)) return;
        hit = true;
        tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          source: composerTokenText(token),
          semantic: token,
        });
      });
      if (!hit || !accepts(tr.doc)) return false;
      editor.dispatch(tr);
      // Undo after typing must not bring back the chip's old context.
      separateHistory = true;
      return true;
    };
    /** True, or the reason shown by the host. The link must survive its context. */
    const insertResource = (value: ComposerResource): true | string => {
      if (!editable() || composing.current || editor.composing)
        return "The message can't be edited right now";
      const resource = composerResource(value);
      if (!resource) return "This link can't be added";
      const { from, to, $from } = editor.state.selection;
      const stored = editor.state.storedMarks ?? $from.marks();
      const { code } = composerSchema.marks;
      if (
        $from.parent.type.spec.code ||
        code.isInSet(stored) ||
        editor.state.doc.rangeHasMark(from, to, code)
      )
        return "Links can't be added inside code";
      const marks = $from.parent.type
        .allowedMarks(stored)
        .filter((mark) => !resourceBlockingMarks().includes(mark.type));
      const source = projection();
      // Markdown links cannot nest: never split or break an existing link.
      const { doc } = editor.state;
      const start = source.source(from),
        end = source.source(to);
      if (
        composerSchema.marks.link
          .isInSet(doc.resolve(from).nodeBefore?.marks ?? [])
          ?.isInSet(doc.resolve(to).nodeAfter?.marks ?? []) ||
        scanMarkdown(composerMarkdownContext(doc, source).text).links.some(
          ({ position }) => {
            const first = position?.start.offset ?? 0,
              last = position?.end.offset ?? 0;
            return (
              first < end && last > start && !(start <= first && end >= last)
            );
          },
        )
      )
        return "Links can't be added inside another link";
      // A preceding `!` would make an image; `\` would escape the bracket.
      const gap = /[!\\]$/.test(source.draft.text.slice(0, start));
      const tr = closeHistory(editor.state.tr).replaceWith(
        from,
        to,
        Fragment.fromArray([
          ...(gap ? [composerSchema.text(" ", marks)] : []),
          composerSchema.nodes.token.create(
            { source: resource.source, resource: resource.resource },
            null,
            marks,
          ),
          composerSchema.text(" ", marks),
        ]),
      );
      tr.setSelection(
        Selection.near(tr.doc.resolve(tr.mapping.map(to, 1)), -1),
      );
      const next = projectComposerDocument(tr.doc);
      if (next.tokens.filter((token) => token.node.attrs.resource).length > 32)
        return "Add at most 32 links to one message";
      if (
        current.current.serializeDraft(next.draft).length >
        current.current.maxLength
      )
        return "Message is too long to add this link";
      if (brokenResources(tr.doc, next).length)
        return "Links can't be added inside code or other Markdown here";
      editor.dispatch(tr.scrollIntoView());
      editor.focus();
      return true;
    };
    const toggleFormat = (format: ComposerFormat) => {
      if (
        !editable() ||
        composing.current ||
        editor.composing ||
        tableTextSelection()
      )
        return;
      if (current.current.markdownMode === "document" && format === "spoiler")
        return;
      flushTokens();
      // Formatting operates on textblock contents, not the document's outer edges.
      if (editor.state.selection instanceof AllSelection) {
        const doc = editor.state.doc;
        editor.dispatch(
          editor.state.tr.setSelection(
            TextSelection.between(
              Selection.atStart(doc).$from,
              Selection.atEnd(doc).$to,
            ),
          ),
        );
      }
      const block = blockFormats.find((item) => item.mark === format);
      if (block) {
        const tr = toggleComposerBlock(editor.state, block.mark);
        if (tr) editor.dispatch(closeHistory(tr).scrollIntoView());
        editor.focus();
        return;
      }
      if (
        format === "spoiler" &&
        editor.state.selection.empty &&
        editor.state.doc.textContent.trim()
      ) {
        const original = editor.state.selection;
        const selection = TextSelection.between(
          Selection.atStart(editor.state.doc).$from,
          Selection.atEnd(editor.state.doc).$to,
        );
        const state = EditorState.create({ doc: editor.state.doc, selection });
        toggleMark(composerSchema.marks.spoiler, null, {
          removeWhenPresent: false,
        })(state, (tr) =>
          editor.dispatch(
            closeHistory(tr.setSelection(original.map(tr.doc, tr.mapping))),
          ),
        );
        editor.focus();
        return;
      }
      if (editor.state.selection.$from.parent.type.spec.code) return;
      const source = projection();
      const { from, to } = editor.state.selection;
      // Existing Markdown code stays literal for other formats. Explicit inline
      // code treats the selected characters literally.
      if (
        format !== "code" &&
        markdownRanges(
          composerMarkdownContext(editor.state.doc, source).text,
        ).literal.some(
          (range) =>
            source.source(from) < range.end && source.source(to) >= range.start,
        )
      )
        return;
      if (format === "code" && !editor.state.selection.empty) {
        // A source token becomes literal editable text inside code. Preserve
        // explicit mention provenance, and put conversion + mark in one undo step.
        const tr = editor.state.tr;
        for (const token of [...source.tokens].reverse()) {
          if (token.from < from || token.to > to) continue;
          const marks = token.node.attrs.recipient
            ? [
                ...token.node.marks,
                composerSchema.marks.recipient.create(
                  token.node.attrs.recipient,
                ),
              ]
            : token.node.marks;
          tr.replaceWith(
            token.from,
            token.to,
            composerSchema.text(token.node.attrs.source, marks),
          );
        }
        if (tr.docChanged) {
          const state = EditorState.create({
            doc: tr.doc,
            selection: tr.selection,
          });
          toggleMark(composerSchema.marks.code, null, {
            removeWhenPresent: false,
          })(state, (mark) => {
            for (const step of mark.steps) tr.step(step);
          });
          editor.dispatch(closeHistory(tr));
          editor.focus();
          return;
        }
      }
      const mark = composerSchema.marks[format];
      if (!mark) return;
      toggleMark(mark, null, {
        removeWhenPresent: false,
      })(editor.state, (tr) => editor.dispatch(closeHistory(tr)));
      editor.focus();
    };
    /** `range` narrows the selection for a paste that leaves mentions out. */
    const linkEdit = (range?: {
      from: number;
      to: number;
    }): ComposerLinkEdit | null => {
      if (
        !editable() ||
        composing.current ||
        editor.composing ||
        tableTextSelection()
      )
        return null;
      const doc = editor.state.doc,
        source = projection();
      const context = composerMarkdownContext(doc, source);
      const literals = markdownRanges(context.text).literal;
      let { from, to } = range ?? editor.state.selection;
      if (!range && editor.state.selection instanceof AllSelection) {
        from = Selection.atStart(doc).from;
        to = Selection.atEnd(doc).to;
      }
      if (doc.resolve(from).parent.type.spec.code) return null;
      const link = composerSchema.marks.link;
      let href = "",
        text = "",
        sourceLink = false;
      let labelContent: Fragment | undefined;
      const spans: { from: number; to: number; href: string }[] = [];
      doc.descendants((node, position) => {
        const mark = link.isInSet(node.marks);
        if (!node.isInline || !mark) return;
        const last = spans.at(-1);
        if (last?.to === position && last.href === mark.attrs.href)
          last.to += node.nodeSize;
        else
          spans.push({
            from: position,
            to: position + node.nodeSize,
            href: mark.attrs.href,
          });
      });
      const existing = spans.find((span) => from >= span.from && to <= span.to);
      if (existing) {
        from = existing.from;
        to = existing.to;
        href = existing.href;
      } else {
        // Preserve the current raw/pasted-link representation until it is edited
        // explicitly; the formatting dialog can adopt it without a global migration.
        const start = source.source(from),
          end = source.source(to);
        messageLinkParts(context.text, undefined, (first, last, url) => {
          if (sourceLink || start < first || end > last) return;
          if (
            [...literals, ...context.protected].some(
              (range) => first < range.end && last > range.start,
            )
          )
            return;
          from = source.position(first);
          to = source.position(last, -1);
          href = url;
          const raw = source.draft.text.slice(first, last);
          const label = composerLinkLabel(
            raw,
            doc.nodeAt(from)?.marks ?? doc.resolve(from).marks(),
          );
          labelContent = label;
          text = label.textBetween(0, label.size, "\n");
          sourceLink = true;
        });
      }
      if (!sourceLink)
        text = source.draft.text.slice(source.source(from), source.source(to));
      // Image links are authored in source mode. Treating a preview as a
      // text label would escape the syntax and replace the image.
      let containsImage = false;
      doc.nodesBetween(from, to, (node) => {
        if (node.type === composerSchema.nodes.markdown_image)
          containsImage = true;
      });
      // Inline code is literal, not a nested hyperlink. Block syntax stays source.
      if (
        containsImage ||
        source.blocks.some(
          (block) => block.code && from < block.to && to > block.from,
        ) ||
        doc.rangeHasMark(from, to, composerSchema.marks.code) ||
        // Markdown links cannot nest; a resource keeps its own destination.
        source.tokens.some(
          (token) =>
            token.node.attrs.resource && token.from <= to && token.to >= from,
        ) ||
        (from === to &&
          composerSchema.marks.code.isInSet(
            editor.state.storedMarks ?? doc.resolve(from).marks(),
          )) ||
        literals.some(
          (range) =>
            source.source(from) < range.end && source.source(to) >= range.start,
        )
      )
        return null;
      // A mention stays a mention rather than a lookalike label for a URL. A
      // link that already covers one (an older draft) can still be removed.
      const mention =
        source.tokens.some(
          (token) =>
            (token.node.attrs.recipient || token.node.attrs.pending) &&
            token.from < to &&
            token.to > from,
        ) ||
        (from < to &&
          doc.rangeHasMark(from, to, composerSchema.marks.recipient));
      if (mention && !href) return null;
      let applied = false;
      const commit = (label: string, destination?: string) => {
        // Dialog callbacks are valid only for the document that supplied the range.
        if (
          applied ||
          !editable() ||
          editor.state.doc !== doc ||
          view.current !== editor ||
          composing.current
        )
          return false;
        const url =
          destination === undefined ? undefined : composerLinkUrl(destination);
        if (destination !== undefined && !url) return false;
        const value = label || url || text;
        if (!value || /[\r\n]/.test(value)) return false;
        const tr = closeHistory(editor.state.tr);
        const replace = sourceLink || value !== text || from === to;
        if (replace) {
          const marks = doc
            .resolve(from)
            .marks()
            .filter(
              (mark) =>
                ![
                  link,
                  composerSchema.marks.code,
                  composerSchema.marks.recipient,
                ].includes(mark.type),
            );
          tr.replaceWith(
            from,
            to,
            sourceLink && value === text && labelContent
              ? labelContent
              : composerSchema.text(value, marks),
          );
        }
        const end = replace ? from + value.length : to;
        tr.removeMark(from, end, link);
        tr.addMark(from, end, composerSchema.marks.literal.create());
        // Unlinking an older link over a mention leaves the mention a mention.
        if (mention)
          tr.doc.nodesBetween(from, end, (node, position) => {
            if (node.attrs.recipient || node.attrs.pending)
              tr.removeMark(
                position,
                position + node.nodeSize,
                composerSchema.marks.literal,
              );
          });
        if (url) tr.addMark(from, end, link.create({ href: url }));
        tr.setSelection(TextSelection.create(tr.doc, end));
        tr.setStoredMarks(
          tr.doc
            .resolve(end)
            .marks()
            .filter(
              (mark) =>
                ![
                  link,
                  composerSchema.marks.literal,
                  composerSchema.marks.recipient,
                ].includes(mark.type),
            ),
        );
        if (
          current.current.serializeDraft(projectComposerDocument(tr.doc).draft)
            .length > current.current.maxLength
        )
          return false;
        applied = true;
        editor.dispatch(tr.scrollIntoView());
        return true;
      };
      return {
        text,
        href,
        existing: !!href,
        save: (label, url) => !mention && commit(label, url),
        remove: () => commit(text),
      };
    };
    const editLink = () => linkEdit();
    /** The selection without mentions and spaces at its edges, so a URL pasted
     * over "@Honey notes" links only "notes". Undefined when no mention sits at
     * an edge; an empty range when nothing but mentions and spaces is selected. */
    const unmentionedSelection = () => {
      const { doc, selection } = editor.state;
      if (selection instanceof AllSelection) return;
      let { from, to } = selection;
      let trimmed = false;
      const skip = (position: number, forward: boolean) => {
        const near = doc.resolve(position);
        const node = forward ? near.nodeAfter : near.nodeBefore;
        if (!node) return 0;
        if (
          (node.type === composerSchema.nodes.token &&
            (node.attrs.recipient || node.attrs.pending)) ||
          (node.isText && composerSchema.marks.recipient.isInSet(node.marks))
        ) {
          trimmed = true;
          return node.nodeSize;
        }
        const edge = node.isText
          ? forward
            ? node.text?.[0]
            : node.text?.at(-1)
          : undefined;
        return edge === " " || edge === "\u00a0" ? 1 : 0;
      };
      for (let step = skip(from, true); step && from < to; ) {
        from = Math.min(from + step, to);
        step = skip(from, true);
      }
      for (let step = skip(to, false); step && to > from; ) {
        to = Math.max(to - step, from);
        step = skip(to, false);
      }
      return trimmed ? { from, to } : undefined;
    };
    // Edit → Copy stays enabled, so WebKit fires copy and cut with nothing
    // selected. Cancelling without data leaves the system clipboard as it was
    // (WebKit and Chromium only write a cancelled event's data when it has
    // some) and skips WebKit's no-selection beep. Select All in an empty draft
    // spans its one blank paragraph, which is nothing to copy either. A DOM
    // range the editor hasn't adopted yet is adopted first, so copy keeps
    // mentions and cut goes through an editor transaction.
    const nothingToCopy = (event: ClipboardEvent) => {
      if (
        editor.state.selection.empty &&
        editor.dom.ownerDocument.getSelection()?.isCollapsed === false
      )
        syncNativeSelection();
      const { from, to, empty } = editor.state.selection;
      const slice = editor.state.doc.slice(from, to).content;
      const blankParagraph =
        slice.childCount === 1 &&
        slice.firstChild?.type === composerSchema.nodes.paragraph &&
        !slice.firstChild.content.size;
      if (!empty && !blankParagraph) return false;
      event.preventDefault();
      return true;
    };
    const copySelection = (event: ClipboardEvent) => {
      const { from, to } = editor.state.selection;
      const content = editor.state.doc.slice(from, to, true).content;
      const doc = composerSchema.nodes.doc.create(
        null,
        content.firstChild?.isBlock
          ? content
          : composerSchema.nodes.paragraph.create(null, content),
      );
      const { text, html } = composerClipboard(
        doc,
        editor.dom.ownerDocument,
        current.current.markdownMode,
      );
      event.clipboardData?.setData("text/plain", text);
      event.clipboardData?.setData("text/html", html);
      event.preventDefault();
    };
    /** Pasted identity links become recipients when the host accepts them; the
     * rest stay display chips. One transaction, so undo removes the paste whole. */
    const promoteRecipients = (
      start: number,
      end: number,
      externalClipboard?: { html: string; plain: string },
    ) => {
      const accept = current.current.acceptRecipient;
      const pasted = current.current.onPastedMentions;
      if (!accept && !pasted) return;
      const source = projection();
      const { tokens, draft } = source;
      const standaloneHandles = pasted
        ? pastedMentionRanges(editor.state.doc, start, end)
        : [];
      const handles =
        externalClipboard &&
        hasProtectedClipboardMentions(
          externalClipboard.html,
          externalClipboard.plain,
          standaloneHandles.map(({ name }) => name),
        )
          ? []
          : standaloneHandles;
      const tr = editor.state.tr;
      let from = -1;
      let last = -1;
      let count = draft.recipients.length;
      // Later tokens first: earlier positions stay valid, and each boundary
      // check sees the text that now follows the token.
      for (const token of [...tokens].reverse()) {
        if (
          token.start < start ||
          token.end > end ||
          !token.editAsText ||
          token.node.attrs.recipient
        )
          continue;
        const identity = identityLink(token.node.attrs.source);
        if (
          !identity ||
          count >= 32 ||
          !mentionBoundary(
            projectComposerDocument(tr.doc).draft.text,
            token.end,
          )
        )
          continue;
        const recipient = accept?.(identity.pubkey);
        if (!recipient) continue;
        tr.replaceWith(
          token.from,
          token.to,
          composerSchema.nodes.token.create(
            { source: `@${recipient.name}`, recipient, editAsText: false },
            null,
            token.node.marks,
          ),
        );
        from = token.from;
        if (last < 0) last = token.to;
        count++;
      }
      const chips: PendingChip[] = [];
      // Leave pathological pastes as prose without allocating a chip and timer
      // per occurrence. Ordinary pastes still fill capacity after resolution.
      const candidates =
        handles.length <= maxPendingPastedHandles && count < 32 ? handles : [];
      for (const handle of candidates.reverse()) {
        const from = tr.mapping.map(source.position(handle.start));
        const to = tr.mapping.map(source.position(handle.end, -1));
        const pending = { id: `pending-${++pendingChips}`, name: handle.name };
        const literal = tr.doc.slice(from, to).content;
        pastedMentionFragments.set(pending, literal);
        tr.replaceWith(
          from,
          to,
          composerSchema.nodes.token.create(
            { source: `@${handle.name}`, pending, editAsText: false },
            null,
            literal.firstChild?.marks,
          ),
        );
        chips.push(pending);
      }
      // Resolve in paste order; only resolved recipients consume the cap.
      if (chips.length) pasted?.(chips.reverse());
      if (tr.docChanged) {
        for (const handle of candidates) {
          const position = source.position(handle.start);
          from = from < 0 ? position : Math.min(from, position);
          last = Math.max(last, source.position(handle.end, -1));
        }
        // Redo puts the caret at the end of the event's last step, so promote
        // in one step that reaches the caret, as a plain paste's step does.
        const to = Math.max(last, editor.state.selection.to);
        editor.dispatch(
          editor.state.tr.replace(
            from,
            to,
            tr.doc.slice(from, tr.mapping.map(to)),
          ),
        );
      }
    };
    const historyCommand = (forward: boolean) => {
      if (!editable() || composing.current || editor.composing) return;
      flushTokens();
      (forward ? redo : undo)(editor.state, editor.dispatch);
      editor.focus();
    };
    const primaryModifier = (event: globalThis.KeyboardEvent) =>
      isApplePlatform(navigator.platform)
        ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey;
    const historyShortcut = (event: globalThis.KeyboardEvent, key: string) => {
      if (
        !primaryModifier(event) ||
        event.altKey ||
        (key !== "z" && key !== "y")
      )
        return false;
      historyCommand(event.shiftKey || key === "y");
      return true;
    };
    const handleTableKey = (event: globalThis.KeyboardEvent, key: string) => {
      if (
        key !== "backspace" &&
        key !== "delete" &&
        !historyShortcut(event, key)
      )
        return false;
      event.preventDefault();
      return true;
    };
    /** Adopts the DOM selection as the editor's. A range spanning the whole
     * document becomes AllSelection, so deleting a DOM select-all also clears
     * block structure, unless `directional`: a Shift move that has just
     * reached both document edges keeps its anchor and head, so reversing it
     * shrinks the range from its head rather than from AllSelection's fixed
     * start. */
    const syncNativeSelection = ({
      scroll = false,
      directional = false,
    } = {}) => {
      if (tableTextSelection()) return;
      const selection = editor.dom.ownerDocument.getSelection();
      if (
        !selection?.anchorNode ||
        !selection.focusNode ||
        !editor.dom.contains(selection.anchorNode) ||
        !editor.dom.contains(selection.focusNode)
      )
        return;
      const position = (node: Node, offset: number) => {
        for (const [element, host] of hosts.current) {
          if (element.contains(node)) {
            const pos = host.position();
            if (pos !== undefined) return pos + 1;
          }
        }
        return editor.posAtDOM(node, offset);
      };
      const anchor = position(selection.anchorNode, selection.anchorOffset);
      const head = position(selection.focusNode, selection.focusOffset);
      const currentSelection = editor.state.selection;
      if (
        currentSelection instanceof NodeSelection &&
        currentSelection.node.type === table &&
        Math.min(anchor, head) === currentSelection.from &&
        Math.max(anchor, head) === currentSelection.to
      )
        return;
      const doc = editor.state.doc;
      // DOM select-all may end at text nodes or at the editor's child boundaries.
      // Preserve whole-document intent so deletion also clears block structure.
      const all =
        anchor !== head &&
        Math.min(anchor, head) <= Selection.atStart(doc).from &&
        Math.max(anchor, head) >= Selection.atEnd(doc).to;
      const text = TextSelection.between(
        doc.resolve(anchor),
        doc.resolve(head),
      );
      // A Shift+Arrow range covering all inline content still has a direction.
      // Do not turn an already-synchronized editor range into AllSelection.
      if (text.eq(editor.state.selection)) return;
      const next = all && !directional ? new AllSelection(doc) : text;
      if (next.eq(editor.state.selection)) return;
      const tr = editor.state.tr.setSelection(next);
      editor.dispatch(scroll ? tr.scrollIntoView() : tr);
    };
    /** Moves the caret for a caret key the host reported as a control character.
     * Left unhandled, such a keydown types the character instead of moving, so
     * the move happens here: in document terms across an inline leaf, where
     * WebKit offers extra caret positions around uneditable nodes, or a line
     * that only a token holds, and otherwise through the browser's own caret
     * motion with the platform's modifier meanings (word and line ends
     * sideways, paragraph and document ends vertically). Page keys scroll
     * without moving the caret, and Home and End do so too on Apple platforms
     * unless extending the selection. */
    const moveCaret = (key: string, event: globalThis.KeyboardEvent) => {
      const mac = isApplePlatform(navigator.platform);
      const boundary = mac ? event.metaKey : event.ctrlKey;
      const extend = event.shiftKey;
      const sideways = key === "ArrowLeft" || key === "ArrowRight";
      if (sideways && !event.altKey && !boundary) {
        const { $head, empty } = editor.state.selection;
        const backward = key === "ArrowLeft";
        const leaf = $head.textOffset
          ? null
          : backward
            ? $head.nodeBefore
            : $head.nodeAfter;
        // Only an inline leaf is stepped over in document terms. A block beside
        // the head, as after select-all, is left to the browser's caret motion.
        if ((empty || extend) && leaf?.isInline && !leaf.isText) {
          moveHead(
            editor,
            backward ? $head.pos - leaf.nodeSize : $head.pos + leaf.nodeSize,
            extend,
          );
          return true;
        }
      }
      if (crossTokenLine(editor, hosts.current, key, event)) return true;
      const selection = editor.dom.ownerDocument.getSelection();
      if (!selection || typeof selection.modify !== "function") return true;
      const alter = extend ? "extend" : "move";
      if (sideways)
        selection.modify(
          alter,
          key === "ArrowLeft" ? "left" : "right",
          boundary ? "lineboundary" : event.altKey ? "word" : "character",
        );
      else if (key === "ArrowUp" || key === "ArrowDown")
        selection.modify(
          alter,
          key === "ArrowUp" ? "backward" : "forward",
          boundary
            ? "documentboundary"
            : event.altKey
              ? "paragraphboundary"
              : "line",
        );
      else if ((key === "Home" || key === "End") && (extend || !mac))
        selection.modify(
          alter,
          key === "Home" ? "backward" : "forward",
          mac ? "documentboundary" : "lineboundary",
        );
      syncNativeSelection({ scroll: true, directional: true });
      return true;
    };
    /** Runs an Apple paragraph command in document terms, since native ones
     * stop at a token's uneditable edge. Control-A and Control-E move to the
     * paragraph's edge, and Option-Up and Option-Down first step off an edge
     * they start at, as natively. An empty draft leaves Option-Up and
     * Option-Down to the conversation shortcuts, as in Slack. Paragraphs are
     * lines of the draft text, as
     * for triple click. Control-K deletes to the paragraph's end across a
     * token. Elsewhere it stays native, which keeps Control-Y working there. */
    const paragraphKey = (event: globalThis.KeyboardEvent, named: string) => {
      const { selection } = editor.state;
      const key = named.toLowerCase();
      const control = event.ctrlKey && !event.altKey && !event.metaKey;
      const command =
        control && (key === "a" || key === "e")
          ? "move"
          : control && key === "k" && !event.shiftKey
            ? "kill"
            : event.altKey &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                (named === "ArrowUp" || named === "ArrowDown")
              ? "step"
              : null;
      if (!command || !(selection instanceof TextSelection)) return false;
      const backward = key === "a" || named === "ArrowUp";
      const side = backward ? "start" : "end";
      const source = projection(),
        text = source.draft.text;
      if (command === "step" && !text) return false;
      const at = event.shiftKey
        ? selection.head
        : backward
          ? selection.from
          : selection.to;
      const offset = source.source(at);
      let line = lineBounds(text, offset);
      if (command === "step" && selection.empty && offset === line[side])
        line = lineBounds(
          text,
          Math.max(0, Math.min(offset + (backward ? -1 : 1), text.length)),
        );
      const edge = source.position(line[side], backward ? 1 : -1);
      if (command !== "kill") {
        moveHead(editor, edge, event.shiftKey);
        return true;
      }
      if (
        !selection.empty ||
        !editable() ||
        !source.tokens.some((token) => token.from < edge && token.to > at)
      )
        return false;
      editor.dispatch(
        closeHistory(editor.state.tr.delete(at, edge)).scrollIntoView(),
      );
      return true;
    };
    const adjacent = (backward: boolean, arrow: boolean, extend: boolean) => {
      const { from, to, head, anchor, empty } = editor.state.selection;
      if (!empty) {
        if (arrow && !extend) {
          editor.dispatch(
            editor.state.tr.setSelection(
              Selection.near(
                editor.state.doc.resolve(backward ? from : to),
                backward ? 1 : -1,
              ),
            ),
          );
          return true;
        }
        if (!arrow || !extend) return false;
      }
      const source = projection();
      const token = source.tokens.find(
        (token) => head === (backward ? token.to : token.from),
      );
      if (!token) return false;
      if (!token.editAsText) {
        editor.dispatch(
          editor.state.tr.setSelection(
            TextSelection.create(
              editor.state.doc,
              arrow && !extend ? (backward ? token.from : token.to) : anchor,
              backward ? token.from : token.to,
            ),
          ),
        );
        return arrow;
      }
      if (!empty) return false;
      plain.current.push({ start: token.start, end: token.end });
      const tr = editor.state.tr.replaceWith(
        token.from,
        token.to,
        composerSchema.text(token.node.attrs.source, token.node.marks),
      );
      const edge = token.from + (backward ? token.node.attrs.source.length : 0);
      const next = arrow ? edge + (backward ? -1 : 1) : edge;
      tr.setSelection(
        TextSelection.create(tr.doc, arrow && extend ? edge : next, next),
      );
      editor.dispatch(
        tr.setMeta("composer-normalized", true).setMeta("addToHistory", false),
      );
      return arrow;
    };
    let outerScroller: HTMLElement | null | undefined;
    const findOuterScroller = (dom: HTMLElement): HTMLElement | null => {
      for (let node = dom.parentElement; node; node = node.parentElement) {
        const overflow = getComputedStyle(node);
        if (
          /auto|scroll|overlay/.test(overflow.overflowY) ||
          /auto|scroll|overlay/.test(overflow.overflowX)
        )
          return node;
      }
      return null;
    };
    editor = new EditorView(
      { mount: mount.current },
      {
        state: state(),
        editable,
        handleScrollToSelection(view) {
          const { onScrollCaret } = current.current;
          const { empty, head } = view.state.selection;
          if (onScrollCaret && empty && view.hasFocus()) {
            // ProseMirror scrolls directly and does not use CSS scroll padding.
            onScrollCaret(view.coordsAtPos(head).bottom);
          }
          if (onScrollCaret || view.state.selection instanceof NodeSelection) {
            return false;
          }
          // ProseMirror's default scrollRectIntoView walks every ancestor up to
          // document.body calling getBoundingClientRect + getComputedStyle on
          // every keystroke. The docked composer scrolls inside view.dom itself;
          // resolve any outer scrollable ancestor once and handle self-scrolling
          // directly so ordinary typing avoids ~28 ancestor style/layout walks.
          const scroller = view.dom;
          if (!scroller.isConnected) return false;
          if (
            outerScroller === undefined ||
            (outerScroller !== null && !outerScroller.isConnected)
          ) {
            outerScroller = findOuterScroller(scroller);
          }
          const selfOverflowsY = scroller.scrollHeight > scroller.clientHeight;
          const selfOverflowsX = scroller.scrollWidth > scroller.clientWidth;
          let box: DOMRect | undefined;
          if (selfOverflowsY || selfOverflowsX) {
            const rect = view.coordsAtPos(head, 1);
            const nonZero = rect.top < rect.bottom || rect.left < rect.right;
            if (nonZero || rect.left !== 0) {
              box = scroller.getBoundingClientRect();
              const margin = 5;
              if (selfOverflowsY) {
                const top = box.top + scroller.clientTop;
                const bottom = top + scroller.clientHeight;
                if (rect.top < top) {
                  scroller.scrollTop -= top - rect.top + margin;
                } else if (rect.bottom > bottom) {
                  scroller.scrollTop +=
                    rect.bottom - rect.top > bottom - top
                      ? rect.top - top + margin
                      : rect.bottom - bottom + margin;
                }
              }
              if (selfOverflowsX) {
                const left = box.left + scroller.clientLeft;
                const right = left + scroller.clientWidth;
                if (rect.left < left) {
                  scroller.scrollLeft -= left - rect.left + margin;
                } else if (rect.right > right) {
                  scroller.scrollLeft += rect.right - right + margin;
                }
              }
            }
          }
          if (!outerScroller) return true;
          box ??= scroller.getBoundingClientRect();
          const outerBox = outerScroller.getBoundingClientRect();
          return (
            box.top >= outerBox.top &&
            box.bottom <= outerBox.bottom &&
            box.top >= 0 &&
            box.bottom <= window.innerHeight
          );
        },
        attributes: () => ({
          role: "textbox",
          "aria-multiline": "true",
          class: styles.input ?? "",
          // Keep spelling hints, but do not let native suggestions rewrite rich
          // text unless this device opts in. WebKit greys out its Correct
          // Spelling Automatically menu item while the root says "off".
          spellcheck: "true",
          autocorrect: current.current.autocorrect ? "on" : "off",
          autocapitalize: "off",
          autocomplete: "off",
          writingsuggestions: "false",
        }),
        dispatchTransaction(tr: Transaction) {
          if (released) return;
          if (tr.docChanged && current.current.markdownMode === "document") {
            if (current.current.images) limitDocumentImageAtoms(tr);
            preserveTableSources(tr);
          }
          // The boundary holds until an edit lands: a change the length or
          // other filters refuse leaves it for the next one.
          if (tr.docChanged && separateHistory) closeHistory(tr);
          const previous = editor.state;
          // Native Backspace drops noninclusive marks via marksAcross. Keep an
          // explicit Code-on mode only for a pure deletion beside surviving code;
          // clearing the span and undo/redo must retain their own mark semantics.
          const code = composerSchema.marks.code;
          if (
            tr.docChanged &&
            code.isInSet(previous.storedMarks ?? []) &&
            !isHistoryTransaction(tr)
          ) {
            let deleted = false,
              inserted = false;
            for (const map of tr.mapping.maps)
              map.forEach((from, to, nextFrom, nextTo) => {
                deleted ||= to > from;
                inserted ||= nextTo > nextFrom;
              });
            const { empty, $from } = tr.selection;
            if (
              deleted &&
              !inserted &&
              empty &&
              [$from.nodeBefore, $from.nodeAfter].some(
                (node) => node && code.isInSet(node.marks),
              )
            )
              tr.addStoredMark(code.create());
          }
          const applied = previous.applyTransaction(tr);
          const next = applied.state;
          if (replacedCaret !== undefined)
            for (const each of applied.transactions)
              replacedCaret = each.mapping.map(replacedCaret);
          if (previous === next) {
            editor.updateState(previous);
            return;
          }
          editor.updateState(next);
          if (tr.docChanged && next.doc !== previous.doc)
            separateHistory = false;
          if (tr.docChanged && !next.doc.eq(previous.doc)) {
            scrollAfterTokens.current ||=
              tr.scrolledIntoView && hosts.current.size > 0;
            emitted.current = projection().draft;
            current.current.onDraftChange(emitted.current);
            tokenViews();
          }
          selected();
        },
        nodeViews: {
          markdown_table(node) {
            const dom = document.createElement("div");
            dom.className = styles.markdownTable ?? "";
            dom.contentEditable = "false";
            tableHosts.current.set(dom, {
              key: ++tokenHosts,
              source: node.attrs.source,
            });
            tokenViews();
            return {
              dom,
              ignoreMutation: (mutation) => mutation.type !== "selection",
              stopEvent(event) {
                // ProseMirror's own pointer selection would select the whole
                // table. Leave presses to the browser, so a drag selects cell
                // text for copy and cut, and a click still selects the table.
                if (event.type === "mousedown") return true;
                if (
                  !(event instanceof KeyboardEvent) ||
                  event.type !== "keydown" ||
                  !(event.target instanceof HTMLTableElement)
                )
                  return false;
                handleTableKey(event, keyboardKey(event).toLowerCase());
                return true;
              },
              destroy() {
                tableHosts.current.delete(dom);
                tokenViews();
              },
            };
          },
          markdown_image(node, view) {
            const dom = view.dom.ownerDocument.createElement("span");
            dom.contentEditable = "false";
            dom.dataset.source = node.attrs.source;
            imageHosts.current.set(dom, { key: ++tokenHosts, node });
            tokenViews();
            return {
              dom,
              ignoreMutation: (mutation) => mutation.type !== "selection",
              destroy() {
                imageHosts.current.delete(dom);
                tokenViews();
              },
            };
          },
          // Tokens also come and go in transactions the normalizer appends,
          // which report no change of their own; render each new host's artwork.
          token(node, _view, getPos) {
            let shown = node;
            const dom = document.createElement("span");
            dom.className = tokenClass.current;
            dom.contentEditable = "false";
            dom.setAttribute("spellcheck", "false");
            dom.dataset.source = node.attrs.source;
            hosts.current.set(dom, {
              key: `token-${++tokenHosts}`,
              source: node.attrs.source,
              resource: node.attrs.resource,
              semantic: composerToken(node.attrs.semantic) ?? null,
              pending: node.attrs.pending,
              position: getPos,
            });
            tokenViews();
            return {
              dom,
              ignoreMutation: () => true,
              // A chip's own control keeps its pointer and keys.
              stopEvent: (event) =>
                event.target instanceof Element &&
                !!event.target.closest("button"),
              // A plugin's chip updated in place keeps its view, so an open
              // popover and the focus in it survive the update.
              update(next) {
                // Unchanged markup, as on a selection change, keeps the view
                // as ProseMirror's default would.
                if (next.sameMarkup(shown)) {
                  shown = next;
                  return true;
                }
                const host = hosts.current.get(dom);
                const before = host?.semantic;
                const after = composerToken(next.attrs.semantic);
                if (
                  !host ||
                  next.type.name !== "token" ||
                  before?.kind !== "plugin" ||
                  after?.kind !== "plugin" ||
                  before.owner !== after.owner ||
                  before.id !== after.id
                )
                  return false;
                shown = next;
                dom.dataset.source = next.attrs.source;
                hosts.current.set(dom, {
                  ...host,
                  source: next.attrs.source,
                  semantic: after,
                });
                tokenViews();
                return true;
              },
              destroy() {
                hosts.current.delete(dom);
                tokenViews();
              },
            };
          },
        },
        handleTextInput(_view, from, to, text, defaultTransaction) {
          // A caret key committed natively as a control character is refused:
          // with no transaction the document stays as it was, and ProseMirror
          // redraws the changed DOM from that state. Only the beforeinput seam
          // can stop the DOM change itself; this seam covers an insertion that
          // arrived without one, or one that was not cancelable. No key yields
          // such a character beside real text, so mixed text is left alone
          // rather than reshaped under the native selection that describes it.
          if (controlCharacterText(text)) return true;
          // Provenance is not an inheritable formatting mark. Replacing text,
          // including an identical string, revokes the identity it touches.
          const source = projection();
          const tr = (
            from === to ? editor.state.tr : closeHistory(editor.state.tr)
          ).setMeta("composer-edit", {
            text: source.draft.text,
            start: source.source(from),
            end: source.source(to),
          });
          editor.state.doc.descendants((node, pos) => {
            const mark = composerSchema.marks.recipient.isInSet(node.marks);
            if (mark && from < pos + node.nodeSize && to > pos)
              tr.removeMark(pos, pos + node.nodeSize, mark);
          });
          const marks = (
            editor.state.storedMarks ?? editor.state.doc.resolve(from).marks()
          ).filter((mark) => mark.type !== composerSchema.marks.recipient);
          if (text) tr.replaceWith(from, to, composerSchema.text(text, marks));
          else tr.delete(from, to);
          // DOM reconciliation may describe only the changed middle of a native
          // replacement. The browser selection can be after an unchanged suffix.
          tr.setSelection(
            Selection.fromJSON(tr.doc, defaultTransaction().selection.toJSON()),
          );
          // Only an explicit code toggle persists at the edge; merely moving there
          // or deleting a span must not switch the next text back into code.
          if (
            text &&
            composerSchema.marks.code.isInSet(editor.state.storedMarks ?? [])
          )
            tr.setStoredMarks(marks);
          const previous = editor.state;
          editor.dispatch(tr.scrollIntoView());
          // A typed delimiter converts in a second transaction: the third
          // character of a lone ``` or ~~~ line opens a code block at once, the
          // space after a lone block marker opens that block, and a
          // closing delimiter converts its inline span, and a space after an
          // emoticon such as :D types its emoji. One undo restores the
          // typed source, that character included, and the next keystroke never
          // merges into the conversion. Near maxLength the typed character
          // itself can be filtered out; then nothing converts. Completions
          // claim Space on keydown when a result has a spaceId, so that Space
          // never reaches this rule; a marker line has no completion trigger.
          if (
            from === to &&
            !markdownAsTyped() &&
            (composerFenceDelimiters.has(text) ||
              composerPrefixDelimiters.has(text) ||
              composerInlineDelimiters.has(text) ||
              (text === ")" && current.current.images)) &&
            !composing.current &&
            !editor.composing &&
            editor.state !== previous
          ) {
            const block =
              composerCodeFence(editor.state, text) ??
              composerBlockPrefix(
                editor.state,
                text,
                current.current.markdownMode,
              ) ??
              (current.current.emoticons
                ? composerEmoticon(editor.state, text)
                : null);
            const conversion = block ?? editor.state.tr;
            if (
              block ||
              (text === ")"
                ? applyDocumentImageInput(conversion)
                : applyComposerInlineInput(conversion, text))
            ) {
              const unconverted = editor.state;
              editor.dispatch(closeHistory(conversion).scrollIntoView());
              // Generated delimiters or escapes in the serialized form can
              // carry the conversion past maxLength, and the normalize filter
              // then drops it. Only a conversion that landed is its own undo
              // step; otherwise the next keystroke must not start a new group.
              if (editor.state !== unconverted) separateHistory = true;
            }
          }
          return true;
        },
        handleKeyDown(_view, event) {
          if (composing.current || event.isComposing || event.keyCode === 229)
            return false;
          const named = keyboardKey(event);
          const key = named.toLowerCase();
          if (tableTextSelection()) return handleTableKey(event, key);
          syncNativeSelection();
          const apple = isApplePlatform(navigator.platform);
          const primary = primaryModifier(event);
          plainPaste =
            primary &&
            event.shiftKey &&
            (key === "v" || (event.altKey && event.code === "KeyV"));
          if (apple && paragraphKey(event, named)) return true;
          if (primary && !event.altKey && !event.shiftKey && key === "a")
            return selectAll(editor.state, editor.dispatch);
          const pressed = (binding: ComposerFormatBinding) =>
            (key === binding.key ||
              event.code === `Digit${binding.key}` ||
              (event.altKey &&
                event.code === `Key${binding.key.toUpperCase()}`)) &&
            event.shiftKey === binding.shift &&
            event.altKey === !!binding.alt;
          const format =
            primary &&
            composerFormats.find((item) => formatBindings(item).some(pressed));
          if (
            format &&
            (current.current.markdownMode !== "document" ||
              format.mark !== "spoiler")
          ) {
            if (!event.repeat && !markdownAsTyped()) toggleFormat(format.mark);
            return true;
          }
          if (primary && !markdownAsTyped() && linkBindings.some(pressed)) {
            const edit = editLink();
            // Only selected text or an existing link makes the chord a link
            // edit. Select All in an empty draft is a non-empty ProseMirror
            // selection over the empty paragraph, and blank text links nothing,
            // so both leave ⌘K to Search.
            const { from, to } = editor.state.selection;
            const selected = /\S/.test(
              editor.state.doc.textBetween(from, to, "\n", "\ufffc"),
            );
            if (
              edit &&
              (edit.existing || selected) &&
              current.current.onEditLink
            ) {
              if (!event.repeat) current.current.onEditLink(edit);
              return true;
            }
          }
          if (historyShortcut(event, key)) return true;
          if (named === "ArrowLeft" || named === "ArrowRight") {
            if (
              !event.altKey &&
              !primary &&
              adjacent(named === "ArrowLeft", true, event.shiftKey)
            )
              return true;
          }
          // A code block that no textblock follows or precedes has nowhere for
          // the native caret to go past its edge: open a paragraph there.
          const direction = arrowDirections[named];
          const exit =
            current.current.markdownMode === "chat" &&
            direction &&
            !event.shiftKey &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            editable() &&
            composerCodeBlockExit(
              editor.state,
              direction === "right" || direction === "down",
            );
          if (exit && editor.endOfTextblock(direction)) {
            editor.dispatch(closeHistory(exit).scrollIntoView());
            return true;
          }
          // A caret key reported as a control character would be typed as that
          // character by the native path. Move the caret here instead.
          if (named !== event.key) return moveCaret(named, event);
          if (event.key === "Backspace" || event.key === "Delete") {
            const backspace = event.key === "Backspace";
            if (!editable()) return false;
            if (
              deleteSelection(editor.state, (tr) =>
                editor.dispatch(closeHistory(tr)),
              )
            )
              return true;
            if (event.altKey || primary) return false;
            if (selectAdjacentTable(backspace)) return true;
            adjacent(backspace, false, false);
            const { empty, $from } = editor.state.selection;
            if (
              backspace &&
              empty &&
              $from.parent.type.spec.code &&
              !$from.parentOffset
            ) {
              toggleFormat("code_block");
              return true;
            }
            const join =
              current.current.markdownMode === "chat"
                ? backspace
                  ? composerJoinBackward
                  : composerJoinForward
                : backspace
                  ? joinBackward
                  : joinForward;
            if (
              editable() &&
              join(
                editor.state,
                (tr) => editor.dispatch(closeHistory(tr)),
                editor,
              )
            )
              return true;
          }
          return false;
        },
        handleDOMEvents: {
          // A caret key moves the native caret, and ProseMirror adopts it on
          // the next selectionchange or keydown. Focus can leave first, for
          // example to a tab chosen right after the key, and ProseMirror skips
          // a selectionchange that arrives after blur. Adopt the caret now, so
          // a later return to the editor resumes where it was left.
          blur() {
            syncNativeSelection();
            // WebKitGTK can send Home/End back to a blurred editing root if
            // its native caret remains there, even with a scrollport focused.
            // Keep the saved editor caret, but release its native ownership.
            // A selected range stays available to copy or format after blur.
            // When the window itself loses focus (another app comes forward),
            // the editor stays the active element and keeps its caret: the
            // browser restores it on return, and since prosemirror-view 1.43
            // a click on the still-focused editor doesn't put it back.
            const selection = editor.dom.ownerDocument.getSelection();
            if (
              webKit() &&
              !editor.hasFocus() &&
              selection?.isCollapsed &&
              editor.dom.contains(selection.anchorNode)
            )
              selection.removeAllRanges();
            return false;
          },
          keyup() {
            plainPaste = false;
            return false;
          },
          mousedown() {
            flushTokens();
            replacedCaret = undefined;
            plainPaste = false;
            return false;
          },
          "buzz:paste-plain"() {
            plainPaste = true;
            return true;
          },
          click(_view, event) {
            // Composer links are editable text, never navigation targets.
            if (event.target instanceof Element && event.target.closest("a"))
              event.preventDefault();
            return false;
          },
          // Send/completion/cancel policy belongs to the host. ProseMirror's
          // default capture otherwise prevents Escape before React can cancel edits.
          keydown(_view, event) {
            flushTokens();
            if (replacedCaret !== undefined) {
              if (
                event.isComposing ||
                event.metaKey ||
                event.ctrlKey ||
                /^(Arrow|Home$|End$|Page)/.test(keyboardKey(event))
              )
                replacedCaret = undefined;
              else restoreReplacedCaret();
            }
            // Let the shortcut dispatcher see Command arrows before ProseMirror
            // captures them for caret movement in an empty message input.
            if (
              isApplePlatform(navigator.platform) &&
              isPlainCommandArrow(event) &&
              !event.isComposing &&
              !composing.current &&
              event.keyCode !== 229 &&
              isEmptyForShortcuts()
            ) {
              // History can decline the key: nothing that way, or Back or
              // Forward rebound. Then a caret key that WebKit reported as a
              // control character still moves the caret instead of typing it.
              const named = keyboardKey(event);
              if (named !== event.key)
                editor.dom.ownerDocument.defaultView?.addEventListener(
                  "keydown",
                  (late) => {
                    if (late !== event || event.defaultPrevented) return;
                    event.preventDefault();
                    syncNativeSelection();
                    moveCaret(named, event);
                  },
                  { once: true },
                );
              return true;
            }
            return (
              (event.key === "Enter" || event.key === "Escape") &&
              !event.isComposing &&
              !composing.current
            );
          },
          compositionstart() {
            flushTokens();
            replacedCaret = undefined;
            return false;
          },
          beforeinput(_view, event) {
            if (tableTextSelection()) {
              if (
                event.inputType === "historyUndo" ||
                event.inputType === "historyRedo"
              )
                historyCommand(event.inputType === "historyRedo");
              event.preventDefault();
              return true;
            }
            flushTokens();
            restoreReplacedCaret();
            // Native insertion can restore focus before its input/selectionchange
            // events. That focus must not overwrite the just-advanced caret.
            // Hold until the task ends: ProseMirror reads the inserted text in
            // a microtask, and a focus before that read would restore the caret
            // from before the character ("any" typed as "nya").
            nativeEditing.current = true;
            setTimeout(() => {
              nativeEditing.current = false;
            });
            if (!event.isComposing) syncNativeSelection();
            if (
              event.inputType === "insertReplacementText" &&
              !event.isComposing
            )
              rememberReplacedCaret(event);
            // The host's native text-input path can commit a caret key as a
            // control character (Right Arrow arrives as U+001D, or as AppKit's
            // U+F703) typed as text. Cancel it before the DOM changes;
            // handleTextInput refuses what arrives anyway.
            if (
              event.inputType === "insertText" &&
              event.cancelable &&
              controlCharacterText(event.data)
            ) {
              event.preventDefault();
              return true;
            }
            if (event.inputType.startsWith("delete")) {
              separateHistory = true;
              // Some native deletion commands arrive without a keydown. A selected
              // range still belongs to ProseMirror, especially across block nodes.
              if (
                event.cancelable &&
                !event.isComposing &&
                !composing.current &&
                editable() &&
                (deleteSelection(editor.state, (tr) =>
                  editor.dispatch(closeHistory(tr)),
                ) ||
                  selectAdjacentTable(event.inputType.endsWith("Backward")))
              ) {
                event.preventDefault();
                return true;
              }
              if (editor.dom.ownerDocument.getSelection()?.isCollapsed)
                adjacent(event.inputType.endsWith("Backward"), false, false);
            }
            const format = inlineFormats.find(
              (item) => item.inputType === event.inputType,
            );
            if (format) {
              event.preventDefault();
              if (!markdownAsTyped()) toggleFormat(format.mark);
              return true;
            }
            if (event.inputType.startsWith("history")) {
              event.preventDefault();
              historyCommand(event.inputType === "historyRedo");
              return true;
            }
            return false;
          },
          copy(_view, event) {
            if (copyTableText(event)) return true;
            if (nothingToCopy(event)) return true;
            copySelection(event);
            return true;
          },
          cut(_view, event) {
            if (copyTableText(event)) return true;
            if (nothingToCopy(event)) return true;
            flushTokens();
            copySelection(event);
            if (editable())
              editor.dispatch(closeHistory(editor.state.tr.deleteSelection()));
            return true;
          },
          paste(_view, event) {
            event.preventDefault();
            if (tableTextSelection()) return true;
            flushTokens();
            const raw = plainPaste;
            plainPaste = false;
            // File paste belongs to the host attachment capture; never replace text.
            if (pastedFiles(event.clipboardData).length) return true;
            const plain = event.clipboardData?.getData("text/plain") ?? "";
            // Raw text replaces the selection with the caret's marks: no copied
            // structure, links, selection linking, URL spacing or recipients.
            if (raw) {
              if (plain) insertPastedText(plain);
              return true;
            }
            const code = editor.state.selection.$from.parent.type.spec.code;
            if (
              !code &&
              event.clipboardData &&
              current.current.onSemanticPaste?.(event.clipboardData)
            )
              return true;
            // Code takes visible text verbatim; prose preserves copied web links.
            const html = event.clipboardData?.getData("text/html") ?? "";
            if (
              current.current.preservePlainTextLineBreaks &&
              !html &&
              /[\r\n]/.test(plain)
            ) {
              insertPastedText(plain);
              return true;
            }
            const hasPlain =
              !!plain || event.clipboardData?.types?.includes("text/plain");
            const copy = code
              ? undefined
              : buzzCopyDocument(
                  html,
                  current.current.markdownMode,
                  !!current.current.images,
                );
            // Unformatted prose takes the text path: it inherits the caret's
            // marks and the link spacing below. Structure pastes as nodes.
            const paragraph = copy?.childCount === 1 ? copy.firstChild : null;
            const prose =
              paragraph?.type === composerSchema.nodes.paragraph &&
              paragraph.childCount <= 1 &&
              (paragraph.firstChild?.isText ?? true) &&
              !paragraph.firstChild?.marks.length
                ? paragraph.textContent
                : copy && markdownAsTyped()
                  ? flattenedSource(copy)
                  : undefined;
            const { $from, $to } = editor.state.selection;
            if (
              current.current.markdownMode === "document" &&
              $from.sameParent($to) &&
              $from.parent.type === composerSchema.nodes.paragraph &&
              $from.parent.content.content.some(
                (node) => node.isText && /[\r\n]/.test(node.textContent),
              ) &&
              (hasPlain || prose !== undefined)
            ) {
              // A fragment of raw source can parse as blocks or soft-broken prose.
              // Keep it literal inside its raw destination instead of reparsing it.
              const text = hasPlain ? plain : prose;
              if (text) insertPastedText(text);
              return true;
            }
            if (copy && prose === undefined) {
              // Only the pasted content is offered: an item-start paste lands
              // after the item's text, whose display-only links stay so.
              const inserted = insertDocument(copy);
              if (inserted) {
                const after = projection();
                promoteRecipients(
                  after.source(inserted.from),
                  after.source(inserted.to),
                );
              }
              return true;
            }
            const source = projection(),
              start = source.source(editor.state.selection.from),
              end = source.source(editor.state.selection.to);
            const copiedPlain = hasPlain ? plain : undefined;
            const convertsHtml = !code && prose === undefined;
            const tableMarkdown =
              convertsHtml &&
              externalTableMarkdown(
                html,
                copiedPlain,
                current.current.maxLength,
              );
            const table = tableMarkdown
              ? ownBlockSource(tableMarkdown)
              : undefined;
            const external = convertsHtml
              ? (table ?? externalLinkMarkdown(html, copiedPlain))
              : undefined;
            const text = (!code && (prose ?? external)) || plain || "";
            if (!text) return true;
            const fallbackPlain =
              external && hasPlain && plain && external !== plain
                ? plain
                : undefined;
            // A bare URL pasted over selected text links the selection, as other
            // editors do. editLink() owns the guards (code, resources, unsafe
            // URLs, limits); when it declines, the paste replaces as before.
            // Like the Link dialog, a selection inside a longer link re-targets
            // the whole link, while one crossing its edge splits it. Mentions
            // at the selection's edges stay outside the link.
            const url = text.trim().replace(/^<(.*)>$/, "$1");
            if (!code && !markdownAsTyped() && !editor.state.selection.empty) {
              const bare = (value: string) => {
                let whole = false;
                messageLinkParts(value, undefined, (start, end, href) => {
                  if (start === 0 && end === value.length && href === value)
                    whole = true;
                });
                return whole;
              };
              const range = unmentionedSelection();
              const edit =
                bare(url) && (!range || range.from < range.to)
                  ? linkEdit(range)
                  : null;
              // A whitespace-only label is not a link the timeline recognises,
              // and pasting over a selected URL swaps it rather than labelling it.
              if (
                edit?.text.trim() &&
                !bare(edit.text.trim()) &&
                edit.save(edit.text, url)
              )
                return true;
            }
            const pasteText = (
              candidate: string,
              onTooLong: (() => void) | undefined,
            ) => {
              let value = candidate;
              let link = false;
              if (!code)
                messageLinkParts(value, undefined, (start, end) => {
                  if (start === 0 && end === value.length) link = true;
                });
              const reuse = link && source.draft.text[end] === " ";
              if (
                link &&
                !reuse &&
                source.draft.text.length - (end - start) + value.length <
                  current.current.maxLength
              )
                value += " ";
              if (
                !code &&
                current.current.markdownMode === "document" &&
                value.trim()
              ) {
                const draft = documentEditorDraft(
                  value,
                  !!current.current.images,
                );
                if (draft.document) {
                  const parsed = readComposerDocument(draft, [], "document");
                  const paragraph =
                    parsed.childCount === 1 ? parsed.firstChild : null;
                  // Fallback blocks keep embedded source newlines; supported prose
                  // has already folded them and still inherits the caret's marks.
                  if (
                    paragraph?.type === composerSchema.nodes.paragraph &&
                    paragraph.childCount <= 1 &&
                    (paragraph.firstChild?.isText ?? true) &&
                    !paragraph.firstChild?.marks.length
                  )
                    return !!insertPastedText(
                      /[\r\n]/.test(paragraph.textContent)
                        ? value
                        : value.replace(/\r\n?|\n/g, " "),
                      onTooLong,
                    );
                  return !!insertDocument(parsed, onTooLong);
                }
              }
              if (!insertPastedText(value, onTooLong)) return false;
              const inserted = projection().source(editor.state.selection.to);
              if (reuse) {
                const pos = editor.state.selection.to + 1;
                editor.dispatch(
                  editor.state.tr.setSelection(
                    TextSelection.create(editor.state.doc, pos),
                  ),
                );
              }
              promoteRecipients(
                start,
                inserted,
                !copy && html
                  ? { html, plain: hasPlain ? plain : value }
                  : undefined,
              );
              return true;
            };
            const silentTooLong = current.current.onPasteTooLong
              ? () => {}
              : undefined;
            const pasteConverted = () =>
              pasteText(
                text,
                fallbackPlain ? silentTooLong : current.current.onPasteTooLong,
              );
            if (
              !(table ? pasteUnmarked(pasteConverted) : pasteConverted()) &&
              fallbackPlain
            )
              pasteText(fallbackPlain, current.current.onPasteTooLong);
            return true;
          },
          drop(_view, event) {
            event.preventDefault();
            return true;
          },
        },
        handleClickOn(_view, _pos, node, pos, event, direct) {
          if (!direct || node.type.name !== "token" || event.shiftKey)
            return false;
          editor.dispatch(
            editor.state.tr.setSelection(
              TextSelection.create(editor.state.doc, pos + node.nodeSize),
            ),
          );
          editor.focus();
          return true;
        },
        handleDoubleClickOn(_view, _pos, node, pos, _event, direct) {
          if (!direct || node.type.name !== "token") return false;
          editor.dispatch(
            editor.state.tr.setSelection(
              TextSelection.create(editor.state.doc, pos, pos + node.nodeSize),
            ),
          );
          editor.focus();
          return true;
        },
        handleTripleClick(_view, pos) {
          const source = projection();
          const { start, end } = lineBounds(
            source.draft.text,
            source.source(pos),
          );
          // Include the line's break, as native triple click does.
          setRange(start, Math.min(end + 1, source.draft.text.length));
          return true;
        },
      },
    );
    view.current = editor;
    const root = editor.dom as ComposerInputElement;
    Object.defineProperties(root, {
      isEmptyForShortcuts: { configurable: true, value: isEmptyForShortcuts },
      value: {
        configurable: true,
        get: () => projection().draft.text,
        set: (text: string) => {
          if (text.length <= current.current.maxLength)
            editor.dispatch(
              editor.state.tr.replaceWith(
                0,
                editor.state.doc.content.size,
                composerSchema.nodes.paragraph.create(
                  null,
                  text ? composerSchema.text(text) : undefined,
                ),
              ),
            );
        },
      },
      selectionStart: {
        configurable: true,
        get: () => projection().source(editor.state.selection.from),
      },
      selectionEnd: {
        configurable: true,
        get: () => projection().source(editor.state.selection.to),
      },
      selectionDirection: {
        configurable: true,
        get: () =>
          editor.state.selection.anchor > editor.state.selection.head
            ? "backward"
            : "forward",
      },
      disabled: { configurable: true, get: () => current.current.disabled },
      readOnly: {
        configurable: true,
        get: () => !editable(),
        set: (next: boolean) => {
          locked.current = next;
          editor.setProps({ editable });
        },
      },
      setSelectionRange: { configurable: true, value: setRange },
      insertText: { configurable: true, value: insert },
      replaceRecipients: { configurable: true, value: replaceRecipients },
      insertPendingMention: {
        configurable: true,
        value: insertPendingMention,
      },
      settlePendingMention: {
        configurable: true,
        value: settlePendingMention,
      },
      extendPendingMention: {
        configurable: true,
        value: extendPendingMention,
      },
      insertResource: { configurable: true, value: insertResource },
      insertToken: { configurable: true, value: insertToken },
      insertChip: { configurable: true, value: insertChip },
      restoreChips: { configurable: true, value: restoreChips },
      removeChips: { configurable: true, value: removeChips },
      updateChips: { configurable: true, value: updateChips },
      toggleFormat: { configurable: true, value: toggleFormat },
      insertLineBreak: {
        configurable: true,
        value: (kind?: "paragraph" | "hard") => {
          if (!editable() || composing.current || editor.composing)
            return false;
          // Mac WebKit can keep painting a stale caret after a line break:
          // https://discuss.prosemirror.net/t/ghost-cursor-on-safari/9074
          // Clear the focused editor's native caret so ProseMirror re-adds it
          // while rendering the line break (or on focus below if the edit is
          // rejected), as prosemirror-view itself did on Safari before 5daf445
          // (1.41.0). Remove once upstream repaints it.
          if (editor.state.selection.empty && editor.hasFocus() && macWebKit())
            editor.dom.ownerDocument.getSelection()?.removeAllRanges();
          let tr: Transaction | undefined;
          const parent = editor.state.selection.$from.parent;
          // Only H1 and H2 have a multiline CommonMark representation.
          const paragraphBreak =
            kind === "paragraph" ||
            (kind === "hard" &&
              parent.type === composerSchema.nodes.heading &&
              parent.attrs.level > 2);
          if (
            editor.state.selection instanceof NodeSelection &&
            editor.state.selection.node.type === table
          ) {
            const next = editor.state.tr;
            if (apply(next, createParagraphNear)) tr = next;
          } else if (kind === "hard" && !paragraphBreak)
            tr = parent.type.spec.code
              ? editor.state.tr.insertText("\n")
              : editor.state.tr.replaceSelectionWith(
                  composerSchema.nodes.hard_break.create(),
                );
          else {
            tr = composerBlockLineBreak(editor.state);
            if (!tr && paragraphBreak) {
              const next = editor.state.tr;
              if (apply(next, splitBlockKeepMarks)) tr = next;
            }
          }
          if (tr) editor.dispatch(closeHistory(tr).scrollIntoView());
          const inserted = !!tr || insert("\n");
          editor.focus();
          return inserted;
        },
      },
      convertEmoticon: {
        configurable: true,
        value: () => {
          if (
            !current.current.emoticons ||
            !editable() ||
            composing.current ||
            editor.composing
          )
            return false;
          const tr = composerEmoticon(editor.state, "");
          if (!tr) return false;
          editor.dispatch(closeHistory(tr).scrollIntoView());
          // Typing after an unsent Enter is its own step, as after Space.
          separateHistory = true;
          return true;
        },
      },
      editLink: { configurable: true, value: editLink },
      insertQuote: { configurable: true, value: insertQuote },
      removeRecipient: { configurable: true, value: removeRecipient },
      undo: { configurable: true, value: historyCommand },
      checkpoint: {
        configurable: true,
        value: () => {
          flushTokens();
          const saved = editor.state;
          const savedDraft = emitted.current;
          const savedPlain = [...plain.current];
          const savedSeparateHistory = separateHistory;
          return () => {
            if (view.current !== editor) return;
            plain.current = savedPlain;
            pendingTokens = [];
            separateHistory = savedSeparateHistory;
            emitted.current = savedDraft;
            editor.updateState(saved);
            tokenViews();
            selected();
          };
        },
      },
      reset: {
        configurable: true,
        value: (next: MentionDraft) => api.current?.sync(next, true),
      },
      shownAnnotations: {
        configurable: true,
        get: () => shownAnnotations(editor.state),
      },
      annotationObservation: {
        configurable: true,
        value: () => {
          if (
            view.current !== editor ||
            !editable() ||
            composing.current ||
            editor.composing ||
            !editor.hasFocus()
          )
            return null;
          // One object per document, so a publication for it stays current.
          const doc = editor.state.doc;
          if (observed?.doc !== doc)
            observed = {
              doc,
              value: Object.freeze({
                revision: annotationRevision(doc),
                text: projection().draft.text,
                prose: Object.freeze(proseSpans(doc)),
              }),
            };
          return observed.value;
        },
      },
      showAnnotations: {
        configurable: true,
        value: (revision: number, marks: readonly AnnotationMark[]) => {
          // Owners may clear their marks after the editor has unmounted.
          if (view.current !== editor) return !marks.length;
          if (
            marks.length &&
            (!editable() || composing.current || editor.composing)
          )
            return false;
          const tr = showAnnotations(editor.state, revision, marks);
          if (tr) editor.dispatch(tr);
          return !!tr || !marks.length;
        },
      },
      replaceAnnotation: {
        configurable: true,
        value: (
          revision: number,
          target: { start: number; end: number; text: string },
          replacement: string,
        ) => {
          if (
            view.current !== editor ||
            !editable() ||
            composing.current ||
            editor.composing
          )
            return false;
          const tr = replaceAnnotation(
            editor.state,
            revision,
            target,
            replacement,
          );
          if (!tr) return false;
          const before = editor.state;
          editor.dispatch(tr.scrollIntoView());
          if (editor.state === before) return false;
          // Typing after the replacement starts its own undo step.
          separateHistory = true;
          editor.focus();
          return true;
        },
      },
    });
    openAnnotation.current = (position: number) => {
      const mark = annotationAt(editor.state, position);
      const open = current.current.onAnnotationMenu;
      if (
        !mark ||
        !open ||
        !editable() ||
        composing.current ||
        editor.composing
      )
        return false;
      const source = projectComposerDocument(editor.state.doc);
      const from = source.position(mark.start),
        to = source.position(mark.end, -1);
      open({
        revision: annotationRevision(editor.state.doc),
        mark,
        anchor: {
          getBoundingClientRect() {
            try {
              const start = editor.coordsAtPos(from, 1),
                end = editor.coordsAtPos(to, -1);
              const left = Math.min(start.left, end.left);
              return new DOMRect(
                left,
                start.top,
                Math.max(start.right, end.right) - left,
                Math.max(start.bottom, end.bottom) - start.top,
              );
            } catch {
              return editor.dom.getBoundingClientRect();
            }
          },
        },
      });
      return true;
    };
    api.current = {
      settleHeld() {
        // ProseMirror skips its own compositionend handler while the view is
        // not editable, as during a send, and leaves its `composing` set until
        // the next click. The composition has ended all the same, so the
        // replay, like the hold above, does not consult that flag.
        for (const held of heldSettles.current.splice(0))
          held.resolve(held.apply());
      },
      indent(outdent) {
        if (!editable()) return false;
        syncNativeSelection();
        return (outdent ? liftListItem : sinkListItem)(
          composerSchema.nodes.list_item,
        )(editor.state, (tr) => editor.dispatch(closeHistory(tr)));
      },
      sync(next, reset = false) {
        if (!reset) {
          const current = projection().draft;
          if (
            (next.document === current.document &&
              next.text === current.text &&
              next.recipients === current.recipients &&
              next.pending === current.pending) ||
            JSON.stringify(next) === JSON.stringify(current)
          )
            return;
        }
        plain.current = [];
        pendingTokens = [];
        const doc = readComposerDocument(
          next,
          current.current.decorationsFor(next),
          current.current.markdownMode,
        );
        if (reset) {
          separateHistory = false;
          editor.updateState(state(doc));
        } else
          editor.dispatch(
            closeHistory(
              editor.state.tr.replaceWith(
                0,
                editor.state.doc.content.size,
                doc.content,
              ),
            ),
          );
        emitted.current = next;
        tokenViews();
        selected();
      },
    };
    ref.current = root;
    tokenViews();
    selected();
    return () => {
      released = true;
      ref.current = null;
      view.current = null;
      api.current = null;
      openAnnotation.current = undefined;
      composing.current = false;
      for (const held of heldSettles.current.splice(0)) held.resolve(false);
      // Destroy removes editing attributes. Wait until React detaches the
      // focused node so this does not trigger layout during the commit.
      const destroy = () => {
        if (pendingDestroy.current !== destroy) return;
        pendingDestroy.current = undefined;
        editor.destroy();
      };
      pendingDestroy.current = destroy;
      queueMicrotask(destroy);
    };
  }, [ref]);

  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor) return;
    if (draft !== emitted.current && !composing.current)
      api.current?.sync(draft);
    // setProps recomputes the decorations and root attributes that read these
    // committed props.
    current.current.placeholder = placeholder;
    current.current.autocorrect = autocorrect;
    editor.setProps({ editable: () => !disabled && !locked.current });
  }, [draft, disabled, placeholder, autocorrect]);

  const projection =
    view.current && projectComposerDocument(view.current.state.doc);
  const decorations = projection ? decorationsFor(projection.draft) : [];
  const decorationRanges = JSON.stringify(
    decorations.map(({ start, end, editAsText }) => [start, end, editAsText]),
  );
  useLayoutEffect(() => {
    // Palette/directory arrivals can make existing prose renderable without a
    // keystroke. Reconcile via the same token normalizer, outside undo history.
    const editor = view.current;
    if (editor)
      editor.dispatch(
        editor.state.tr
          .setMeta("composer-decorations", decorationRanges)
          .setMeta("addToHistory", false),
      );
  }, [decorationRanges]);
  useLayoutEffect(() => {
    // Node views survive CSS-module hot updates; keep their imperative hosts
    // on the current class just like React-owned editor elements.
    for (const host of hosts.current.keys()) host.className = tokenClassName;
  }, [tokenClassName]);
  useLayoutEffect(() => {
    // Token portals acquire their real geometry at React commit, after the
    // transaction's first scroll. Keep the same editor-owned caret visible.
    if (!scrollAfterTokens.current) return;
    scrollAfterTokens.current = false;
    const editor = view.current;
    if (editor?.hasFocus()) editor.dispatch(editor.state.tr.scrollIntoView());
  });
  // A chip's own details remove that chip, never a later one with the same
  // id: a host ProseMirror destroyed has left the draft. An update in place
  // keeps the host.
  const removeHost = (element: HTMLElement) => {
    const editor = view.current;
    const host = hosts.current.get(element);
    if (!editor?.editable || !host || composing.current || editor.composing)
      return false;
    const pos = host.position();
    const node = pos === undefined ? null : editor.state.doc.nodeAt(pos);
    if (pos === undefined || node?.type.name !== "token") return false;
    const to = pos + node.nodeSize;
    const tr = closeHistory(editor.state.tr);
    const next = Math.min(to + 1, tr.doc.content.size);
    tr.delete(pos, tr.doc.textBetween(to, next) === " " ? next : to);
    editor.dispatch(tr);
    // Typing right after is an undo step of its own, as after an insert.
    editor.dispatch(closeHistory(editor.state.tr));
    return true;
  };
  // Closing a chip's details returns the caret to right after the chip. A
  // chip its own details just removed leaves the caret where it was.
  const caretAfter = (
    position: () => number | undefined,
    was?: number | undefined,
  ) => {
    const editor = view.current;
    if (!editor?.editable) return false;
    const pos = position();
    const node = pos === undefined ? null : editor.state.doc.nodeAt(pos);
    const { doc } = editor.state;
    const selection =
      pos !== undefined && node?.type.name === "token"
        ? TextSelection.create(doc, pos + node.nodeSize)
        : was !== undefined
          ? TextSelection.near(doc.resolve(Math.min(was, doc.content.size)))
          : undefined;
    if (!selection) return false;
    editor.dispatch(editor.state.tr.setSelection(selection));
    editor.focus();
    return true;
  };
  let tableImagesRemaining = MARKDOWN_IMAGE_LIMIT - imageHosts.current.size;
  const tables = [...tableHosts.current].map(([element, { key, source }]) => {
    const imageLimit = tableImagesRemaining;
    if (images && imageLimit > 0 && source.includes("!["))
      tableImagesRemaining -= Math.min(imageLimit, parseGfm(source).imageCount);
    return createPortal(
      <DocumentTable source={source} images={images} imageLimit={imageLimit} />,
      element,
      `table-${key}`,
    );
  });
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: ProseMirror owns this native editing surface. */}
      <div
        {...events}
        ref={mount}
        role="textbox"
        data-composer-input=""
        aria-multiline="true"
        aria-label={events["aria-label"] ?? placeholder}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : 0}
        className={`ProseMirror ${styles.input ?? ""}`}
        onPointerDown={(event) => {
          pointing.current = true;
          events.onPointerDown?.(event as never);
        }}
        onPointerUp={(event) => {
          pointing.current = false;
          events.onPointerUp?.(event as never);
        }}
        onFocus={(event) => {
          // Returning by keyboard or a host's focus handoff (such as choosing
          // its tab) resumes the editor's own caret. Mac WebKit can otherwise
          // keep painting the native caret from before the editor was hidden;
          // see insertLineBreak. A pointer places its own caret.
          const editor = view.current;
          if (
            !pointing.current &&
            !nativeEditing.current &&
            editor &&
            event.target === event.currentTarget
          ) {
            if (macWebKit())
              editor.dom.ownerDocument.getSelection()?.removeAllRanges();
            editor.focus();
          }
          events.onFocus?.(event as never);
        }}
        onKeyDown={(event) => {
          if (
            composing.current ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return;
          events.onKeyDown?.(event as KeyboardEvent<ComposerInputElement>);
          const apple = isApplePlatform(navigator.platform);
          if (
            !event.defaultPrevented &&
            event.key === "." &&
            (apple
              ? event.metaKey && !event.ctrlKey
              : event.ctrlKey && !event.metaKey) &&
            !event.altKey &&
            !event.shiftKey &&
            view.current &&
            openAnnotation.current?.(view.current.state.selection.head)
          )
            event.preventDefault();
          // After the host, which claims Tab to accept a completion.
          if (
            !event.defaultPrevented &&
            event.key === "Tab" &&
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            api.current?.indent(event.shiftKey)
          )
            event.preventDefault();
          if (!event.defaultPrevented && event.key === "Enter") {
            event.preventDefault();
            ref.current?.insertLineBreak();
          }
          // After the host, which claims Up and Down for a completion list.
          if (
            !event.defaultPrevented &&
            view.current &&
            crossTokenLine(view.current, hosts.current, event.key, event)
          )
            event.preventDefault();
        }}
        onContextMenu={(event) => {
          const editor = view.current;
          const target =
            event.target instanceof Element
              ? event.target.closest("[data-annotation]")
              : null;
          if (
            editor &&
            target &&
            editor.dom.contains(target) &&
            openAnnotation.current?.(editor.posAtDOM(target, 0))
          )
            event.preventDefault();
          events.onContextMenu?.(event as never);
        }}
        onCompositionStart={(event) => {
          composing.current = true;
          events.onCompositionStart?.(event as never);
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          // ProseMirror reads the composition's final DOM records in a
          // microtask queued by its own compositionend handler, which ran
          // first; a settle dispatched before that flush would rewrite the
          // text node those records point at and lose the committed text.
          const composingEditor = api.current;
          queueMicrotask(() => {
            if (api.current === composingEditor) composingEditor?.settleHeld();
          });
          events.onCompositionEnd?.(event as never);
        }}
      />
      {tables}
      {[...imageHosts.current].map(([element, { key, node }]) =>
        createPortal(
          images && !composerSchema.marks.code.isInSet(node.marks) ? (
            <MarkdownImage
              src={node.attrs.url}
              alt={node.attrs.alt}
              title={node.attrs.title ?? undefined}
              images={images}
            />
          ) : (
            node.attrs.source
          ),
          element,
          `image-${key}`,
        ),
      )}
      {[...hosts.current].map(([element, host]) => {
        const position = host.position();
        const source =
          position === undefined ? undefined : projection?.source(position);
        const decoration = decorations.find(
          (item) =>
            item.start === source &&
            item.end === (source ?? 0) + host.source.length,
        );
        return createPortal(
          // Host-owned artwork: restore never depends on the providing plugin.
          host.semantic?.kind === "skill" ? (
            <ComposerSkillChip
              token={host.semantic}
              returnCaret={() => caretAfter(host.position)}
            />
          ) : host.semantic?.kind === "plugin" && renderChip ? (
            renderChip(
              host.semantic,
              () => caretAfter(host.position, position),
              () => removeHost(element),
            )
          ) : host.semantic ? (
            <InlineChipFrame
              kind={host.semantic.kind}
              label={host.semantic.label}
              aria-label={composerTokenName(host.semantic)}
            />
          ) : host.pending ? (
            <InlineChip
              address={{ kind: "person", id: host.pending.id }}
              face={{
                label: host.pending.name,
                loading: true,
                resolved: false,
              }}
              interactive={false}
            />
          ) : host.resource ? (
            <>
              <span className="sr-only">Resource: </span>
              <span className={styles.resource}>{host.resource.label}</span>
            </>
          ) : (
            (decoration?.content ?? host.source)
          ),
          element,
          host.key,
        );
      })}
    </>
  );
}
