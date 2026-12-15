import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { Contribution } from "../../plugins/contributions";
import { avatarMedia } from "../../shared/avatar-source";
import { PaperclipIcon } from "../../shared/design-system/icons";
import {
  behindActiveOverlay,
  behindModal,
  observeOverlays,
} from "../../shared/design-system/overlayLayer";
import { Avatar } from "../../shared/design-system/ui/Avatar";
import { SurfaceButton } from "../../shared/design-system/ui/SurfaceButton";
import type { GutterMark } from "../conversation/contracts";
import {
  GutterMarkBadge,
  matchingGutterMark,
} from "../conversation/GutterMark";
import type { ChannelMessage, Profile } from "../relay/contracts";
import type { RelaySession } from "../relay/session";
import { effectiveMessageAuthor, isVerifiedRelay } from "./activity-groups";
import {
  ARRIVAL_VISIBLE_BURST_ITEMS,
  arrivalThumbnailUrl,
  buildRoundedPerimeterPath,
  describeArrivalPreview,
  type GutterArrivalPhase,
  type GutterArrivalSide,
  rimStrokeDash,
} from "./gutter-arrival-preview";
import { isGutterPaneVisible } from "./use-gutter-arrival-preview";
import { LINE_PX, toPixels } from "./wheel-smoothing";
import styles from "./GutterMarkRun.module.css";

const SIDE_OFFSET = 8;
const EDGE_INSET = 8;
const TOP_INSET = 6;

export type GutterArrivalCalloutProps = {
  anchorRef: RefObject<HTMLButtonElement | null>;
  version: number;
  side: GutterArrivalSide;
  phase: GutterArrivalPhase;
  rows: readonly ChannelMessage[];
  contributions: readonly Contribution<GutterMark>[];
  session: RelaySession;
  profiles: ReadonlyMap<string, Profile>;
  agentPubkeys: ReadonlySet<string>;
  resolveName(pubkey: string, fallback: string): string;
  initialProgress: number;
  subscribeProgress?:
    | ((listener: (ratio: number) => void) => () => void)
    | undefined;
  reducedMotion: boolean;
  interactive: boolean;
  onOpenRow(row: ChannelMessage): void;
  onDismiss(): void;
  onPauseChange(
    source: "card-hover" | "card-focus",
    paused: boolean,
    version?: number,
  ): void;
};

export function GutterArrivalCallout({
  anchorRef,
  version,
  side,
  phase,
  rows,
  contributions,
  session,
  profiles,
  agentPubkeys,
  resolveName,
  initialProgress,
  subscribeProgress,
  reducedMotion,
  interactive,
  onOpenRow,
  onDismiss,
  onPauseChange,
}: GutterArrivalCalloutProps) {
  const positionerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const trackPathRef = useRef<SVGPathElement>(null);
  const arcPathRef = useRef<SVGPathElement>(null);
  const progressRef = useRef(initialProgress);
  progressRef.current = initialProgress;
  const originYRef = useRef(18);
  const focusedItemIdRef = useRef<string | null>(null);
  const lastAnchorRectRef = useRef<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);
  const positionRef = useRef<() => void>(() => {});

  const syncRim = useCallback(
    (progress: number) => {
      progressRef.current = progress;
      const anchor = anchorRef.current;
      const lastRect = lastAnchorRectRef.current;
      if (anchor && lastRect) {
        const rect = anchor.getBoundingClientRect();
        if (
          Math.abs(rect.top - lastRect.top) >= 0.5 ||
          Math.abs(rect.left - lastRect.left) >= 0.5 ||
          Math.abs(rect.width - lastRect.width) >= 0.5 ||
          Math.abs(rect.height - lastRect.height) >= 0.5
        ) {
          positionRef.current();
          return;
        }
      }
      if (reducedMotion) return;
      const card = cardRef.current;
      const svg = svgRef.current;
      const track = trackPathRef.current;
      const arc = arcPathRef.current;
      if (!card || !svg || !track || !arc) return;
      const width = card.clientWidth;
      const height = card.clientHeight;
      if (!width || !height) return;
      const radius =
        Number.parseFloat(getComputedStyle(card).borderTopLeftRadius) || 16;
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      const d = buildRoundedPerimeterPath(
        width,
        height,
        radius,
        side,
        originYRef.current,
      );
      track.setAttribute("d", d);
      arc.setAttribute("d", d);
      const dash = rimStrokeDash(progress);
      arc.setAttribute("stroke-dasharray", dash.dasharray);
      arc.setAttribute("stroke-dashoffset", dash.dashoffset);
      arc.setAttribute("stroke-opacity", dash.visible ? "1" : "0");
    },
    [anchorRef, reducedMotion, side],
  );

  const position = useCallback(() => {
    const positioner = positionerRef.current;
    const card = cardRef.current;
    const anchor = anchorRef.current;
    if (!positioner || !card || !anchor) return;

    const anchorRect = anchor.getBoundingClientRect();
    lastAnchorRectRef.current = {
      top: anchorRect.top,
      left: anchorRect.left,
      width: anchorRect.width,
      height: anchorRect.height,
    };
    const scroller = anchor.closest<HTMLElement>("[data-message-scroller]");
    const boundary = anchor.closest<HTMLElement>("[data-overlay-boundary]");
    const scrollerRect = scroller?.getBoundingClientRect();
    const boundaryRect = boundary?.getBoundingClientRect();

    // Hide when the anchor mark has scrolled out of the visible scroller.
    if (
      scrollerRect &&
      scrollerRect.height > 0 &&
      (anchorRect.bottom < scrollerRect.top + 2 ||
        anchorRect.top > scrollerRect.bottom + 8)
    ) {
      positioner.dataset.anchorHidden = "";
      return;
    }
    delete positioner.dataset.anchorHidden;

    const boundLeft = boundaryRect?.left ?? 0;
    const boundRight = boundaryRect?.right ?? window.innerWidth;
    const viewportTop = scrollerRect
      ? Math.max(scrollerRect.top, boundaryRect?.top ?? 0)
      : (boundaryRect?.top ?? 0);
    const viewportBottom = scrollerRect
      ? Math.min(
          scrollerRect.bottom,
          boundaryRect?.bottom ?? window.innerHeight,
        )
      : (boundaryRect?.bottom ?? window.innerHeight);

    if (side === "left") {
      const left = Math.round(anchorRect.right + SIDE_OFFSET);
      const available = Math.max(
        160,
        Math.floor(boundRight - left - EDGE_INSET),
      );
      positioner.style.left = `${left}px`;
      positioner.style.right = "auto";
      positioner.style.setProperty("--available-width", `${available}px`);
    } else {
      const right = Math.round(
        window.innerWidth - anchorRect.left + SIDE_OFFSET,
      );
      const available = Math.max(
        160,
        Math.floor(anchorRect.left - SIDE_OFFSET - boundLeft - EDGE_INSET),
      );
      positioner.style.left = "auto";
      positioner.style.right = `${right}px`;
      positioner.style.setProperty("--available-width", `${available}px`);
    }

    const cardHeight = card.offsetHeight || 56;
    const topLimit = viewportTop + TOP_INSET;
    const bottomLimit = viewportBottom - EDGE_INSET;
    let desiredTop = anchorRect.top;
    if (bottomLimit > topLimit && desiredTop + cardHeight > bottomLimit) {
      desiredTop = bottomLimit - cardHeight;
    }
    if (desiredTop < topLimit) {
      desiredTop = topLimit;
    }

    positioner.style.top = `${Math.round(desiredTop)}px`;
    const originY = Math.round(
      anchorRect.top + anchorRect.height / 2 - desiredTop,
    );
    originYRef.current = originY;
    card.style.setProperty("--arrival-origin-y", `${originY}px`);
    syncRim(progressRef.current);
  }, [anchorRef, side, syncRim]);
  positionRef.current = position;

  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const anchorRefLatest = useRef(anchorRef);
  anchorRefLatest.current = anchorRef;

  const hasRows = rows.length > 0;
  // Promote to the top layer and dismiss/hide when the owning pane is concealed
  // (e.g. inactive tab under inert/aria-hidden) or covered by an active overlay.
  // Keep this effect independent of callback identity, interactive state, and
  // anchorRef swaps (such as a mixed run merging or splitting seams) so
  // timeline rerenders never call hidePopover() on an open popover and steal
  // focus from the card.
  useLayoutEffect(() => {
    if (!hasRows) return;
    const positioner = positionerRef.current;
    if (!positioner) return;
    const update = () => {
      const anchor = anchorRefLatest.current.current;
      if (anchor && !isGutterPaneVisible(anchor)) {
        positioner.hidePopover?.();
        if (interactiveRef.current) onDismissRef.current();
        return;
      }
      if (anchor && behindActiveOverlay(anchor, positioner)) {
        positioner.hidePopover?.();
      } else {
        try {
          if (!positioner.matches?.(":popover-open"))
            positioner.showPopover?.();
        } catch {
          positioner.showPopover?.();
        }
      }
    };
    update();
    const stopObserving = observeOverlays(update);
    return () => {
      stopObserving();
      try {
        positioner.hidePopover?.();
      } catch {
        /* Already closed or detached. */
      }
    };
  }, [hasRows]);

  // Track anchor, card size, Virtua item displacement, scroller scroll, and resize.
  useLayoutEffect(() => {
    position();
    let frame = requestAnimationFrame(position);
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    const anchor = anchorRef.current;
    const card = cardRef.current;
    const scroller = anchor?.closest<HTMLElement>("[data-message-scroller]");
    const list = anchor?.closest("ol");
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(schedule)
        : undefined;
    if (card) observer?.observe(card);
    if (anchor) observer?.observe(anchor);
    if (scroller) observer?.observe(scroller);
    // Watch Virtua list transforms/heights so the fixed callout tracks its mark
    // even when an earlier message grows during hold or hover pause without
    // scrolling or resizing the mark itself.
    const listObserver =
      list && typeof MutationObserver !== "undefined"
        ? new MutationObserver(schedule)
        : undefined;
    if (list && listObserver) {
      listObserver.observe(list, {
        attributes: true,
        attributeFilter: ["style"],
        childList: true,
        subtree: true,
      });
    }
    scroller?.addEventListener("scroll", position, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      listObserver?.disconnect();
      scroller?.removeEventListener("scroll", position);
      window.removeEventListener("resize", schedule);
    };
  }, [anchorRef, position]);

  // Preserve history scrolling when wheeling directly over the portaled card.
  useEffect(() => {
    const card = cardRef.current;
    if (!card || !interactive) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      const scroller = anchorRef.current?.closest<HTMLElement>(
        "[data-message-scroller]",
      );
      if (!scroller) return;
      const deltaY = toPixels(event, scroller);
      const deltaX =
        event.deltaMode === 1
          ? event.deltaX * LINE_PX
          : event.deltaMode === 2
            ? event.deltaX * scroller.clientWidth
            : event.deltaX;
      if (!deltaY && !deltaX) return;
      event.preventDefault();
      event.stopPropagation();
      // Dispatch to the scroller so ChannelTimeline's gesture tracking and any
      // smooth mouse-wheel handler observe the wheel event once without the
      // original event also bubbling through the React portal and canceling
      // a smooth wheel glide.
      const forwarded = new WheelEvent("wheel", {
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        clientX: event.clientX,
        clientY: event.clientY,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        bubbles: true,
        cancelable: true,
      });
      const handled = !scroller.dispatchEvent(forwarded);
      if (!handled) {
        scroller.scrollBy({ top: deltaY, left: deltaX, behavior: "instant" });
      }
    };
    card.addEventListener("wheel", onWheel, { passive: false });
    return () => card.removeEventListener("wheel", onWheel);
  }, [anchorRef, interactive]);

  useLayoutEffect(() => {
    if (rows.length > 0 && phase) position();
  }, [position, rows.length, phase]);

  // Subscribe to 60fps rim progress updates without React re-renders.
  useEffect(() => {
    if (!subscribeProgress || reducedMotion) return;
    return subscribeProgress((ratio) => syncRim(ratio));
  }, [subscribeProgress, reducedMotion, syncRim]);

  // Connect forward Tab from this callout's own anchor mark directly to its
  // first arrival item via refs (avoiding document-wide queries across panes).
  useEffect(() => {
    const anchor = anchorRef.current;
    if (!interactive || !anchor) return;
    const onAnchorKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Tab" ||
        event.shiftKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.defaultPrevented
      )
        return;
      const positioner = positionerRef.current;
      const card = cardRef.current;
      if (
        !card ||
        !positioner ||
        positioner.hasAttribute("data-anchor-hidden") ||
        !isGutterPaneVisible(anchor)
      )
        return;
      const firstItem = card.querySelector<HTMLElement>("[data-arrival-item]");
      if (!firstItem) return;
      event.preventDefault();
      firstItem.focus({ preventScroll: true });
    };
    anchor.addEventListener("keydown", onAnchorKeyDown);
    return () => anchor.removeEventListener("keydown", onAnchorKeyDown);
  }, [interactive, anchorRef]);

  // Unmodified Escape dismisses only when the visible card or its anchor mark
  // owns focus, avoiding conflicts with composer edits and Shift+Escape.
  useEffect(() => {
    if (!interactive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.shiftKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      const positioner = positionerRef.current;
      const card = cardRef.current;
      const anchor = anchorRefLatest.current.current;
      if (!card || !positioner || positioner.hasAttribute("data-anchor-hidden"))
        return;
      const activeEl = document.activeElement;
      const focusInCard = !!activeEl && card.contains(activeEl);
      const focusOnMark = !!activeEl && !!anchor?.contains(activeEl);
      if (!focusInCard && !focusOnMark) return;
      if (
        anchor &&
        (behindModal(anchor) || behindActiveOverlay(anchor, positioner))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (focusInCard) anchor?.focus({ preventScroll: true });
      onDismissRef.current();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [interactive]);

  const visible = rows.slice(-ARRIVAL_VISIBLE_BURST_ITEMS);
  const visibleIdsKey = visible.map((row) => row.id).join("\0");

  // If a burst trims out the currently focused item, transfer focus to the
  // first remaining item and reconcile `card-focus` so focus and pause state
  // never drop silently to document.body.
  useLayoutEffect(() => {
    if (!interactive) return;
    const card = cardRef.current;
    if (!card) return;
    const prevFocusedId = focusedItemIdRef.current;
    if (
      prevFocusedId &&
      !visibleIdsKey.split("\0").includes(prevFocusedId) &&
      (!document.activeElement ||
        document.activeElement === document.body ||
        !card.contains(document.activeElement))
    ) {
      const nextItem = card.querySelector<HTMLButtonElement>(
        "[data-arrival-item]",
      );
      if (nextItem) {
        nextItem.focus({ preventScroll: true });
        focusedItemIdRef.current = nextItem.dataset.arrivalItem ?? null;
      } else {
        focusedItemIdRef.current = null;
      }
    }
    const stillFocused = card.contains(document.activeElement);
    if (!stillFocused) focusedItemIdRef.current = null;
    onPauseChange("card-focus", stillFocused, version);
  }, [interactive, visibleIdsKey, onPauseChange, version]);

  // When an interactive callout is superseded into settling or unmounted while
  // one of its items owns keyboard focus, transfer focus synchronously to its
  // persistent gutter mark. Checking in the `!interactive` layout effect body
  // runs after React's mutation-phase selection restoration when the settling
  // popover stays mounted, while cleanup handles direct unmount.
  useLayoutEffect(() => {
    const restoreToMark = (
      fallbackCard?: HTMLDivElement | null,
      fallbackAnchor?: HTMLButtonElement | null,
    ) => {
      const currentCard = cardRef.current ?? fallbackCard;
      const currentAnchor = anchorRefLatest.current.current ?? fallbackAnchor;
      const ownedFocus =
        typeof document !== "undefined" &&
        ((!!currentCard && currentCard.contains(document.activeElement)) ||
          (!!focusedItemIdRef.current &&
            (!document.activeElement ||
              document.activeElement === document.body)));
      if (
        ownedFocus &&
        currentAnchor?.isConnected &&
        isGutterPaneVisible(currentAnchor)
      ) {
        focusedItemIdRef.current = null;
        currentAnchor.focus({ preventScroll: true });
      }
    };
    if (!interactive || !hasRows) {
      restoreToMark();
      return;
    }
    const card = cardRef.current;
    const anchor = anchorRefLatest.current.current;
    return () => {
      restoreToMark(card, anchor);
    };
  }, [interactive, hasRows]);

  // Clear card hover/focus pause flags scoped to this version if this callout
  // unmounts or transitions out of interactive state while hovered/focused.
  useEffect(
    () => () => {
      if (interactive) {
        focusedItemIdRef.current = null;
        onPauseChange("card-hover", false, version);
        onPauseChange("card-focus", false, version);
      }
    },
    [interactive, onPauseChange, version],
  );

  if (!rows.length || typeof document === "undefined") return null;

  const hiddenCount = Math.max(0, rows.length - visible.length);
  const name = (row: ChannelMessage) => {
    const authorId = effectiveMessageAuthor(row);
    return resolveName(
      authorId,
      profiles.get(authorId)?.name ?? authorId.slice(0, 10),
    );
  };
  const firstVisible = visible[0];
  const groupLabel =
    rows.length === 1 && firstVisible
      ? `New message from ${name(firstVisible)}`
      : `${rows.length} new messages`;

  return createPortal(
    <div
      ref={positionerRef}
      popover="manual"
      className={styles.arrivalPositioner}
      data-gutter-arrival-positioner=""
      data-side={side}
      aria-hidden={!interactive || undefined}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: This groups message arrival preview items, not form fields. */}
      <div
        ref={cardRef}
        className={styles.arrivalCallout}
        role="group"
        aria-label={groupLabel}
        data-gutter-arrival={interactive ? "active" : "settling"}
        data-side={side}
        data-phase={phase}
        style={
          { "--arrival-origin-y": `${originYRef.current}px` } as CSSProperties
        }
        onWheel={(event) => {
          // Prevent React portal bubbling to ChannelTimeline.onWheel, which
          // would increment intent a second time and cancel a smooth glide.
          if (interactive && !event.ctrlKey) event.stopPropagation();
        }}
        onKeyDown={(event) => {
          if (
            !interactive ||
            event.key !== "Tab" ||
            event.ctrlKey ||
            event.metaKey
          )
            return;
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              "[data-arrival-item]",
            ),
          );
          const index = items.indexOf(document.activeElement as HTMLElement);
          if (index < 0) return;
          // Arrival items stay out of document.body's native Tab order
          // (`tabIndex={-1}`), so handle Tab/Shift+Tab between items here and
          // hand off to the mark at the boundaries.
          if (event.shiftKey) {
            event.preventDefault();
            if (index > 0) {
              items[index - 1]?.focus({ preventScroll: true });
            } else {
              anchorRef.current?.focus({ preventScroll: true });
            }
            return;
          }
          if (index < items.length - 1) {
            event.preventDefault();
            items[index + 1]?.focus({ preventScroll: true });
            return;
          }
          anchorRef.current?.focus({ preventScroll: true });
        }}
        onPointerEnter={() => {
          if (interactive) onPauseChange("card-hover", true, version);
        }}
        onPointerLeave={() => {
          if (interactive) onPauseChange("card-hover", false, version);
        }}
        onFocus={(event) => {
          if (!interactive) return;
          focusedItemIdRef.current =
            (event.target as Element | null)?.closest<HTMLElement>(
              "[data-arrival-item]",
            )?.dataset.arrivalItem ?? null;
          onPauseChange("card-focus", true, version);
        }}
        onBlur={(event) => {
          if (
            interactive &&
            !event.currentTarget.contains(event.relatedTarget as Node | null)
          ) {
            focusedItemIdRef.current = null;
            onPauseChange("card-focus", false, version);
          }
        }}
      >
        {!reducedMotion && (
          <svg
            ref={svgRef}
            className={styles.arrivalRim}
            data-gutter-arrival-rim=""
            aria-hidden="true"
          >
            <path
              ref={trackPathRef}
              className={styles.arrivalRimTrack}
              fill="none"
              strokeWidth="1.25"
            />
            <path
              ref={arcPathRef}
              className={styles.arrivalRimArc}
              pathLength={1000}
              fill="none"
              strokeWidth="1.35"
              strokeLinecap="round"
            />
          </svg>
        )}
        {visible.map((row) => {
          const mark = matchingGutterMark(contributions, row);
          const relayed = isVerifiedRelay(row);
          const authorId = effectiveMessageAuthor(row);
          const authorName = name(row);
          const info = describeArrivalPreview(row);
          const kindLabel = mark?.title ?? "Thread";
          const thumbUrl = arrivalThumbnailUrl(row, session.media);
          const isAgent =
            !!row.relayedFrom?.verified ||
            agentPubkeys.has(authorId) ||
            !!profiles.get(authorId)?.isAgent;
          const hasSecondLineMeta =
            !info.full && (!!info.excerpt || row.attachments.length > 0);
          return (
            <SurfaceButton
              key={row.id}
              type="button"
              data-buzz-ui=""
              data-arrival-item={row.id}
              data-arrival-mode={info.full ? "full" : "bounded"}
              tabIndex={-1}
              className={styles.arrivalItem}
              aria-label={
                relayed
                  ? `${mark?.open ? mark.title : "Show message"}: ${authorName}: ${info.title}`
                  : `${mark?.open ? mark.title : "Open thread"}: ${info.title} by ${authorName}`
              }
              onClick={() => {
                if (!interactive) return;
                // Thread navigation remembers the opener for return focus.
                if (!relayed) anchorRef.current?.focus({ preventScroll: true });
                onDismiss();
                onOpenRow(row);
              }}
            >
              <span className={styles.arrivalLine1}>
                <Avatar
                  alt=""
                  fallback={authorName}
                  size="tiny"
                  src={avatarMedia(
                    profiles.get(authorId)?.picture,
                    session.media,
                  )}
                  shape={isAgent ? "squircle" : "circle"}
                />
                <span className={styles.arrivalAuthor}>{authorName}</span>
                {(!relayed || mark) && (
                  <span className={styles.arrivalKind}>
                    <span className={styles.arrivalKindIcon} aria-hidden="true">
                      <GutterMarkBadge mark={mark} />
                    </span>
                    <span>{kindLabel}</span>
                  </span>
                )}
                {hasSecondLineMeta && (
                  <span className={styles.arrivalTitleClamp}>{info.title}</span>
                )}
              </span>
              {info.full ? (
                <span className={styles.arrivalFullText}>{info.title}</span>
              ) : hasSecondLineMeta ? (
                <span className={styles.arrivalExcerptRow}>
                  {info.excerpt && (
                    <span className={styles.arrivalExcerpt}>
                      {info.excerpt}
                    </span>
                  )}
                  {row.attachments.length > 0 && (
                    <span className={styles.arrivalAttachment}>
                      {thumbUrl && (
                        <img
                          className={styles.arrivalThumb}
                          src={thumbUrl}
                          alt=""
                        />
                      )}
                      <PaperclipIcon
                        className={styles.arrivalClip}
                        aria-hidden="true"
                      />
                      <span className={styles.arrivalAttachmentLabel}>
                        {info.attachmentLabel}
                      </span>
                    </span>
                  )}
                </span>
              ) : (
                <span className={styles.arrivalBoundedText}>{info.title}</span>
              )}
            </SurfaceButton>
          );
        })}
        {hiddenCount > 0 && (
          <div className={styles.arrivalBurstFooter}>
            +{hiddenCount} earlier
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
