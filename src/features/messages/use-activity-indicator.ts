import { useRef, useSyncExternalStore } from "react";
import type { RelaySession } from "../relay/session";
import type { ChannelMessage } from "../relay/contracts";
import type { TypingEntry } from "../relay/typing";
import {
  channelTyping,
  useChannelTypingSubscription,
} from "../relay/use-channel-typing";
import { useChannelActivitySnapshot } from "../agents/use-channel-agent-activity";
import { ownsIndicator } from "../agents/request-activity";
import { currentActivity, workingRequests } from "../agents/current-activity";
import { useActivityTypingReplacement } from "../conversation/typing-presentation";

const empty: readonly TypingEntry[] = [];

/** A current, rendered activity row owns the live signal for its exact scope. */
export function useActivityIndicator(
  session: RelaySession | undefined,
  row: ChannelMessage,
  eligible: boolean,
  participants?: readonly string[],
  requestId?: string,
) {
  // Only the row that owns the live signal reads it; other rows must not
  // re-render on every typing pulse or activity step. Typing elsewhere, or in
  // another thread of a thread row's conversation, keeps the same snapshot.
  const source = eligible ? session?.typing : undefined;
  const scoped = useRef(empty);
  const readTyping = () => {
    const entries = channelTyping(source, row.channelId);
    if (!row.threadRootId) return entries;
    const next = entries.filter(
      (entry) => entry.threadRootId === row.threadRootId,
    );
    const last = scoped.current;
    if (
      next.length !== last.length ||
      next.some((entry, i) => entry !== last[i])
    )
      scoped.current = next;
    return scoped.current;
  };
  const typing = useSyncExternalStore(
    useChannelTypingSubscription(source, row.channelId),
    readTyping,
  );
  const activity = useChannelActivitySnapshot(
    eligible ? session?.agentActivity : undefined,
    row.channelId,
  );
  const represented = new Set(participants ?? [row.authorId]);
  const detail = eligible
    ? currentActivity(
        activity,
        typing,
        represented,
        row.channelId,
        row.threadRootId,
      )
    : undefined;
  // Top-level harness work uses its triggering request as the root, while its
  // published channel activity has no thread root. Match that known request,
  // never an arbitrary working thread in the same channel.
  const matches = (root: string | null | undefined) =>
    root === (row.threadRootId ?? null) ||
    (!row.threadRootId && !!requestId && root === requestId);
  // A proven cause (the local run that published this row, or its honored
  // signed claim) outranks a contradictory, possibly flattened, reply link.
  const proven =
    !!requestId &&
    (row.request === requestId ||
      (activity?.local ?? []).some(
        (work) =>
          work.agent === row.authorId &&
          work.channelId === row.channelId &&
          work.messageId === requestId &&
          !!work.publishedMessageIds?.includes(row.id),
      ));
  const requestIds = new Set([
    row.id,
    requestId,
    ...(proven ? [] : [row.replyParentId]),
  ]);
  const liveDetails = [...(detail ?? [])].filter(([agent, value]) => {
    if (!represented.has(agent) || !value.roots.some(matches)) return false;
    // Known local requests take precedence over conversation-only typing.
    // Yesterday's last activity row must not represent today's different turn.
    if (!requestId || !activity) return true;
    // Only work with no known request falls back to conversation scope.
    const turns = workingRequests(
      activity,
      agent,
      row.channelId,
      row.threadRootId,
    ).filter((ids) => ids.length);
    return (
      !turns.length ||
      turns.some((ids) =>
        ids.some(
          (id) =>
            requestIds.has(id) &&
            ownsIndicator(activity, row.channelId, agent, id),
        ),
      )
    );
  });
  const liveAgents = liveDetails
    .filter(([, value]) => value.roots.every(matches))
    .map(([agent]) => agent);
  const live = liveDetails.length > 0;
  useActivityTypingReplacement(
    session
      ? {
          session,
          channelId: row.channelId,
          threadRootId: row.threadRootId,
          pubkey: row.authorId,
        }
      : undefined,
    live,
    liveAgents,
  );
  return live;
}
