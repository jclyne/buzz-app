// A community's shared-agent catalog, read a page at a time and kept per
// session, so the Marketplace and search read it once between them. A search
// reads on to the end: matching only the pages read so far would hide
// listings it never saw.
import { useSyncExternalStore } from "react";
import { ReadError } from "../relay/errors";
import type { EventData } from "../relay/events";
import type { RelaySession } from "../relay/session";
import { AGENT_CATALOG_KIND } from "./catalog-envelope";

const pageSize = 200;

export type SharedCatalogSnapshot = Readonly<{
  events: readonly EventData[];
  loading: boolean;
  /** The last read failed; the events read before it stay. */
  failed: boolean;
  /** The read failure, retained for session recovery classification. */
  error?: unknown;
  /** Every page has been read. */
  complete: boolean;
  /** A first page has arrived since the catalog last started over. */
  started: boolean;
}>;

const initial: SharedCatalogSnapshot = {
  events: [],
  loading: false,
  failed: false,
  complete: false,
  started: false,
};

/** Its loads resolve with the read's failure, or undefined, and never reject,
 * so a caller that only starts one leaves nothing unhandled. */
export class SharedCatalog {
  #state = initial;
  readonly #listeners = new Set<() => void>();
  #controller: AbortController | undefined;
  #running: Promise<unknown> | undefined;
  /** Pages the running read still has to fetch. */
  #remaining = 0;
  /** The next page starts the catalog over, replacing what was read. */
  #restart = false;

  constructor(private readonly session: Pick<RelaySession, "read">) {}

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  snapshot = () => this.#state;

  /** Reads the catalog again from its first page; with `all`, to its end.
   * What was read stays shown until that page replaces it. A read it cuts
   * short keeps its demand, so a search reading to the end still does. */
  refresh(all = false) {
    const demand = this.#running ? this.#remaining : 0;
    this.#controller?.abort();
    this.#controller = undefined;
    this.#running = undefined;
    this.#remaining = 0;
    this.#restart = true;
    this.#set({ complete: false, started: false });
    return this.#read(Math.max(demand, all ? Number.POSITIVE_INFINITY : 1));
  }

  /** Reads the next page. */
  more() {
    if (this.#state.complete) return Promise.resolve(undefined);
    return this.#read(1);
  }

  /** Reads on to the catalog's end, from where the last read stopped. */
  all() {
    const { started, complete } = this.#state;
    if (!started && !this.#running) return this.refresh(true);
    if (complete) return Promise.resolve(undefined);
    return this.#read(Number.POSITIVE_INFINITY);
  }

  /** Stops reading on to the end for a search that's gone: the page on its
   * way still lands, and the catalog reads no further. */
  release() {
    this.#remaining = Math.min(this.#remaining, 1);
  }

  #set(next: Partial<SharedCatalogSnapshot>) {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
  }

  #read(pages: number) {
    this.#remaining = Math.max(this.#remaining, pages);
    if (this.#running) return this.#running;
    const controller = new AbortController();
    this.#controller = controller;
    this.#set({ loading: true, failed: false, error: undefined });
    const running = this.#pages(controller.signal).then(
      () => undefined,
      // A read cut short by a newer one is not a failure: its caller waits
      // for the newer read instead.
      (problem: unknown) =>
        controller.signal.aborted ? this.#running : problem,
    );
    this.#running = running;
    void running.then((problem) => {
      if (this.#running !== running) return;
      this.#running = undefined;
      this.#controller = undefined;
      this.#remaining = 0;
      this.#set({
        loading: false,
        failed: problem !== undefined,
        error: problem,
      });
    });
    return running;
  }

  async #pages(signal: AbortSignal) {
    let limit = pageSize;
    // A read the session fenced off as access changed is read again, under
    // the access it has now.
    let fenced = 0;
    while (this.#remaining > 0 && !this.#state.complete) {
      signal.throwIfAborted();
      const last = this.#restart ? undefined : oldest(this.#state.events);
      let page: readonly EventData[];
      try {
        page = await this.session.read(
          [
            {
              kinds: [AGENT_CATALOG_KIND],
              limit,
              ...(last ? { until: last.created_at, before_id: last.id } : {}),
            },
          ],
          { signal },
        );
      } catch (problem) {
        // A page over the relay's read budget is retried smaller, at the
        // same cursor.
        if (
          problem instanceof ReadError &&
          problem.kind === "invalid-response" &&
          problem.message === "Relay response exceeds the read budget" &&
          limit > 1
        ) {
          limit = Math.floor(limit / 2);
          continue;
        }
        if (
          !signal.aborted &&
          problem instanceof DOMException &&
          problem.name === "AbortError" &&
          fenced < 2
        ) {
          fenced += 1;
          continue;
        }
        throw problem;
      }
      signal.throwIfAborted();
      const kept = this.#restart ? [] : this.#state.events;
      this.#restart = false;
      const seen = new Set(kept.map(({ id }) => id));
      this.#set({
        events: [...kept, ...page.filter(({ id }) => !seen.has(id))],
        complete: page.length < limit,
        started: true,
      });
      this.#remaining -= 1;
    }
  }
}

function oldest(events: readonly EventData[]) {
  let last: EventData | undefined;
  for (const event of events)
    if (
      !last ||
      event.created_at < last.created_at ||
      (event.created_at === last.created_at && event.id > last.id)
    )
      last = event;
  return last;
}

const catalogs = new WeakMap<object, SharedCatalog>();

/** The catalog `session` reads, shared by everything that reads it. */
export function sharedCatalog(session: Pick<RelaySession, "read">) {
  let catalog = catalogs.get(session);
  if (!catalog) {
    catalog = new SharedCatalog(session);
    catalogs.set(session, catalog);
  }
  return catalog;
}

const none = { subscribe: () => () => {}, snapshot: () => initial };

export function useSharedCatalog(catalog: SharedCatalog | undefined) {
  const source = catalog ?? none;
  return useSyncExternalStore(source.subscribe, source.snapshot);
}
