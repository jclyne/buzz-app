import type { ConversationExtensions } from "../conversation/contracts";
import {
  useGutterMarks,
  matchingGutterMark,
  GutterMarkBadge,
} from "../conversation/GutterMark";
import { SurfaceButton } from "../../shared/design-system/ui/SurfaceButton";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { ChannelMessage, Profile } from "../relay/contracts";
import type { RelaySession } from "../relay/session";
import { useChannelIdentityNames } from "../identity-names/react";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import { PreviewCard } from "../../shared/design-system/ui/PreviewCard";
import { avatarMedia } from "../../shared/avatar-source";
import { formatTime } from "../../shared/datetime";
import { useMessageDensity } from "../../shared/theme/message-density";
import { threadTitleText } from "./thread-title-line";
import type {
  GutterArrivalSide,
  GutterArrivalState,
} from "./gutter-arrival-preview";
import type { ArrivalPauseSource } from "./use-gutter-arrival-preview";
import { GutterArrivalCallout } from "./GutterArrivalCallout";
import {
  effectiveMessageAuthor,
  gutterRunRowSide,
  isVerifiedRelay,
} from "./activity-groups";
import { withoutRelayNotice } from "../relay/relayed-from";
import { useReferenceDirectory } from "./ReferenceText";
import styles from "./GutterMarkRun.module.css";

/** Text boxes at the edge of a compact row, rather than its full-width block.
 * Only rows beside a gutter mark pay for a Range or a resize subscription. */
function textEdge(row: HTMLElement, last: boolean) {
  const boxes: DOMRect[] = [];
  const walker = document.createTreeWalker(
    row.querySelector("[data-message-action-anchor]") ?? row,
    NodeFilter.SHOW_TEXT,
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (typeof range.getClientRects === "function")
      boxes.push(
        ...Array.from(range.getClientRects()).filter(
          (box) => box.width > 0 && box.height > 0,
        ),
      );
  }
  if (!boxes.length) return;
  const edge = last
    ? Math.max(...boxes.map((box) => box.bottom))
    : Math.min(...boxes.map((box) => box.top));
  return {
    edge,
    right: Math.max(
      ...boxes
        .filter((box) => Math.abs((last ? box.bottom : box.top) - edge) < 3)
        .map((box) => box.right),
    ),
  };
}

type Gap = { before: number; after: number; left: number; right: number };

const clips = (style: CSSStyleDeclaration) =>
  style.overflowX !== "visible" ||
  style.overflowY !== "visible" ||
  style.clipPath !== "none" ||
  style.clip !== "auto";
const painted = (element: Element, style: CSSStyleDeclaration) =>
  style.visibility === "visible" &&
  (/^(img|svg|video|canvas)$/i.test(element.tagName) ||
    // Computed colors drop an opaque alpha, so only a written zero alpha is
    // transparent; three channels ending in 0 are an opaque color.
    !/^(?:transparent|rgba\([^)]*,\s*0\)|[^)]*\/\s*0\))$/.test(
      style.backgroundColor,
    ) ||
    style.backgroundImage !== "none" ||
    style.boxShadow !== "none" ||
    Number.parseFloat(style.borderTopWidth) > 0 ||
    Number.parseFloat(style.borderBottomWidth) > 0);

/** The edge of a neighboring row's painted content within a horizontal band:
 * text, media and boxes with a fill, border or shadow, such as a bubble, a
 * relayed line's pill or a thread summary. Popovers float above the timeline,
 * and hidden or clipped parts (screen reader text, an ellipsis's overflow)
 * paint nothing there, so none of them count. */
function paintedEdge(
  row: HTMLElement,
  band: { left: number; right: number },
  last: boolean,
) {
  const styles = new Map<Element, CSSStyleDeclaration>();
  const style = (element: Element) => {
    let computed = styles.get(element);
    if (!computed) {
      computed = getComputedStyle(element);
      styles.set(element, computed);
    }
    return computed;
  };
  let edge: number | undefined;
  const add = (from: Element, box: DOMRect) => {
    let { left, right, top, bottom } = box;
    for (
      let parent: Element | null = from;
      parent && parent !== row.parentElement;
      parent = parent.parentElement
    ) {
      if (!clips(style(parent))) continue;
      const clip = parent.getBoundingClientRect();
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
    // A 1px box is how visually hidden text keeps its place.
    if (right - left <= 1 || bottom - top <= 1) return;
    if (right <= band.left || left >= band.right) return;
    const at = last ? bottom : top;
    edge =
      edge === undefined ? at : last ? Math.max(edge, at) : Math.min(edge, at);
  };
  const walker = document.createTreeWalker(
    row,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (node.nodeType === Node.TEXT_NODE)
          return node.textContent?.trim()
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT;
        const element = node as Element;
        if (element.hasAttribute("popover")) return NodeFilter.FILTER_REJECT;
        const computed = style(element);
        if (computed.display === "none" || computed.opacity === "0")
          return NodeFilter.FILTER_REJECT;
        if (!clips(computed)) return NodeFilter.FILTER_ACCEPT;
        // A clipping box bounds everything inside it: skip a subtree outside
        // the band, or one that can't move the edge. A painted one counts
        // whole, so a long code block isn't walked line by line.
        const box = element.getBoundingClientRect();
        if (box.right <= band.left || box.left >= band.right)
          return NodeFilter.FILTER_REJECT;
        if (painted(element, computed)) {
          add(element, box);
          return NodeFilter.FILTER_REJECT;
        }
        return edge !== undefined &&
          (last ? box.bottom <= edge : box.top >= edge)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT;
      },
    },
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (node.nodeType === Node.TEXT_NODE) {
      if (!parent || style(parent).visibility !== "visible") continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (typeof range.getClientRects === "function")
        for (const box of Array.from(range.getClientRects())) add(parent, box);
      continue;
    }
    const element = node as Element;
    const box = element.getBoundingClientRect();
    if (box.right <= band.left || box.left >= band.right) continue;
    if (painted(element, style(element))) add(element, box);
  }
  return edge;
}

/** Distance from `node`'s bottom edge (`y + total`) to a vertical edge inside
 * a sibling list item below it, measured via settled list-item geometry so an
 * asynchronous virtualizer reposition cannot feed stale padding deltas back
 * into `gap.after`. */
function settledBelowOffset(
  node: HTMLElement,
  target: Element,
  edge: number,
  y: number,
  total: number,
) {
  const nodeLi = node.closest("li");
  const targetLi = target.closest("li");
  if (
    nodeLi &&
    targetLi &&
    targetLi !== nodeLi &&
    nodeLi.parentElement === targetLi.parentElement
  ) {
    let between = 0;
    for (
      let sibling = nodeLi.nextElementSibling;
      sibling;
      sibling = sibling.nextElementSibling
    ) {
      if (sibling === targetLi) {
        return (
          Math.max(0, nodeLi.getBoundingClientRect().bottom - (y + total)) +
          between +
          (edge - targetLi.getBoundingClientRect().top)
        );
      }
      between += sibling.getBoundingClientRect().height;
    }
  }
  return edge - y - total;
}

/** Keeps each mark, count chip and badge included, off what borders its seam:
 * the neighboring rows' painted content, a divider above the run and the New
 * messages line. The seam measurement places marks first; this only moves a
 * mark that would overlap, so other placements are unchanged. */
function clearObstacles(
  list: HTMLElement,
  node: HTMLElement,
  before: HTMLElement | undefined,
  after: HTMLElement | undefined,
  y: number,
  total: number,
  gap: Gap,
) {
  const clear = 2;
  const lineNode = list.querySelector("[data-new-messages-boundary]");
  const line = lineNode?.getBoundingClientRect();
  // Dividers draw their rules with pseudo elements, so they count whole.
  const siblings = [...(node.parentElement?.children ?? [])];
  const dividers = siblings
    .slice(0, siblings.indexOf(node))
    .map((divider) => divider.getBoundingClientRect());
  for (const mark of node.querySelectorAll<HTMLElement>(
    ":scope > [data-gutter-side]",
  )) {
    const side = mark.dataset.gutterSide as "left" | "right";
    const pill = mark.getBoundingClientRect();
    // Unrendered parts (an SVG title or defs in a plugin badge, hidden
    // elements) report an empty box at the viewport origin.
    const boxes = [mark, ...mark.querySelectorAll("*")]
      .map((part) => part.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0);
    const band = {
      left: Math.min(...boxes.map((box) => box.left)) - clear,
      right: Math.max(...boxes.map((box) => box.right)) + clear,
    };
    const center = (pill.top + pill.bottom) / 2;
    const up = center - Math.min(...boxes.map((box) => box.top));
    const down = Math.max(...boxes.map((box) => box.bottom)) - center;
    // Edges above are relative to the run's top, which stays put; edges below
    // are relative to its bottom, which moves with its padding.
    const aboveEdges = [
      before && paintedEdge(before, band, true),
      ...dividers
        .filter((box) => box.right > band.left && box.left < band.right)
        .map((box) => box.bottom),
      line && line.top < y ? line.bottom : undefined,
    ].filter((edge): edge is number => edge !== undefined);
    const afterEdge = after ? paintedEdge(after, band, false) : undefined;
    const belowOffsets = [
      after && afterEdge !== undefined
        ? settledBelowOffset(node, after, afterEdge, y, total)
        : undefined,
      lineNode && line && line.top >= y
        ? settledBelowOffset(node, lineNode, line.top, y, total)
        : undefined,
    ].filter((offset): offset is number => offset !== undefined);
    const above = aboveEdges.length ? Math.max(...aboveEdges) - y : undefined;
    const below = belowOffsets.length ? Math.min(...belowOffsets) : undefined;
    let at = gap.before + gap[side];
    if (above !== undefined && at - up < above + clear)
      at = Math.ceil(above + clear + up);
    if (
      below !== undefined &&
      at + down > gap.before + gap.after + below - clear
    ) {
      const raised = Math.floor(gap.before + gap.after + below - clear - down);
      at =
        above === undefined || raised - up >= above + clear
          ? raised
          : Math.ceil(above + clear + up);
      gap.after = Math.max(
        gap.after,
        Math.ceil(at + down + clear - gap.before - below),
      );
    }
    gap[side] = at - gap.before;
  }
}
const emptyGap: Gap = { before: 0, after: 0, left: 0, right: 0 };
type PointerPosition = { clientX: number; clientY: number };
type OpenThread = (id: string, rootId: string) => void;

/** Effective sender identity: any verified relay (including quiet relayed
 * thread titles) is represented by its relayed agent rather than the owner. */
const effectiveSender = effectiveMessageAuthor;

/** Up to two faces, one per effective sender in first-appearance order. */
function gutterFaces(rows: readonly ChannelMessage[]) {
  const faces: ChannelMessage[] = [];
  for (const row of rows) {
    if (faces.length === 2) break;
    const sender = effectiveSender(row);
    if (!faces.some((face) => effectiveSender(face) === sender))
      faces.push(row);
  }
  return faces;
}

/** The chip counts the items no face stands for, so faces and chip add up
 * to the rows the hover card lists. */
const gutterOverflow = (
  rows: readonly ChannelMessage[],
  faces: readonly ChannelMessage[],
) => rows.length - faces.length;

export type GutterRunArrivalProps = Readonly<{
  active?: GutterArrivalState | undefined;
  exiting?: GutterArrivalState | undefined;
  pulseSide?: GutterArrivalSide | undefined;
  reducedMotion: boolean;
  getProgress(): number;
  subscribeProgress(listener: (ratio: number) => void): () => void;
  onDismiss(): void;
  onPauseChange(
    source: ArrivalPauseSource,
    paused: boolean,
    version?: number,
  ): void;
}>;

export function GutterMarkRun({
  rows,
  session,
  profiles,
  agentPubkeys,
  viewer,
  expanded,
  onToggle,
  renderHistory,
  onOpenThread,
  onOpenRelay,
  previousId,
  nextId,
  onReveal,
  gutterMarks,
  arrival,
  layout = "timeline",
}: {
  /** Place the mark or a revealed tray item and report whether its virtual neighbors have measured. */
  onReveal?(target: HTMLElement): boolean;
  gutterMarks?: ConversationExtensions["gutterMarks"] | undefined;
  arrival?: GutterRunArrivalProps | undefined;
  rows: readonly ChannelMessage[];
  session: RelaySession;
  profiles: ReadonlyMap<string, Profile>;
  agentPubkeys: ReadonlySet<string>;
  viewer?: string | undefined;
  expanded: boolean;
  onToggle(): void;
  /** `openTitle` is a tray row's title-line tap: the gutter mark's
   * destination, then the host thread. `openRequest` is supplied only when the
   * caller does not pass `onOpenRelay` to own unified relay-open tokens. */
  renderHistory(
    row: ChannelMessage,
    openTitle: () => void,
    openRequest?: object,
  ): ReactNode;
  onOpenThread?: OpenThread | undefined;
  /** Host-owned one-shot relay open handler so preview selection, Cmd/Ctrl-click
   * and deep links share a single request source even while the tray stays open. */
  onOpenRelay?: ((messageId: string) => void) | undefined;
  previousId?: string | undefined;
  nextId?: string | undefined;
  layout?: "timeline" | "thread" | undefined;
}) {
  const contributions = useGutterMarks(gutterMarks);
  const density = useMessageDensity();
  const compact = density === "compact";
  const resolveName = useChannelIdentityNames(session, rows[0]?.channelId);
  const directory = useReferenceDirectory(session, profiles);
  const root = useRef<HTMLDivElement>(null);
  const [gap, setGap] = useState(emptyGap);
  const appliedGap = useRef(emptyGap);
  const refreshGap = useRef<() => boolean>(() => true);
  const [preview, setPreview] = useState<string>();
  const [localOpenRelay, setLocalOpenRelay] = useState<
    { id: string; token: object } | undefined
  >(undefined);
  const [focusRelayRequest, setFocusRelayRequest] = useState<
    { id: string; token: object } | undefined
  >(undefined);
  const focusRelay = useRef<string | undefined>(undefined);
  const dismissedHover = useRef<AbortController | undefined>(undefined);
  const trayId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const leftMarkRef = useRef<HTMLButtonElement>(null);
  const rightMarkRef = useRef<HTMLButtonElement>(null);
  const hoveredMarks = useRef<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const focusedMarkSide = useRef<"left" | "right" | undefined>(undefined);
  const focusAfterCollapse = useRef(false);
  const profileOf = (id: string) =>
    directory.profiles.get(id) ?? profiles.get(id);
  const name = (row: ChannelMessage) => {
    const id = effectiveSender(row);
    return resolveName(id, profileOf(id)?.name ?? id.slice(0, 10));
  };
  const title = (row: ChannelMessage) =>
    threadTitleText(
      row.relayedFrom?.verified
        ? withoutRelayNotice(row.content, row.relayedFrom.notice)
        : row.content,
      row.attachments,
    );
  const relayChatLabel = (row: ChannelMessage) => {
    if (!isVerifiedRelay(row)) return undefined;
    const sourceChannelId = row.relayedFrom?.channelId;
    if (!sourceChannelId) return undefined;
    const chat = directory.channels.find((item) => item.id === sourceChannelId);
    return chat
      ? `${chat.channelType === "dm" ? "" : "#"}${chat.name}`
      : undefined;
  };
  /** Whether the matching mark opened its own destination. */
  const openMark = (row: ChannelMessage) => {
    try {
      return (
        matchingGutterMark(
          gutterMarks?.snapshot() ?? contributions,
          row,
        )?.open?.(row) === true
      );
    } catch {
      /* A failed optional destination falls back to the host. */
      return false;
    }
  };
  const revealRelay = (id: string) => {
    setPreview(undefined);
    const token = {};
    if (onOpenRelay) onOpenRelay(id);
    else setLocalOpenRelay({ id, token });
    focusRelay.current = id;
    setFocusRelayRequest({ id, token });
    if (!expanded) onToggle();
  };
  /** The matching mark's destination first, then inline relay reveal or host thread. */
  const openRow = (row: ChannelMessage) => {
    if (openMark(row)) return;
    if (isVerifiedRelay(row)) {
      revealRelay(row.id);
      return;
    }
    onOpenThread?.(row.id, row.id);
  };
  const latest = useRef({ rows, openRow, onReveal });
  useLayoutEffect(() => {
    latest.current = { rows, openRow, onReveal };
  });
  const wasExpanded = useRef(expanded);
  useLayoutEffect(() => {
    if (wasExpanded.current && !expanded && !focusRelay.current) {
      setLocalOpenRelay(undefined);
    }
    wasExpanded.current = expanded;
  }, [expanded]);
  useLayoutEffect(() => {
    const id = focusRelay.current;
    if (!expanded || !id || focusRelayRequest?.id !== id) return;
    const findTarget = () => {
      const rowEl = root.current?.querySelector<HTMLElement>(
        `[data-gutter-tray] [data-message-id="${CSS.escape(id)}"]`,
      );
      return (
        rowEl?.querySelector<HTMLButtonElement>("button[aria-expanded]") ??
        rowEl?.querySelector<HTMLButtonElement>("button") ??
        null
      );
    };
    const initial = findTarget();
    if (!initial) return;
    focusRelay.current = undefined;
    initial.focus({ preventScroll: true });
    const revealTarget = (target: HTMLButtonElement) => {
      if (latest.current.onReveal) return latest.current.onReveal(target);
      target.scrollIntoView?.({ block: "nearest", behavior: "instant" });
      return true;
    };
    revealTarget(initial);
    // Expanding the tray and relay body can grow a virtualized list on the next
    // layout; keep bringing the selected trigger into view until geometry settles
    // or the reader makes new input.
    const doc = root.current?.ownerDocument;
    let cancelled = false;
    let frame = 0;
    let observer: ResizeObserver | undefined;
    let channel: MessageChannel | undefined;
    let previous: string | undefined;
    let attempts = 0;
    const stop = () => {
      cancelled = true;
      observer?.disconnect();
      channel?.port1.close();
      channel?.port2.close();
      cancelAnimationFrame(frame);
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const event of events)
      doc?.addEventListener(event, stop, { capture: true, passive: true });
    const settle = () => {
      if (cancelled) return;
      const target = findTarget();
      if (!target) return stop();
      const measured = revealTarget(target);
      const bounds = target.getBoundingClientRect();
      const geometry = `${Math.round(bounds.top)}:${Math.round(bounds.bottom)}`;
      if ((measured && geometry === previous) || ++attempts >= 12)
        return stop();
      previous = measured ? geometry : undefined;
      schedule();
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      if (typeof ResizeObserver === "undefined") {
        frame = requestAnimationFrame(settle);
        return;
      }
      // If the previous pass made no DOM/style/scroll changes, WebKit may not
      // deliver a fresh ResizeObserver's initial notification on an idle
      // document until a later mutation; two animation frames let any pending
      // resize flush first and still complete a clean verification pass.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0;
          observer?.disconnect();
          if (!cancelled) settle();
        });
      });
      observer = new ResizeObserver(() => {
        observer?.disconnect();
        cancelAnimationFrame(frame);
        frame = 0;
        if (cancelled) return;
        channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel?.port1.close();
          channel?.port2.close();
          channel = undefined;
          if (!cancelled) settle();
        };
        channel.port2.postMessage(null);
      });
      observer.observe(document.documentElement);
    };
    schedule();
    return () => {
      stop();
      for (const event of events) doc?.removeEventListener(event, stop, true);
    };
  }, [expanded, focusRelayRequest]);
  // Memoized tray rows keep one title opener per thread across renders.
  const titleOpeners = useRef(new Map<string, () => void>());
  const titleOpener = (id: string) => {
    let opener = titleOpeners.current.get(id);
    if (!opener) {
      opener = () => {
        const row = latest.current.rows.find((entry) => entry.id === id);
        if (row) latest.current.openRow(row);
      };
      titleOpeners.current.set(id, opener);
    }
    return opener;
  };
  const avatar = (row: ChannelMessage, size: "fill" | "tiny") => {
    const id = effectiveSender(row);
    const profile = profileOf(id);
    const isAgent =
      !!row.relayedFrom?.verified ||
      agentPubkeys.has(id) ||
      !!profile?.isAgent ||
      directory.agents.some((item) => item.pubkey === id);
    return (
      <Avatar
        alt=""
        fallback={name(row)}
        size={size}
        src={avatarMedia(profile?.picture, session.media)}
        shape={isAgent ? "squircle" : "circle"}
      />
    );
  };
  const sideGroups = new Map<"left" | "right", ChannelMessage[]>();
  for (const row of rows) {
    const side = gutterRunRowSide(rows, row, { compact, viewer });
    const list = sideGroups.get(side);
    if (list) list.push(row);
    else sideGroups.set(side, [row]);
  }
  const groups = (["left", "right"] as const)
    .map((side) => ({ side, rows: sideGroups.get(side) ?? [] }))
    .filter((group) => group.rows.length);
  const sides = groups.map((group) => group.side).join(",");
  useLayoutEffect(
    () => () => {
      dismissedHover.current?.abort();
      dismissedHover.current = undefined;
    },
    [],
  );

  useLayoutEffect(() => {
    const node = root.current;
    const list =
      (layout === "thread"
        ? node?.closest<HTMLElement>("[data-thread-rows]")
        : null) ?? node?.closest<HTMLElement>("ol");
    if (!node || !list) return;
    const find = (id: string | undefined) =>
      id
        ? [...list.querySelectorAll<HTMLElement>("[data-message-id]")].find(
            (row) => row.dataset.messageId === id,
          )
        : undefined;
    let before: HTMLElement | undefined, after: HTMLElement | undefined;
    let observer: ResizeObserver | undefined;
    let mutations: MutationObserver | undefined;
    const observeMutations = () => {
      if (!mutations) return;
      mutations.disconnect();
      mutations.observe(list, { childList: true, subtree: true });
      // A text edit can change the seam clearance without resizing the row,
      // such as a one-line bubble or pill growing beside the mark.
      if (before)
        mutations.observe(before, { characterData: true, subtree: true });
      if (after)
        mutations.observe(after, { characterData: true, subtree: true });
    };
    const watch = (
      old: HTMLElement | undefined,
      next: HTMLElement | undefined,
    ) => {
      if (old !== next) {
        if (old) observer?.unobserve(old);
        if (next) observer?.observe(next);
      }
      return next;
    };
    const update = () => {
      if (expanded) return true;
      const previous = find(previousId);
      const next = find(nextId);
      if (previous !== before || next !== after) {
        before = watch(before, previous);
        after = watch(after, next);
        observeMutations();
      }
      // Read committed padding: a second measurement can precede React's
      // commit of the result from the first one.
      const { top: y, height: total } = node.getBoundingClientRect();
      const result = { ...emptyGap };
      for (const side of sides.split(",") as ("left" | "right")[]) {
        const faceEdge = (row: HTMLElement | undefined, last: boolean) => {
          if (!row) return;
          if (compact) {
            const text = textEdge(row, last);
            const mark = node
              .querySelector<HTMLElement>(`[data-gutter-side="${side}"]`)
              ?.getBoundingClientRect();
            return text && mark && text.right > mark.left - 6
              ? last
                ? text.edge - y
                : settledBelowOffset(node, row, text.edge, y, total)
              : undefined;
          }
          if (
            (row.querySelector("[data-viewer-message]") ? "right" : "left") !==
            side
          )
            return;
          const face = row
            .querySelector("[data-message-avatar]")
            ?.getBoundingClientRect();
          return face
            ? last
              ? face.bottom - y
              : settledBelowOffset(node, row, face.top, y, total)
            : undefined;
        };
        const p = faceEdge(before, true),
          n = faceEdge(after, false);
        const nearP = p !== undefined && -p < 14;
        const nearN = n !== undefined && n < 14;
        result.before = Math.max(result.before, nearP ? 6 : 0);
        result.after = Math.max(result.after, nearN ? 6 : 0);
        // With one occupied side of the seam, slide into its empty half.
        result[side] =
          nearP && !nearN
            ? Math.max(0, (p ?? 0) + 16 - result.before)
            : nearN && !nearP
              ? Math.min(0, (n ?? 0) - 16 + result.after)
              : 0;
      }
      clearObstacles(list, node, before, after, y, total, result);
      const unchanged = Object.keys(result).every(
        (key) =>
          appliedGap.current[key as keyof Gap] === result[key as keyof Gap],
      );
      appliedGap.current = result;
      setGap((current) =>
        Object.keys(result).every(
          (key) => current[key as keyof Gap] === result[key as keyof Gap],
        )
          ? current
          : result,
      );
      return unchanged;
    };
    refreshGap.current = update;
    update();
    if (typeof ResizeObserver === "undefined") return;
    let frame: number | undefined;
    const schedule = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = undefined;
        update();
      });
    };
    observer = new ResizeObserver(schedule);
    mutations = new MutationObserver(schedule);
    observeMutations();
    observer.observe(list);
    if (before) observer.observe(before);
    if (after) observer.observe(after);
    return () => {
      observer?.disconnect();
      mutations?.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [compact, sides, previousId, nextId, expanded, layout]);
  useLayoutEffect(() => {
    if (expanded) {
      focusAfterCollapse.current = false;
      return;
    }
    if (!focusAfterCollapse.current) return;
    // New input ends the handoff even while the seam is still measuring.
    const document = root.current?.ownerDocument;
    const end = () => {
      focusAfterCollapse.current = false;
    };
    const focused = (event: FocusEvent) => {
      if (
        !(event.target instanceof Element) ||
        !event.target.matches("[data-gutter-side]")
      )
        end();
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const event of events)
      document?.addEventListener(event, end, { capture: true, passive: true });
    document?.addEventListener("focusin", focused);
    return () => {
      for (const event of events)
        document?.removeEventListener(event, end, true);
      document?.removeEventListener("focusin", focused);
    };
  }, [expanded]);
  useLayoutEffect(() => {
    if (expanded || !focusAfterCollapse.current) return;
    // Closing remeasures the seam after Virtua places the neighboring rows.
    // A later gap commit can move the mark again, so retain this handoff
    // through those renders rather than ending it at the first frame.
    let previous: string | undefined;
    let frame = 0;
    let observer: ResizeObserver | undefined;
    let channel: MessageChannel | undefined;
    let cancelled = false;
    const schedule = () => {
      cancelAnimationFrame(frame);
      if (typeof ResizeObserver === "undefined") {
        frame = requestAnimationFrame(restore);
        return;
      }
      // WebKit can run animation frames before pending resize deliveries.
      // A fresh observer's initial notification follows a real layout. If the
      // previous pass made no DOM/style/scroll changes, Linux WebKit will not
      // deliver a fresh ResizeObserver's initial notification on an idle
      // document until a later mutation; two animation frames let any pending
      // resize flush first and still complete a clean verification pass.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0;
          observer?.disconnect();
          if (!cancelled) restore();
        });
      });
      observer = new ResizeObserver(() => {
        observer?.disconnect();
        cancelAnimationFrame(frame);
        frame = 0;
        if (cancelled) return;
        channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel?.port1.close();
          channel?.port2.close();
          channel = undefined;
          if (!cancelled) restore();
        };
        channel.port2.postMessage(null);
      });
      observer.observe(document.documentElement);
    };
    const restore = () => {
      if (!focusAfterCollapse.current) return;
      const target = opener.current?.isConnected
        ? opener.current
        : root.current?.querySelector<HTMLButtonElement>("[data-gutter-side]");
      target?.focus({ preventScroll: true });
      if (!target) return;
      const measured = onReveal?.(target) ?? true;
      // The observer's scheduled callback may still be pending even after
      // the virtual rows measure. Read the seam now before ending the handoff.
      const gapSettled = refreshGap.current();
      const bounds = target.getBoundingClientRect();
      const geometry = `${bounds.top}:${bounds.bottom}:${root.current?.getAttribute("style")}`;
      // Verify one rendering update after the measured placement. The gap
      // observer may commit its final slide after Virtua places its neighbor.
      if (measured && gapSettled && geometry === previous) {
        focusAfterCollapse.current = false;
        return;
      }
      previous = measured && gapSettled ? geometry : undefined;
      schedule();
    };
    schedule();
    return () => {
      cancelled = true;
      observer?.disconnect();
      channel?.port1.close();
      channel?.port2.close();
      cancelAnimationFrame(frame);
    };
  });
  const collapse = (clickedAt?: PointerPosition) => {
    if (root.current) {
      // Shrinking the tray can move the seam under a resting pointer.
      const clientX = clickedAt?.clientX;
      const clientY = clickedAt?.clientY;
      dismissedHover.current?.abort();
      const untilMove = new AbortController();
      dismissedHover.current = untilMove;
      root.current.ownerDocument.addEventListener(
        "pointermove",
        (pointer) => {
          if (pointer.clientX === clientX && pointer.clientY === clientY)
            return;
          untilMove.abort();
          dismissedHover.current = undefined;
        },
        { capture: true, passive: true, signal: untilMove.signal },
      );
    }
    focusAfterCollapse.current = true;
    focusRelay.current = undefined;
    setLocalOpenRelay(undefined);
    setPreview(undefined);
    onToggle();
  };
  const resolveArrivalGroup = (state: GutterArrivalState | undefined) => {
    if (!state) return undefined;
    for (let i = state.rowIds.length - 1; i >= 0; i--) {
      const id = state.rowIds[i];
      const matched = groups.find((entry) =>
        entry.rows.some((candidate) => candidate.id === id),
      );
      if (matched) return matched;
    }
    return (
      groups.find((entry) => entry.side === state.side) ??
      (groups.length === 1 ? groups[0] : undefined)
    );
  };
  const activeArrivalGroup = !expanded
    ? resolveArrivalGroup(arrival?.active)
    : undefined;
  const activeArrivalSide = activeArrivalGroup?.side;
  const activeArrivalVersion = activeArrivalGroup
    ? arrival?.active?.version
    : undefined;
  // Preserve keyboard focus when a focused mark merges into the opposite
  // single seam (for example, a verified relay joining a viewer-only Bubbles
  // title run). Declared before the arrival pause sync so mark-focus re-seeds.
  useLayoutEffect(() => {
    const activeSides = new Set(sides ? sides.split(",") : []);
    if (!activeSides.has("left")) hoveredMarks.current.left = false;
    if (!activeSides.has("right")) hoveredMarks.current.right = false;
    const focusedSide = focusedMarkSide.current;
    if (!focusedSide || expanded || activeSides.has(focusedSide)) return;
    if (activeSides.size === 1) {
      const nextSide: "left" | "right" = activeSides.has("left")
        ? "left"
        : "right";
      focusedMarkSide.current = nextSide;
      const nextMark =
        nextSide === "left" ? leftMarkRef.current : rightMarkRef.current;
      nextMark?.focus({ preventScroll: true });
    } else {
      focusedMarkSide.current = undefined;
    }
  }, [sides, expanded]);

  const onArrivalPauseChange = arrival?.onPauseChange;
  // Seed mark hover/focus pause state when a new arrival opens on a mark that
  // is already hovered or focused before the arrival landed.
  useLayoutEffect(() => {
    if (
      !activeArrivalSide ||
      activeArrivalVersion === undefined ||
      !onArrivalPauseChange
    )
      return;
    const mark =
      activeArrivalSide === "left" ? leftMarkRef.current : rightMarkRef.current;
    const markFocused =
      !!mark &&
      (document.activeElement === mark ||
        mark.contains(document.activeElement));
    const markHovered =
      hoveredMarks.current[activeArrivalSide] ||
      (() => {
        try {
          return !!mark?.matches(":hover");
        } catch {
          return false;
        }
      })();
    if (markFocused)
      onArrivalPauseChange("mark-focus", true, activeArrivalVersion);
    if (markHovered)
      onArrivalPauseChange("mark-hover", true, activeArrivalVersion);
    return () => {
      onArrivalPauseChange("mark-focus", false, activeArrivalVersion);
      onArrivalPauseChange("mark-hover", false, activeArrivalVersion);
    };
  }, [activeArrivalSide, activeArrivalVersion, onArrivalPauseChange]);

  const first = rows[0];
  if (!first) return null;
  const updatesLabel = `${rows.length} ${rows.length === 1 ? "update" : "updates"}`;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Handles Escape bubbling from tray controls without adding a focus target or landmark.
    <div
      ref={root}
      className={styles.run}
      data-gutter-run={first.id}
      data-gutter-next-message={nextId}
      data-expanded={expanded || undefined}
      data-layout={layout === "thread" ? "thread" : undefined}
      style={
        {
          "--gutter-before": `${gap.before}px`,
          "--gutter-after": `${gap.after}px`,
        } as CSSProperties
      }
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          expanded &&
          !event.defaultPrevented &&
          event.currentTarget.contains(event.target as Node)
        ) {
          event.preventDefault();
          event.stopPropagation();
          collapse();
        }
      }}
    >
      {groups.map(({ side, rows: items }) => {
        const item = items[0];
        if (!item) return null;
        const contribution = matchingGutterMark(contributions, item);
        const faces = gutterFaces(items);
        const overflow = gutterOverflow(items, faces);
        const singleRelay = items.length === 1 && isVerifiedRelay(item);
        const singleChat = singleRelay ? relayChatLabel(item) : undefined;
        const activeArrival =
          !expanded && activeArrivalSide === side ? arrival?.active : undefined;
        const markRef = side === "left" ? leftMarkRef : rightMarkRef;
        return (
          <PreviewCard
            key={side}
            className={styles.preview}
            pointerActions
            aria-label={
              items.length === 1
                ? singleRelay
                  ? `Message from ${name(item)}`
                  : `Thread by ${name(item)}`
                : `${items.length} updates`
            }
            intent="gutter"
            side={side === "left" ? "right" : "left"}
            align="start"
            open={!expanded && !activeArrival && preview === side}
            onOpenChange={(open, details) => {
              if (
                open &&
                (expanded || dismissedHover.current || activeArrival)
              ) {
                details.cancel();
                return;
              }
              setPreview(open ? side : undefined);
            }}
            trigger={
              <SurfaceButton
                ref={markRef}
                type="button"
                data-buzz-ui=""
                data-gutter-side={side}
                data-arrival-pulse={
                  arrival?.pulseSide === side ? "" : undefined
                }
                data-preview-message-id={
                  expanded ? undefined : items.at(-1)?.id
                }
                className={styles.mark}
                style={{ "--gutter-slide": `${gap[side]}px` } as CSSProperties}
                aria-expanded={expanded}
                aria-controls={expanded ? trayId : undefined}
                aria-label={
                  items.length === 1
                    ? singleRelay
                      ? `${name(item)}${singleChat ? ` from ${singleChat}` : ""}: ${title(item)}`
                      : `${name(item)} ${contribution?.title ?? "thread"}: ${title(item)}`
                    : `${items.length} updates`
                }
                onPointerEnter={() => {
                  hoveredMarks.current[side] = true;
                  if (activeArrival)
                    arrival?.onPauseChange(
                      "mark-hover",
                      true,
                      activeArrival.version,
                    );
                }}
                onPointerLeave={() => {
                  hoveredMarks.current[side] = false;
                  if (activeArrival)
                    arrival?.onPauseChange(
                      "mark-hover",
                      false,
                      activeArrival.version,
                    );
                }}
                onFocus={() => {
                  focusedMarkSide.current = side;
                  if (activeArrival)
                    arrival?.onPauseChange(
                      "mark-focus",
                      true,
                      activeArrival.version,
                    );
                }}
                onBlur={() => {
                  if (focusedMarkSide.current === side)
                    focusedMarkSide.current = undefined;
                  if (activeArrival)
                    arrival?.onPauseChange(
                      "mark-focus",
                      false,
                      activeArrival.version,
                    );
                }}
                onClick={(event) => {
                  opener.current = event.currentTarget;
                  if (activeArrival) arrival?.onDismiss();
                  if ((event.metaKey || event.ctrlKey) && items.length === 1) {
                    setPreview(undefined);
                    openRow(item);
                    return;
                  }
                  if (expanded) {
                    collapse(event.detail > 0 ? event : undefined);
                    return;
                  }
                  focusRelay.current = undefined;
                  setLocalOpenRelay(undefined);
                  setPreview(undefined);
                  onToggle();
                }}
              >
                <span className={styles.faces} aria-hidden="true">
                  {faces.map((row) => (
                    <span key={row.id} className={styles.face}>
                      {avatar(row, "fill")}
                    </span>
                  ))}
                </span>
                {items.length === 1 && (!singleRelay || contribution) && (
                  <span className={styles.badge} aria-hidden="true">
                    <GutterMarkBadge mark={contribution} />
                  </span>
                )}
                {overflow > 0 && (
                  <span className={styles.count} aria-hidden="true">
                    +{overflow}
                  </span>
                )}
              </SurfaceButton>
            }
          >
            {items.map((row) => {
              const mark = matchingGutterMark(contributions, row);
              const relayed = isVerifiedRelay(row);
              const chatLabel = relayed ? relayChatLabel(row) : undefined;
              return (
                <SurfaceButton
                  key={row.id}
                  type="button"
                  tabIndex={-1}
                  className={styles.previewRow}
                  aria-label={
                    relayed
                      ? `${mark?.open ? mark.title : "Show message"}: ${name(row)}${chatLabel ? ` from ${chatLabel}` : ""}: ${title(row)}`
                      : `${mark?.open ? mark.title : "Open thread"}: ${title(row)} by ${name(row)}`
                  }
                  onClick={() => {
                    const markButton =
                      root.current?.querySelector<HTMLButtonElement>(
                        `[data-gutter-side="${side}"]`,
                      ) ?? null;
                    opener.current = markButton;
                    // Thread navigation remembers the opener for return focus.
                    if (!relayed) markButton?.focus({ preventScroll: true });
                    setPreview(undefined);
                    openRow(row);
                  }}
                >
                  {avatar(row, "tiny")}
                  {(!relayed || mark) && (
                    <span className={styles.previewBadge} aria-hidden="true">
                      <GutterMarkBadge mark={mark} />
                    </span>
                  )}
                  {relayed && (
                    <span className={styles.previewName} aria-hidden="true">
                      {name(row)}
                    </span>
                  )}
                  {chatLabel && (
                    <span className={styles.previewSource} aria-hidden="true">
                      {`from ${chatLabel}`}
                    </span>
                  )}
                  <span className={styles.previewTitle}>{title(row)}</span>
                  <span className={styles.previewTime}>
                    {formatTime(row.createdAt)}
                  </span>
                </SurfaceButton>
              );
            })}
          </PreviewCard>
        );
      })}
      {!expanded &&
        arrival &&
        [
          arrival.active
            ? { state: arrival.active, interactive: true as const }
            : null,
          arrival.exiting
            ? { state: arrival.exiting, interactive: false as const }
            : null,
        ]
          .filter(
            (
              entry,
            ): entry is {
              state: GutterArrivalState;
              interactive: boolean;
            } => entry !== null,
          )
          .map(({ state, interactive }) => {
            const group = resolveArrivalGroup(state);
            if (!group) return null;
            const wanted = new Set(state.rowIds);
            const matchedRows = group.rows.filter((entry) =>
              wanted.has(entry.id),
            );
            const effectiveSide = group.side;
            const markRef =
              effectiveSide === "left" ? leftMarkRef : rightMarkRef;
            return (
              <GutterArrivalCallout
                key={`arrival:${state.version}`}
                version={state.version}
                anchorRef={markRef}
                side={effectiveSide}
                phase={state.phase}
                rows={matchedRows}
                contributions={contributions}
                session={session}
                profiles={profiles}
                agentPubkeys={agentPubkeys}
                resolveName={resolveName}
                initialProgress={interactive ? arrival.getProgress() : 0}
                subscribeProgress={
                  interactive ? arrival.subscribeProgress : undefined
                }
                reducedMotion={arrival.reducedMotion}
                interactive={interactive}
                onOpenRow={openRow}
                onDismiss={arrival.onDismiss}
                onPauseChange={arrival.onPauseChange}
              />
            );
          })}
      {expanded && (
        <section
          id={trayId}
          className={styles.tray}
          data-gutter-tray=""
          aria-label={updatesLabel}
        >
          {rows.map((row) => (
            <div key={row.id}>
              {renderHistory(
                row,
                titleOpener(row.id),
                !onOpenRelay && localOpenRelay?.id === row.id
                  ? localOpenRelay.token
                  : undefined,
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
