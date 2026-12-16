/**
 * When a session's relay activity list reads `since`, per
 * `docs/buzz-v1-activity.md` "What a client does": on start, on reconnect
 * after a random 0–10 s, when the window gains focus, and after joining a
 * channel. Live messages change rows in between, and the NIP-RS carryover runs
 * as soon as it can.
 */

import { createCarryover, type CarryoverSource } from "./activity-carryover";
import type { ActivityStore } from "./activity-store";
import { liveMessage } from "./activity-unread";
import type { RelayEvent } from "./events";

/** The longest a reconnect waits before its `since` read, so clients that
 * reconnect together after a relay restart spread their reads. */
export const RECONNECT_JITTER_MS = 10_000;
/** Live event ids remembered, so a repeated copy never makes a row unread
 * again after it was read. */
const SEEN_LIMIT = 4096;

export type RelayActivityBinding = Readonly<{
  store: ActivityStore;
  source: CarryoverSource;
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
  subscribeRoster,
  subscribeMuted,
  random = Math.random,
  target = typeof window === "undefined" ? undefined : window,
}: RelayActivityBinding) {
  const carryover = createCarryover(source, store, random);
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  const sync = () => void store.sync();
  const carry = () => void carryover.run();
  const joined = joinWatcher(source, sync);
  const stops = [
    store.subscribe(carry),
    source.base.subscribeSync(carry),
    subscribeRoster(() => {
      joined();
      carry();
    }),
    subscribeMuted(carry),
    source.subscribeEvidence(() => {
      if (!store.isCarried) carry();
    }),
  ];
  target?.addEventListener("focus", sync);
  sync();
  return {
    /** New live events only, never replay or history. */
    live: liveObserver(store, source.viewer),
    reconnect() {
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(sync, random() * RECONNECT_JITTER_MS);
    },
    dispose() {
      clearTimeout(reconnectTimer);
      target?.removeEventListener("focus", sync);
      for (const stop of stops) stop();
      carryover.dispose();
      store.dispose();
    },
  };
}
