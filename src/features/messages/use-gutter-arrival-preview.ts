import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import {
  behindActiveOverlay,
  observeOverlays,
} from "../../shared/design-system/overlayLayer";
import type { ChannelMessage, ChannelWindow } from "../relay/contracts";
import { gutterRunRowSide } from "./activity-groups";
import {
  ARRIVAL_BURST_EXTEND_MS,
  ARRIVAL_ENTER_MS,
  ARRIVAL_EXIT_MS,
  ARRIVAL_HOLD_MAX_MS,
  ARRIVAL_PROMPT_SETTLE_MS,
  ARRIVAL_REDUCED_ENTER_MS,
  ARRIVAL_REDUCED_EXIT_MS,
  ARRIVAL_RESUME_FLOOR_MS,
  ARRIVAL_SETTLE_PULSE_MS,
  describeArrivalPreview,
  type GutterArrivalSide,
  type GutterArrivalState,
} from "./gutter-arrival-preview";
import { readingDocumentActive } from "./use-reading";

export type ArrivalPauseSource =
  | "mark-hover"
  | "card-hover"
  | "mark-focus"
  | "card-focus";

export type GutterRunEntry = Readonly<{
  ids: readonly string[];
  gutter: readonly ChannelMessage[];
}>;

export type GutterArrivalController = Readonly<{
  active: GutterArrivalState | null;
  exiting: GutterArrivalState | null;
  pulse: Readonly<{
    runId: string;
    side: GutterArrivalSide;
    version: number;
  }> | null;
  reducedMotion: boolean;
  getProgress(): number;
  subscribeProgress(listener: (ratio: number) => void): () => void;
  dismiss(runId?: string): void;
  setPaused(
    source: ArrivalPauseSource,
    paused: boolean,
    version?: number,
  ): void;
}>;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const CONCEALED = '[inert], [hidden], [aria-hidden="true"]';

/** Whether the conversation pane is currently visible and uncovered. */
export function isGutterPaneVisible(element: Element | null): boolean {
  if (!element) return true;
  if (!element.isConnected) return false;
  if (element.closest(CONCEALED)) return false;
  if (behindActiveOverlay(element)) return false;
  return true;
}

function subscribeReducedMotion(listener: () => void) {
  const media =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(REDUCED_MOTION_QUERY)
      : undefined;
  if (!media) return () => {};
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function getReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

type MutableArrival = {
  runId: string;
  side: GutterArrivalSide;
  rowIds: string[];
  phase: GutterArrivalState["phase"];
  holdMs: number;
  remainingMs: number;
  paused: boolean;
  lastTick: number;
  version: number;
};

function snapshot(state: MutableArrival): GutterArrivalState {
  return {
    runId: state.runId,
    side: state.side,
    rowIds: [...state.rowIds],
    phase: state.phase,
    holdMs: state.holdMs,
    remainingMs: state.remainingMs,
    paused: state.paused,
    version: state.version,
  };
}

/** Coordinates live gutter-mark arrival previews for one mounted ChannelTimeline.
 * Ensures at most one active arrival preview per timeline, coalesces same-seam
 * bursts, suppresses initial hydration / pagination / scrolled-up / unfocused
 * arrivals, and drives smooth 60fps R1 rim countdown without React re-renders. */
export function useGutterArrivalPreview({
  enabled,
  runs,
  rows,
  windowStatus,
  awaitingHead,
  loadingOlder,
  detached,
  documentActive,
  scrollerRef,
  isAtBottom,
  viewer,
  compact,
  expandedIds,
}: {
  enabled: boolean;
  runs: readonly GutterRunEntry[];
  rows: readonly ChannelMessage[];
  windowStatus: ChannelWindow["status"];
  awaitingHead: boolean;
  loadingOlder: boolean;
  detached: boolean;
  documentActive: boolean;
  scrollerRef: RefObject<HTMLElement | null>;
  isAtBottom(): boolean;
  viewer?: string | undefined;
  compact: boolean;
  expandedIds: ReadonlySet<string>;
}): GutterArrivalController {
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotion,
    () => false,
  );
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;

  const [active, setActive] = useState<GutterArrivalState | null>(null);
  const [exiting, setExiting] = useState<GutterArrivalState | null>(null);
  const [pulse, setPulse] = useState<GutterArrivalController["pulse"]>(null);

  const activeRef = useRef<MutableArrival | null>(null);
  const versionRef = useRef(0);
  const pauseSources = useRef(new Set<ArrivalPauseSource>());
  const progressListeners = useRef(new Set<(ratio: number) => void>());

  const enterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const exitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const promptExitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const rafId = useRef<number | undefined>(undefined);

  const emitProgress = useCallback((state: MutableArrival | null) => {
    const ratio =
      state && state.holdMs > 0
        ? Math.max(0, Math.min(1, state.remainingMs / state.holdMs))
        : 0;
    for (const listener of progressListeners.current) listener(ratio);
  }, []);

  const stopLoop = useCallback(() => {
    if (rafId.current !== undefined) {
      cancelAnimationFrame(rafId.current);
      rafId.current = undefined;
    }
  }, []);

  const clearActiveTimers = useCallback(() => {
    stopLoop();
    if (enterTimer.current !== undefined) {
      clearTimeout(enterTimer.current);
      enterTimer.current = undefined;
    }
    if (exitTimer.current !== undefined) {
      clearTimeout(exitTimer.current);
      exitTimer.current = undefined;
    }
  }, [stopLoop]);

  const dismiss = useCallback(
    (runId?: string) => {
      if (runId !== undefined) {
        if (activeRef.current?.runId === runId) {
          clearActiveTimers();
          pauseSources.current.clear();
          activeRef.current = null;
          setActive(null);
        }
        setExiting((current) => {
          if (current?.runId !== runId) return current;
          if (promptExitTimer.current !== undefined) {
            clearTimeout(promptExitTimer.current);
            promptExitTimer.current = undefined;
          }
          return null;
        });
        return;
      }
      clearActiveTimers();
      pauseSources.current.clear();
      activeRef.current = null;
      setActive(null);
      if (promptExitTimer.current !== undefined) {
        clearTimeout(promptExitTimer.current);
        promptExitTimer.current = undefined;
      }
      setExiting(null);
    },
    [clearActiveTimers],
  );

  const beginExit = useCallback(() => {
    const current = activeRef.current;
    if (!current || current.phase === "exit") return;
    clearActiveTimers();
    current.phase = "exit";
    current.remainingMs = 0;
    emitProgress(current);
    const settlingRunId = current.runId;
    const settlingSide = current.side;
    const settlingVersion = current.version;
    setActive(snapshot(current));
    const exitMs = reducedMotionRef.current
      ? ARRIVAL_REDUCED_EXIT_MS
      : ARRIVAL_EXIT_MS;
    exitTimer.current = setTimeout(() => {
      exitTimer.current = undefined;
      if (
        !activeRef.current ||
        activeRef.current.version !== settlingVersion ||
        activeRef.current.phase !== "exit"
      )
        return;
      activeRef.current = null;
      pauseSources.current.clear();
      setActive(null);
      if (!reducedMotionRef.current) {
        if (pulseTimer.current !== undefined) clearTimeout(pulseTimer.current);
        setPulse({
          runId: settlingRunId,
          side: settlingSide,
          version: settlingVersion,
        });
        pulseTimer.current = setTimeout(() => {
          pulseTimer.current = undefined;
          setPulse((previous) =>
            previous?.version === settlingVersion ? null : previous,
          );
        }, ARRIVAL_SETTLE_PULSE_MS);
      }
    }, exitMs);
  }, [clearActiveTimers, emitProgress]);

  const startLoop = useCallback(() => {
    stopLoop();
    const tick = () => {
      const current = activeRef.current;
      if (!current || current.phase === "exit") {
        rafId.current = undefined;
        return;
      }
      const now = performance.now();
      if (!current.paused) {
        const dt = Math.max(0, now - current.lastTick);
        current.remainingMs = Math.max(0, current.remainingMs - dt);
        emitProgress(current);
        if (current.remainingMs <= 0) {
          current.lastTick = now;
          beginExit();
          return;
        }
      }
      current.lastTick = now;
      rafId.current = requestAnimationFrame(tick);
    };
    rafId.current = requestAnimationFrame(tick);
  }, [beginExit, emitProgress, stopLoop]);

  const enqueue = useCallback(
    (
      runId: string,
      side: GutterArrivalSide,
      arrivedRows: readonly ChannelMessage[],
    ) => {
      if (!arrivedRows.length) return;
      const baseHold = Math.max(
        ...arrivedRows.map((row) => describeArrivalPreview(row).holdMs),
      );
      const current = activeRef.current;
      const now = performance.now();

      if (current && current.runId === runId && current.side === side) {
        const added = arrivedRows
          .map((row) => row.id)
          .filter((id) => !current.rowIds.includes(id));
        if (!added.length) return;
        if (!current.paused && current.phase !== "exit") {
          const dt = Math.max(0, now - current.lastTick);
          current.remainingMs = Math.max(0, current.remainingMs - dt);
        }
        const revivedFromExit = current.phase === "exit";
        if (revivedFromExit) {
          if (exitTimer.current !== undefined) {
            clearTimeout(exitTimer.current);
            exitTimer.current = undefined;
          }
          current.phase = "hold";
        }
        current.rowIds.push(...added);
        const extended = Math.min(
          ARRIVAL_HOLD_MAX_MS,
          revivedFromExit
            ? Math.max(baseHold, ARRIVAL_BURST_EXTEND_MS * added.length)
            : current.remainingMs + ARRIVAL_BURST_EXTEND_MS * added.length,
        );
        current.remainingMs = extended;
        current.holdMs = Math.max(current.holdMs, extended);
        current.lastTick = now;
        emitProgress(current);
        setActive(snapshot(current));
        startLoop();
        return;
      }

      if (current) {
        clearActiveTimers();
        pauseSources.current.clear();
        const superseded: GutterArrivalState = {
          ...snapshot(current),
          phase: "settling",
        };
        setExiting(superseded);
        if (promptExitTimer.current !== undefined)
          clearTimeout(promptExitTimer.current);
        const promptMs = reducedMotionRef.current
          ? ARRIVAL_REDUCED_EXIT_MS
          : ARRIVAL_PROMPT_SETTLE_MS;
        promptExitTimer.current = setTimeout(() => {
          promptExitTimer.current = undefined;
          setExiting((latest) =>
            latest?.version === superseded.version ? null : latest,
          );
        }, promptMs);
      }

      const version = ++versionRef.current;
      const next: MutableArrival = {
        runId,
        side,
        rowIds: arrivedRows.map((row) => row.id),
        phase: "enter",
        holdMs: baseHold,
        remainingMs: baseHold,
        paused: false,
        lastTick: now,
        version,
      };
      activeRef.current = next;
      emitProgress(next);
      setActive(snapshot(next));
      const enterMs = reducedMotionRef.current
        ? ARRIVAL_REDUCED_ENTER_MS
        : ARRIVAL_ENTER_MS;
      enterTimer.current = setTimeout(() => {
        enterTimer.current = undefined;
        if (
          activeRef.current?.version === version &&
          activeRef.current.phase === "enter"
        ) {
          activeRef.current.phase = "hold";
          setActive(snapshot(activeRef.current));
        }
      }, enterMs);
      startLoop();
    },
    [clearActiveTimers, emitProgress, startLoop],
  );

  const setPaused = useCallback(
    (source: ArrivalPauseSource, paused: boolean, version?: number) => {
      const current = activeRef.current;
      // Ignore stale pause/unpause events from a superseded callout version.
      if (version !== undefined && current?.version !== version) return;
      if (paused) {
        pauseSources.current.add(source);
        if (!current) return;
        const now = performance.now();
        if (current.phase === "exit") {
          if (exitTimer.current !== undefined) {
            clearTimeout(exitTimer.current);
            exitTimer.current = undefined;
          }
          current.phase = "hold";
          current.paused = true;
          current.remainingMs = Math.max(
            current.remainingMs,
            ARRIVAL_RESUME_FLOOR_MS,
          );
          current.lastTick = now;
          emitProgress(current);
          setActive(snapshot(current));
          startLoop();
          return;
        }
        if (!current.paused) {
          const dt = Math.max(0, now - current.lastTick);
          current.remainingMs = Math.max(0, current.remainingMs - dt);
          current.paused = true;
          current.lastTick = now;
          emitProgress(current);
        }
        return;
      }

      pauseSources.current.delete(source);
      if (pauseSources.current.size > 0) return;
      if (!current?.paused) return;
      current.paused = false;
      current.remainingMs = Math.max(
        current.remainingMs,
        ARRIVAL_RESUME_FLOOR_MS,
      );
      current.lastTick = performance.now();
      emitProgress(current);
      if (current.phase !== "exit") startLoop();
    },
    [emitProgress, startLoop],
  );

  // Baseline tracking for live arrivals vs initial hydration / pagination.
  const seen = useRef<{
    initialized: boolean;
    ids: Set<string>;
    floor: number;
    tailId: string | undefined;
    wasPaging: boolean;
    wasDetached: boolean;
  }>({
    initialized: false,
    ids: new Set(),
    floor: 0,
    tailId: undefined,
    wasPaging: false,
    wasDetached: false,
  });

  const isAtBottomRef = useRef(isAtBottom);
  isAtBottomRef.current = isAtBottom;

  useLayoutEffect(() => {
    const tracker = seen.current;
    // Bypass scanning and ID retention altogether while gutter marks are off;
    // enabling later establishes a fresh baseline on the first settled window.
    if (!enabled) {
      tracker.initialized = false;
      tracker.ids = new Set();
      tracker.floor = 0;
      tracker.tailId = undefined;
      tracker.wasPaging = false;
      tracker.wasDetached = false;
      if (activeRef.current) dismiss();
      return;
    }

    // Replace the set with the current bounded window so evicted IDs are not
    // retained for the lifetime of the mount.
    const recordCurrentWindow = () => {
      tracker.ids = new Set(rows.map((row) => row.id));
      tracker.floor = rows[0]?.createdAt ?? 0;
      tracker.tailId = rows.at(-1)?.id;
      tracker.wasPaging = loadingOlder;
      tracker.wasDetached = detached;
    };

    // Reset baseline across loading or head-refresh turns so rows adopted when
    // `refreshing` clears in the same commit are baselined rather than treated
    // as live arrivals.
    if (windowStatus !== "ready" || awaitingHead) {
      tracker.initialized = false;
      recordCurrentWindow();
      return;
    }

    if (!tracker.initialized) {
      tracker.initialized = true;
      recordCurrentWindow();
      return;
    }

    const paged = tracker.wasPaging && !loadingOlder;
    const history = tracker.wasDetached || detached;
    const tail = tracker.tailId
      ? rows.findIndex((row) => row.id === tracker.tailId)
      : -1;
    const newRowIds = new Set<string>();
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (!row) continue;
      if (
        !history &&
        !tracker.ids.has(row.id) &&
        (!paged || index > tail) &&
        (tracker.floor === 0 ||
          row.createdAt > tracker.floor ||
          (row.createdAt === tracker.floor && !paged))
      ) {
        newRowIds.add(row.id);
      }
    }

    recordCurrentWindow();

    const sideOfRunRow = (
      runRows: readonly ChannelMessage[],
      row: ChannelMessage,
    ): GutterArrivalSide => gutterRunRowSide(runRows, row, { compact, viewer });

    // Reconcile an existing active preview if its run or seam side changed or disappeared.
    if (activeRef.current) {
      const current = activeRef.current;
      const matchingRun = runs.find((run) =>
        run.ids.some((id) => current.rowIds.includes(id)),
      );
      if (!matchingRun) {
        dismiss();
      } else {
        const nextRunId = matchingRun.ids[0];
        const matchedRow = [...matchingRun.gutter]
          .reverse()
          .find((row) => current.rowIds.includes(row.id));
        const nextSide = matchedRow
          ? sideOfRunRow(matchingRun.gutter, matchedRow)
          : current.side;
        if (
          (nextRunId && nextRunId !== current.runId) ||
          nextSide !== current.side
        ) {
          if (nextRunId) current.runId = nextRunId;
          current.side = nextSide;
          setActive(snapshot(current));
        }
      }
    }

    if (!newRowIds.size) return;
    if (
      !isAtBottomRef.current() ||
      !readingDocumentActive() ||
      !isGutterPaneVisible(scrollerRef.current)
    )
      return;

    for (let index = runs.length - 1; index >= 0; index--) {
      const run = runs[index];
      const runId = run?.ids[0];
      if (!run || !runId || expandedIds.has(runId)) continue;
      const arrivedInRun = run.gutter.filter((row) => newRowIds.has(row.id));
      if (!arrivedInRun.length) continue;
      const newestRow = arrivedInRun.at(-1);
      if (!newestRow) continue;
      const newestSide = sideOfRunRow(run.gutter, newestRow);
      const winnerRows = arrivedInRun.filter(
        (row) => sideOfRunRow(run.gutter, row) === newestSide,
      );
      enqueue(runId, newestSide, winnerRows);
      break;
    }
  }, [
    rows,
    runs,
    windowStatus,
    awaitingHead,
    loadingOlder,
    detached,
    enabled,
    viewer,
    compact,
    expandedIds,
    scrollerRef,
    enqueue,
    dismiss,
  ]);

  // Dismiss when a concealed ancestor (tab switch, inert pane) or active
  // overlay (modal, menu, floating dock) covers this conversation.
  useEffect(() => {
    if (!enabled || typeof MutationObserver === "undefined") return;
    const checkVisibility = () => {
      if (!activeRef.current) return;
      if (!isGutterPaneVisible(scrollerRef.current)) dismiss();
    };
    const concealment = new MutationObserver((records) => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      if (
        records.some(
          (record) =>
            record.target instanceof Element &&
            record.target.contains(scroller),
        )
      ) {
        checkVisibility();
      }
    });
    concealment.observe(document.documentElement, {
      attributes: true,
      subtree: true,
      attributeFilter: ["inert", "hidden", "aria-hidden"],
    });
    const stopOverlays = observeOverlays(checkVisibility);
    return () => {
      concealment.disconnect();
      stopOverlays();
    };
  }, [enabled, scrollerRef, dismiss]);

  // Dismiss when a run expands, presentation switches off, or window loses focus.
  useLayoutEffect(() => {
    if (!enabled || !documentActive) {
      if (activeRef.current) dismiss();
      return;
    }
    if (activeRef.current && expandedIds.has(activeRef.current.runId)) {
      dismiss(activeRef.current.runId);
    }
  }, [enabled, documentActive, expandedIds, dismiss]);

  // Clean up timers, transient previews, and arrival baseline on unmount or
  // React `<Activity mode="hidden">` concealment so revealing a retained page
  // never leaves a stale callout stuck or replays rows added while hidden.
  useLayoutEffect(
    () => () => {
      clearActiveTimers();
      if (promptExitTimer.current !== undefined) {
        clearTimeout(promptExitTimer.current);
        promptExitTimer.current = undefined;
      }
      if (pulseTimer.current !== undefined) {
        clearTimeout(pulseTimer.current);
        pulseTimer.current = undefined;
      }
      pauseSources.current.clear();
      activeRef.current = null;
      emitProgress(null);
      seen.current = {
        initialized: false,
        ids: new Set(),
        floor: 0,
        tailId: undefined,
        wasPaging: false,
        wasDetached: false,
      };
      setActive(null);
      setExiting(null);
      setPulse(null);
    },
    [clearActiveTimers, emitProgress],
  );

  const getProgress = useCallback(() => {
    const current = activeRef.current;
    if (!current || current.holdMs <= 0) return 0;
    return Math.max(0, Math.min(1, current.remainingMs / current.holdMs));
  }, []);

  const subscribeProgress = useCallback((listener: (ratio: number) => void) => {
    progressListeners.current.add(listener);
    return () => {
      progressListeners.current.delete(listener);
    };
  }, []);

  return {
    active,
    exiting,
    pulse,
    reducedMotion,
    getProgress,
    subscribeProgress,
    dismiss,
    setPaused,
  };
}
