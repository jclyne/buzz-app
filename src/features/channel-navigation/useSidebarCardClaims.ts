import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

const emptyClaimedIds: ReadonlySet<string> = new Set();

type ClaimState = Readonly<{
  scope: string;
  claimedIds: ReadonlySet<string>;
  unclaimedId: string | undefined;
}>;

function emptyState(scope: string): ClaimState {
  return {
    scope,
    claimedIds: emptyClaimedIds,
    unclaimedId: undefined,
  };
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const item of a) if (!b.has(item)) return false;
  return true;
}

export type ClaimConversation = (
  channelId: string,
) => (options?: { holdEligible?: boolean }) => void;

/**
 * Reference-counted conversation claims derived from mounted sidebar card rows.
 *
 * Multiple claiming rows (across one or more open cards) share union semantics:
 * a channel stays claimed while at least one row holds a claim token. When a
 * single channel becomes unclaimed in a commit outside collapse, card failure
 * or plugin removal, it is reported as `unclaimedId` so the sidebar can hold it
 * visible in its built-in card until focus or navigation moves elsewhere.
 */
export function useSidebarCardClaims(scope: string) {
  const [state, setState] = useState<ClaimState>(() => emptyState(scope));
  const tracker = useRef({
    scope,
    counts: new Map<string, number>(),
    tokens: new Map<symbol, string>(),
    batchReleased: new Set<string>(),
    batchScheduled: false,
    mounted: true,
  });

  if (tracker.current.scope !== scope) {
    tracker.current.scope = scope;
    tracker.current.counts = new Map();
    tracker.current.tokens = new Map();
    tracker.current.batchReleased = new Set();
    tracker.current.batchScheduled = false;
  }

  useEffect(() => {
    tracker.current.mounted = true;
    return () => {
      tracker.current.mounted = false;
    };
  }, []);

  // Reset rendered state when switching community/viewer partition if the new
  // partition has no immediate claims registered in this commit.
  useLayoutEffect(() => {
    if (tracker.current.counts.size > 0) return;
    setState((prev) =>
      prev.scope === scope &&
      prev.claimedIds.size === 0 &&
      prev.unclaimedId === undefined
        ? prev
        : emptyState(scope),
    );
  }, [scope]);

  // Clear per-commit release batching once the synchronous re-render commits.
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears after state commit
  useLayoutEffect(() => {
    tracker.current.batchReleased.clear();
  }, [state]);

  const scheduleBatchReset = useCallback(() => {
    const current = tracker.current;
    if (current.batchScheduled) return;
    current.batchScheduled = true;
    queueMicrotask(() => {
      current.batchReleased.clear();
      current.batchScheduled = false;
    });
  }, []);

  const claimConversation = useCallback<ClaimConversation>(
    (channelId) => {
      const current = tracker.current;
      const claimScope = current.scope;
      const token = Symbol(channelId);
      current.tokens.set(token, channelId);
      const nextCount = (current.counts.get(channelId) ?? 0) + 1;
      current.counts.set(channelId, nextCount);
      const wasBatchReleased = current.batchReleased.delete(channelId);

      if (nextCount === 1 || wasBatchReleased) {
        const nextClaimed: ReadonlySet<string> =
          current.counts.size === 0
            ? emptyClaimedIds
            : new Set(current.counts.keys());
        const batchHold =
          current.batchReleased.size === 1
            ? [...current.batchReleased][0]
            : undefined;
        setState((prev) => {
          const base =
            prev.scope === claimScope ? prev : emptyState(claimScope);
          const claimedIds = sameSet(base.claimedIds, nextClaimed)
            ? base.claimedIds
            : nextClaimed;
          const unclaimedId = wasBatchReleased
            ? batchHold
            : base.unclaimedId === channelId
              ? undefined
              : base.unclaimedId;
          if (
            prev.scope === claimScope &&
            claimedIds === prev.claimedIds &&
            unclaimedId === prev.unclaimedId
          )
            return prev;
          return { scope: claimScope, claimedIds, unclaimedId };
        });
      }

      let released = false;
      return (options) => {
        if (released) return;
        released = true;
        const activeTracker = tracker.current;
        if (!activeTracker.mounted || activeTracker.scope !== claimScope)
          return;
        const owned = activeTracker.tokens.get(token);
        if (!owned) return;
        activeTracker.tokens.delete(token);
        const remaining = (activeTracker.counts.get(owned) ?? 1) - 1;
        if (remaining > 0) {
          activeTracker.counts.set(owned, remaining);
          return;
        }
        activeTracker.counts.delete(owned);
        const holdEligible = options?.holdEligible === true;
        if (holdEligible) {
          activeTracker.batchReleased.add(owned);
          scheduleBatchReset();
        }
        const nextClaimed: ReadonlySet<string> =
          activeTracker.counts.size === 0
            ? emptyClaimedIds
            : new Set(activeTracker.counts.keys());
        const hasBatchReleases = activeTracker.batchReleased.size > 0;
        const batchHold =
          activeTracker.batchReleased.size === 1
            ? [...activeTracker.batchReleased][0]
            : undefined;
        setState((prev) => {
          const base =
            prev.scope === claimScope ? prev : emptyState(claimScope);
          const claimedIds = sameSet(base.claimedIds, nextClaimed)
            ? base.claimedIds
            : nextClaimed;
          const unclaimedId =
            holdEligible || hasBatchReleases ? batchHold : base.unclaimedId;
          if (
            prev.scope === claimScope &&
            claimedIds === prev.claimedIds &&
            unclaimedId === prev.unclaimedId
          )
            return prev;
          return { scope: claimScope, claimedIds, unclaimedId };
        });
      };
    },
    [scheduleBatchReset],
  );

  const clearUnclaimed = useCallback(() => {
    setState((prev) =>
      prev.unclaimedId === undefined
        ? prev
        : { ...prev, unclaimedId: undefined },
    );
  }, []);

  const current = state.scope === scope ? state : emptyState(scope);
  return {
    claimedChannelIds: current.claimedIds,
    unclaimedId: current.unclaimedId,
    claimConversation,
    clearUnclaimed,
  };
}
