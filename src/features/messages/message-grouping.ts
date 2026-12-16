import type { ChannelMessage } from "../relay/contracts";
import { safeMessageUrl } from "../relay/message-content";
import type { MessageRenderer } from "../conversation/contracts";
import { calendarDay } from "../../shared/datetime";

export function continuesMessageGroup(
  previous: ChannelMessage | undefined,
  current: ChannelMessage,
): boolean {
  return (
    !!previous &&
    !previous.membership &&
    !current.membership &&
    // Legacy output has no workflow ID: one relay signer is not one workflow.
    !previous.workflowOwnerId &&
    !current.workflowOwnerId &&
    !current.sentFromThread &&
    !previous.sentFromThread &&
    // A relayed line is another agent's, never part of its signer's group.
    !previous.relayedFrom?.verified &&
    !current.relayedFrom?.verified &&
    previous.channelId === current.channelId &&
    previous.authorId === current.authorId &&
    // Agent activity stacks under anything; details are for people too, so
    // they stack with the author's messages.
    (current.audience === "agents" || previous.audience !== "agents") &&
    current.createdAt >= previous.createdAt &&
    current.createdAt - previous.createdAt <= 5 * 60 &&
    calendarDay(previous.createdAt) === calendarDay(current.createdAt)
  );
}

/** Only same-author activity can bridge two public messages. */
export function publicMessageNeighbor(
  rows: readonly ChannelMessage[],
  index: number,
  direction: -1 | 1,
  gutterIds?: ReadonlySet<string>,
) {
  for (
    let next = index + direction;
    next >= 0 && next < rows.length;
    next += direction
  ) {
    const row = rows[next];
    if (!row || gutterIds?.has(row.id)) continue;
    if (row.audience !== "agents") return row;
    if (rows[index] && row.authorId !== rows[index]?.authorId) return undefined;
  }
  return undefined;
}

/** The conversation's latest message for its working cue: the newest public
 * message, past agent-only activity and membership notes. A note about who
 * joined or left sits beside the work it follows; it never pushes a live
 * bubble out of view of the conversation's end. */
export function latestConversationMessage(rows: readonly ChannelMessage[]) {
  return newestRow(rows, (row) => row.audience !== "agents" && !row.membership);
}

/** A live typing preview stacks under the preceding message only when that
 * author is the sole live agent; multi-agent previews name every participant
 * on their own row. */
export function liveAgentsStackWithPrevious(
  liveAgents: readonly string[],
  previousAuthor: string | undefined,
): boolean {
  return (
    !!previousAuthor &&
    liveAgents.length === 1 &&
    liveAgents[0] === previousAuthor
  );
}

/** The newest row passing `test`, without copying every row before it. */
export function newestRow(
  rows: readonly ChannelMessage[],
  test: (row: ChannelMessage) => boolean,
) {
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index];
    if (row && test(row)) return row;
  }
  return undefined;
}

/** Consecutive eligible titles share a measured seam. Day and unread dividers
 * remain in chronological order rather than disappearing inside a stack. */
export function gutterRuns(
  rows: readonly ChannelMessage[],
  eligible: (row: ChannelMessage) => boolean,
  boundary?: string,
) {
  const runs: { ids: string[]; gutter: ChannelMessage[] }[] = [];
  let run: (typeof runs)[number] | undefined;
  for (const row of rows) {
    if (!eligible(row)) {
      run = undefined;
      continue;
    }
    if (
      !run ||
      row.id === boundary ||
      calendarDay(run.gutter[0]?.createdAt ?? row.createdAt) !==
        calendarDay(row.createdAt)
    ) {
      run = { ids: [], gutter: [] };
      runs.push(run);
    }
    run.ids.push(row.id);
    run.gutter.push(row);
  }
  return runs;
}

export const isAttachmentOnly = (row: ChannelMessage) =>
  !row.content.trim() &&
  !row.diff &&
  !row.agentEnvelope &&
  row.attachments.length > 0 &&
  row.attachments.every((attachment) => !!safeMessageUrl(attachment.url));

/** Whether a row draws its whole message itself, like a diff, instead of
 * sitting in a bubble. Timelines ask it of a row's neighbours to space them. */
export const ownsSurface = (
  row: ChannelMessage,
  renderer: MessageRenderer | undefined,
) => !!row.diff || (!isAttachmentOnly(row) && !!renderer?.ownsSurface);
