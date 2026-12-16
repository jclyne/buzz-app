/**
 * When a session's relay activity list reads `since`, per
 * `docs/buzz-v1-activity.md` "What a client does": on start, on reconnect
 * after a random 0–10 s, when the window gains focus, and after joining a
 * channel. Live messages change rows in between, and the NIP-RS carryover runs
 * as soon as it can.
 */

import {
  createCarryover,
  followMutes,
  type CarryoverSource,
} from "./activity-carryover";
import type { ActivityStore } from "./activity-store";
import { liveMessage } from "./activity-unread";
import type { RelayEvent } from "./events";

/** The longest a reconnect waits before its `since` read, so clients that
 * reconnect together after a relay restart spread their reads. */
export const RECONNECT_JITTER_MS = 10_000;
/** Minimum gap after a successful read before a window `focus` event triggers
 * another `since` read, preventing rapid alt-tab bursts from spending shared
 * API quota. */
export const FOCUS_SYNC_FLOOR_MS = 10_000;
/** Live event ids remembered, so a repeated copy never makes a row unread
 * again after it was read. */
const SEEN_LIMIT = 4096;

export type RelayActivityBinding = Readonly<{
  store: ActivityStore;
  source: CarryoverSource;
  /** Confirmed mute preferences for post-migration `MuteFollower`: continues
   * reporting confirmed changes even if a later preferences refresh fails
   * (whereas `source.muted` waits for `status === "ready"` for initial move). */
  followerMuted?: () => ReadonlySet<string> | undefined;
  subscribeRoster(listener: () => void): () => void;
  subscribeMuted(listener: () => void): () => void;
  random?: () => number;
  target?: Pick<EventTarget, "addEventListener" | "removeEventListener">;
}>;

/** Applies new live messages to the rows once each. */
function liveObserver(store: ActivityStore, viewer: string) {
  const seen = new Set<string>();
  return (events: readonly RelayEvent[]) => {
    for (const event of events) {
      const message = liveMessage(event, viewer);
      if (!message || seen.has(message.id)) continue;
      seen.add(message.id);
      if (seen.size > SEEN_LIMIT)
        seen.delete(seen.values().next().value as string);
      store.observe(message);
    }
  };
}

/** Calls `joined` when the member channels gain one. */
function joinWatcher(source: CarryoverSource, joined: () => void) {
  const ids = () => new Set(source.channels().map((channel) => channel.id));
  let members = ids();
  return () => {
    const next = ids();
    const grew = [...next].some((id) => !members.has(id));
    members = next;
    if (grew) joined();
  };
}

/** Starts the list's reads and the one-time carryover from NIP-RS. `dispose`
 * also disposes the store. */
export function bindRelayActivity({
  store,
  source,
  followerMuted,
  subscribeRoster,
  subscribeMuted,
  random = Math.random,
  target = typeof window === "undefined" ? undefined : window,
}: RelayActivityBinding) {
  const mutes = followMutes(store, followerMuted ?? source.muted, random);
  const carryover = createCarryover(
    source,
    store,
    random,
    (applied) => mutes.seedApplied(applied),
    followerMuted,
  );
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let mutesReady = false;
  let lastSinceSeq = store.sinceReadCompleted;
  let carryScheduled = false;
  let closed = false;
  const sync = () => void store.sync();
  /** Trigger `mutes()` only on the transition into ready-after-move or when an
   * unsettled mute outcome gets a new post-write `since` read, avoiding a full
   * row scan on every unrelated live message or read emit. */
  const checkMutesReady = () => {
    const ready =
      store.isMutesMoved && store.isRefreshed && store.relayStatus === "ready";
    const transitioned = ready && !mutesReady;
    mutesReady = ready;
    const sinceSeq = store.sinceReadCompleted;
    const sinceAdvanced = sinceSeq > lastSinceSeq;
    lastSinceSeq = sinceSeq;
    if (transitioned || (sinceAdvanced && mutes.hasUnsettled())) mutes();
  };
  /** Coalesce bursty store, sync, roster, mute, and evidence signals into one
   * carryover readiness check per microtask. */
  const carry = () => {
    if (closed || carryScheduled || store.isCarried) return;
    carryScheduled = true;
    queueMicrotask(() => {
      carryScheduled = false;
      if (closed || store.isCarried) return;
      void carryover.run().then(checkMutesReady);
    });
  };
  const joined = joinWatcher(source, sync);
  const stops = [
    store.subscribe(() => {
      if (!store.isCarried) carry();
      else checkMutesReady();
    }),
    source.base.subscribeSync(() => {
      if (!store.isCarried) carry();
    }),
    subscribeRoster(() => {
      joined();
      if (!store.isCarried) carry();
    }),
    subscribeMuted(() => {
      mutes();
      if (!store.isCarried) {
        carryover.trackMutePreferences();
        carry();
      }
    }),
    source.subscribeEvidence(() => {
      if (!store.isCarried) carry();
    }),
  ];
  const onFocus = () => void store.syncIfStale(FOCUS_SYNC_FLOOR_MS);
  const onPageHide = () => store.flushNow();
  target?.addEventListener("focus", onFocus);
  target?.addEventListener("pagehide", onPageHide);
  sync();
  return {
    /** New live events only, never replay or history. */
    live: liveObserver(store, source.viewer),
    reconnect() {
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(sync, random() * RECONNECT_JITTER_MS);
    },
    dispose() {
      closed = true;
      clearTimeout(reconnectTimer);
      target?.removeEventListener("focus", onFocus);
      target?.removeEventListener("pagehide", onPageHide);
      for (const stop of stops) stop();
      carryover.dispose();
      mutes.dispose();
      store.dispose();
    },
  };
}
