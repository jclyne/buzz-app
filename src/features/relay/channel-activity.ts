import { agentAudience } from "./audience";
import { isTransientFailure, ReadError, transientStatus } from "./errors";
import type { RelayEvent } from "./events";

export const CHANNEL_ACTIVITY_KINDS = [9, 40002, 40008, 45001, 45003] as const;
const CHANNEL_BATCH = 128;
/** Setters kept per channel: how far back `reclassify` can step. */
const SETTERS = 8;
export type ChannelActivityReader = (
  channelIds: readonly string[],
  signal: AbortSignal,
) => Promise<readonly RelayEvent[]>;

/** The one channel an activity event is in, forum posts and comments
 * included; none when its `h` tags are missing or ambiguous. */
export const activityChannel = (
  event: Readonly<{ tags: RelayEvent["tags"] }>,
) => {
  const channels = event.tags.filter(([name]) => name === "h");
  return channels.length === 1 ? channels[0]?.[1] : undefined;
};

/** One roster-scoped activity projection. Authoritative reads may clear unchanged
 * values; verified live activity can only advance them. Agents-audience
 * messages are quiet, as in unread state, so they never advance a value, and
 * neither do agents' messages where `quietAgent` says they are quiet. */
export function createChannelActivity(
  read: ChannelActivityReader | undefined,
  notify = (listener: () => void) => listener(),
  quietAgent: (event: RelayEvent) => boolean = () => false,
  /** A channel's newest message that is not quiet, as far as retained
   * evidence knows. Recency steps back to it, or to the value before, when
   * the events that set it turn quiet, and moves up to it when an agent's
   * mention starts counting. */
  eligible: (channelId: string) => RelayEvent | undefined = () => undefined,
) {
  const quietEvent = (event: RelayEvent) =>
    agentAudience(event) || quietAgent(event);
  let values = new Map<string, number | null>();
  /** Per channel, the latest events that set its value, each with the value
   * before it, so `reclassify` can step back past one that turned quiet. */
  type Setter = {
    event: RelayEvent;
    /** The value before it; undefined when none was known, or when the
     * event that set that value was dropped and may turn quiet too. */
    before: number | null | undefined;
  };
  let setters = new Map<string, Setter[]>();
  const setBy = (
    channelId: string,
    event: RelayEvent,
    before: number | null | undefined,
  ) => {
    const list = setters.get(channelId) ?? [];
    list.push({ event, before });
    if (list.length > SETTERS) {
      list.shift();
      const oldest = list[0];
      if (oldest) oldest.before = undefined;
    }
    setters.set(channelId, list);
  };
  let generation = 0;
  let revision = 0;
  let closed = false;
  let status: "idle" | "loading" | "ready" | "error" | "unavailable" = read
    ? "idle"
    : "unavailable";
  /** The last failure can clear without anyone acting; see isTransientFailure. */
  let transient = false;
  let active: AbortController | undefined;
  const listeners = new Set<() => void>();
  const settled = new Set<() => void>();
  const publish = (liveOnly = false) => {
    revision++;
    for (const listener of listeners) notify(listener);
    if (!liveOnly) for (const listener of settled) notify(listener);
  };
  const mergeLive = (events: readonly RelayEvent[]) => {
    if (closed) return;
    let changed = false;
    for (const event of events) {
      if (
        !CHANNEL_ACTIVITY_KINDS.includes(event.kind as never) ||
        quietEvent(event)
      )
        continue;
      const channelId = activityChannel(event);
      if (!channelId || event.created_at <= (values.get(channelId) ?? -1))
        continue;
      setBy(channelId, event, values.get(channelId));
      values.set(channelId, event.created_at);
      changed = true;
    }
    if (changed) publish(true);
  };
  return {
    status: () => status,
    transient: () => status === "error" && transient,
    last: (channelId: string) => values.get(channelId) ?? undefined,
    known: (channelId: string) => values.has(channelId),
    revision: () => revision,
    subscribe(listener: () => void) {
      if (closed) return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** `subscribe` without the times live messages advance. */
    subscribeSettled(listener: () => void) {
      if (closed) return () => {};
      settled.add(listener);
      return () => settled.delete(listener);
    },
    accept: mergeLive,
    /** Classifies the events behind each value again: one that is quiet now
     * (its sender's profile or its conversation's list arrived later) gives
     * the channel back the value it had before that event, or its newest
     * retained message that is not quiet when that is later. `upward` names
     * channels whose retained messages may have started counting (an agent's
     * mention its list now counts); they move up to the newest one.
     *
     * Best effort when evidence arrives out of order within a session (a
     * late sender profile, quiet list or thread parent): it sees only the
     * setters it kept and unread's retained messages, not every candidate an
     * activity read returned, so a channel can sit a few places off in Recent
     * until its next message or a reload. */
    reclassify(upward: readonly string[] = []) {
      if (closed) return;
      let changed = false;
      for (const channelId of upward) {
        const event = eligible(channelId);
        if (!event || event.created_at <= (values.get(channelId) ?? -1))
          continue;
        setBy(channelId, event, values.get(channelId));
        values.set(channelId, event.created_at);
        changed = true;
      }
      for (const [channelId, list] of setters) {
        let top = list.at(-1);
        if (!top || !quietEvent(top.event)) continue;
        // Only the event that set the current value can move it.
        if (values.get(channelId) !== top.event.created_at) {
          setters.delete(channelId);
          continue;
        }
        while (
          top &&
          values.get(channelId) === top.event.created_at &&
          quietEvent(top.event)
        ) {
          list.pop();
          // Newer activity than the value saved may have arrived meanwhile
          // without advancing it (an older reply on replay, or a person's
          // message in the same second).
          const retained = eligible(channelId);
          if (
            retained &&
            retained.id !== top.event.id &&
            retained.created_at <= top.event.created_at &&
            retained.created_at > (top.before ?? -1)
          ) {
            values.set(channelId, retained.created_at);
            setBy(channelId, retained, top.before);
          } else if (top.before === undefined) values.delete(channelId);
          else values.set(channelId, top.before);
          top = list.at(-1);
        }
        if (!list.length) setters.delete(channelId);
        changed = true;
      }
      if (changed) publish();
    },
    async refresh(input: readonly string[]) {
      if (closed || !read) return;
      const ids = [...new Set(input)];
      const atStart = new Map(values);
      const epoch = ++generation;
      active?.abort();
      const controller = new AbortController();
      active = controller;
      status = "loading";
      publish();
      const refreshed = new Map<string, number>();
      const refreshedBy = new Map<string, RelayEvent>();
      // Classified when merged, not when read: a profile or list can arrive
      // while later batches are still pending.
      const merge = (channelIds: readonly string[]) => {
        const next = new Map(values);
        for (const id of channelIds) {
          const displayed = values.get(id) ?? undefined;
          const started = atStart.get(id) ?? undefined;
          const result = refreshed.get(id);
          const changedDuringRead = displayed !== started;
          const by = refreshedBy.get(id);
          // The newest read event is agents-only, or an agent's message where
          // agents are quiet; the read can't see the activity behind it.
          const quiet = !!by && quietEvent(by);
          // With nothing known, a quiet agent message places the channel
          // only by older activity retained evidence knows of, which stays
          // revisitable in case it turns quiet too. That includes an
          // agents-only post where agents are quiet.
          if (
            quiet &&
            (!agentAudience(by) || quietAgent(by)) &&
            !values.has(id)
          ) {
            const fallback = eligible(id);
            next.set(id, fallback?.created_at ?? null);
            setters.delete(id);
            if (fallback) setBy(id, fallback, null);
            continue;
          }
          // An agents-only read keeps any known value, including absence.
          if (
            quiet
              ? values.has(id)
              : displayed !== undefined &&
                (result !== undefined ? displayed > result : changedDuringRead)
          )
            continue;
          // Retain authoritative absence through later refreshes and failures.
          next.set(id, result ?? null);
          // Turning quiet later, the event steps back to the value shown
          // before, or to older activity retained evidence knows of. An
          // agents-only read placed deliberately is no such event.
          if (by && !quiet) setBy(id, by, values.get(id));
          else setters.delete(id);
        }
        return next;
      };
      let offset = 0;
      try {
        for (; offset < ids.length; offset += CHANNEL_BATCH) {
          const batch = ids.slice(offset, offset + CHANNEL_BATCH);
          const events = await read(
            batch,
            AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
          );
          if (closed || epoch !== generation) return;
          for (const event of events) {
            const channelId = activityChannel(event);
            if (
              channelId &&
              batch.includes(channelId) &&
              CHANNEL_ACTIVITY_KINDS.includes(event.kind as never) &&
              event.created_at > (refreshed.get(channelId) ?? -1)
            ) {
              refreshed.set(channelId, event.created_at);
              refreshedBy.set(channelId, event);
            }
          }
        }
      } catch (error) {
        if (closed || controller.signal.aborted || epoch !== generation) return;
        // Batches that landed before the failure still apply.
        values = merge(ids.slice(0, offset));
        status = "error";
        // The relay's own refusal (400, 404, 422) is "unavailable" too, but the
        // same read fails the same way, so recovery must not retry it forever.
        transient =
          error instanceof ReadError && error.status !== undefined
            ? transientStatus(error.status)
            : isTransientFailure(error);
        publish();
        throw error;
      } finally {
        if (active === controller) active = undefined;
      }
      if (closed || epoch !== generation) return;
      const wanted = new Set(ids);
      const next = merge(ids);
      for (const id of next.keys()) if (!wanted.has(id)) next.delete(id);
      status = "ready";
      values = next;
      publish();
    },
    cancel() {
      generation++;
      active?.abort();
      active = undefined;
      if (status === "loading" || status === "error") {
        status = "idle";
        publish();
      }
    },
    /** Access loss fences reads and drops only channels no longer readable;
     * the others keep their values, so Recent sections keep their order. */
    retain(readable: (channelId: string) => boolean) {
      if (closed) return;
      generation++;
      active?.abort();
      active = undefined;
      const next = new Map([...values].filter(([id]) => readable(id)));
      for (const id of setters.keys()) if (!next.has(id)) setters.delete(id);
      const nextStatus = status === "loading" ? "idle" : status;
      if (next.size === values.size && nextStatus === status) return;
      values = next;
      status = nextStatus;
      publish();
    },
    clear() {
      if (closed) return;
      generation++;
      active?.abort();
      active = undefined;
      const emptyStatus = read ? "idle" : "unavailable";
      if (!values.size && status === emptyStatus) return;
      status = emptyStatus;
      values = new Map();
      setters = new Map();
      publish();
    },
    dispose() {
      closed = true;
      generation++;
      active?.abort();
      active = undefined;
      values.clear();
      setters.clear();
      listeners.clear();
      settled.clear();
    },
  };
}
