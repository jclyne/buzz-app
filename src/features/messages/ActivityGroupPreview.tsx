import { useChannelIdentityNames } from "../identity-names/react";
import type { MessageLinkOrigin } from "./MessageRow";
import { ActivityGroupActions } from "./ActivityGroupActions";
import { useActivityTypingReplacement } from "../conversation/typing-presentation";
import { useActivityFocusHandoff } from "./use-activity-focus-handoff";
import { useRef, type ReactNode } from "react";
import {
  ActivityDisclosure,
  ExpandedActivityGroupContext,
} from "./ActivityDisclosure";
import { useClockPreference } from "../../shared/clock-preference";
import { formatItemTimestamp } from "../../shared/datetime";
import { useLocalDay } from "../../shared/use-local-day";
import {
  ActivityOutcome,
  activityOutcomeLabel,
  activityOutcomeReason,
} from "./ActivityOutcome";
import { AgentResponsePreview } from "./AgentResponsePreview";
import {
  AgentOwnerHint,
  RemoteAgentHint,
  RemoteWorkIcon,
} from "./RemoteAgentHint";
import { useActivityIndicator } from "./use-activity-indicator";
import type { RelaySession } from "../relay/session";
import { ShimmerText } from "../../shared/design-system/ui/ShimmerText";
import { TypingDots } from "../../shared/design-system/ui/TypingDots";
import type { ActivityPresentation } from "./activity-presentation";
import { effectiveMessageAuthor } from "./activity-groups";
import { withoutRelayNotice } from "../relay/relayed-from";
import type { ChannelMessage, Profile } from "../relay/contracts";
import { avatarMedia } from "../../shared/avatar-source";
import { messagePreviewText } from "../conversation/message-preview-text";
import type { MediaSize } from "../relay/transport";

/** One stable disclosure for a run of activity, showing its latest speaker. */
export function ActivityGroupPreview({
  group,
  session,
  profiles,
  media,
  expanded,
  onToggle,
  layout = "timeline",
  renderHistory,
  openActivity,
  canOpenActivity,
}: {
  openActivity?:
    | ((target: string, origin?: MessageLinkOrigin) => boolean)
    | undefined;
  canOpenActivity?: ((target: string) => boolean) | undefined;
  group: ActivityPresentation;
  session?: RelaySession | undefined;
  profiles: ReadonlyMap<string, Profile>;
  media: (url: string, size?: MediaSize) => string | undefined;
  expanded: boolean;
  onToggle: () => void;
  layout?: "timeline" | "thread";
  renderHistory?: (row: ChannelMessage) => ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const disclosure = useRef<HTMLButtonElement>(null);
  const resolveName = useChannelIdentityNames(session, group.latest.channelId);
  useActivityFocusHandoff(container);
  const {
    latest: row,
    history,
    participants,
    retired,
    working,
    outcomes,
  } = group;
  const live = useActivityIndicator(
    session,
    row,
    !retired && (working || !group.followingMessage),
    group.liveParticipants,
    group.requestId,
  );
  useActivityTypingReplacement(
    session
      ? {
          session,
          channelId: row.channelId,
          threadRootId: row.threadRootId,
          pubkey: row.authorId,
          requestId: group.requestId,
        }
      : undefined,
    !!group.requestId,
    group.presentedParticipants,
  );
  // While collapsed, this group's dots are the working cue for its request's
  // working agents, so the conversation shows no second one for that request
  // until a newer message follows the group. Expanded, the working update
  // shows them instead.
  useActivityTypingReplacement(
    session
      ? {
          session,
          channelId: row.channelId,
          threadRootId: row.threadRootId,
          pubkey: row.authorId,
          requestId: group.requestId,
          presence: true,
        }
      : undefined,
    !!group.requestId &&
      !!group.workingParticipants.length &&
      !expanded &&
      !group.followingMessage,
    group.workingParticipants,
  );
  // Expanded, a row whose shown time repeats the row above keeps it only for
  // assistive technology; with seconds on, every row shows its time.
  useLocalDay();
  const { seconds } = useClockPreference();
  const nowSeconds = Date.now() / 1_000;
  let previousTime: string | undefined;
  const repeatsTime = (entry: ChannelMessage) => {
    if (!expanded || seconds) return false;
    const time = formatItemTimestamp(entry.createdAt, {
      withTime: true,
      nowSeconds,
    });
    const repeats = time === previousTime;
    previousTime = time;
    return repeats;
  };
  const primary = effectiveMessageAuthor(history[0] ?? row);
  const profile = profiles.get(primary);
  const named = (id: string) =>
    resolveName(id, profiles.get(id)?.name ?? id.slice(0, 10));
  const name = named(primary);
  const previewRow = group.workingUpdate ?? row;
  const speaker = named(effectiveMessageAuthor(previewRow));
  const previewContent = previewRow.relayedFrom?.verified
    ? withoutRelayNotice(previewRow.content, previewRow.relayedFrom.notice)
    : previewRow.content;
  const text = Array.from(
    messagePreviewText(previewContent).replace(/\s+/g, " "),
  );
  const preview =
    text.length > 280 ? `${text.slice(0, 279).join("")}…` : text.join("");
  const outcomeText = outcomes
    .map(
      (entry) => `${named(entry.agent)}: ${activityOutcomeLabel(entry.state)}`,
    )
    .join("; ");
  const namedPreview = `${speaker}: ${preview}`;
  const summaryLabel = [
    outcomeText,
    working
      ? `${speaker}: still working — ${preview}`
      : !outcomeText && namedPreview,
  ]
    .filter(Boolean)
    .join("; ");
  return (
    <AgentResponsePreview
      name={name}
      pubkey={primary}
      canOpenProfile={canOpenActivity}
      openProfile={openActivity}
      bylineHint={
        <>
          <RemoteAgentHint
            session={session}
            viewer={session?.viewer}
            pubkey={primary}
          />
          <AgentOwnerHint
            session={session}
            viewer={session?.viewer}
            pubkey={primary}
            resolveName={resolveName}
          />
        </>
      }
      participants={participants.map((id) => ({
        id,
        name: named(id),
        picture: avatarMedia(profiles.get(id)?.picture, media),
      }))}
      stackPrevious={!group.standalone}
      picture={avatarMedia(profile?.picture, media)}
      layout={layout}
    >
      <ActivityDisclosure
        container={container}
        trigger={disclosure}
        expanded={expanded}
        onToggle={onToggle}
        label={`${expanded ? "Collapse" : "Show"} activity history: ${summaryLabel}`}
        icon={
          <>
            <RemoteWorkIcon
              session={session}
              viewer={session?.viewer}
              pubkey={effectiveMessageAuthor(row)}
              active={working || live}
            />
            {working && <TypingDots size="message" />}
          </>
        }
        summary={
          outcomes.length ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              {outcomes.map((entry) => (
                <ActivityOutcome
                  key={entry.agent}
                  state={entry.state}
                  name={
                    participants.length > 1 ? named(entry.agent) : undefined
                  }
                />
              ))}
              {working && <ShimmerText active>{namedPreview}</ShimmerText>}
            </span>
          ) : (
            <ShimmerText active={working || live}>
              {participants.length > 1 ? namedPreview : preview}
            </ShimmerText>
          )
        }
        expandedSummary={outcomes.map((entry) => (
          <ActivityOutcome
            key={entry.agent}
            state={entry.state}
            name={participants.length > 1 ? named(entry.agent) : undefined}
          />
        ))}
        actions={
          session && (
            <ActivityGroupActions
              session={session}
              group={group}
              returnFocus={disclosure}
              active={expanded}
              profiles={profiles}
              open={openActivity}
              canOpen={canOpenActivity}
            />
          )
        }
      >
        {outcomes
          .filter(
            (entry) =>
              !history.some(
                (row) =>
                  row.authorId === entry.agent &&
                  row.notice === "execution-failure" &&
                  !row.edited &&
                  !row.attachments.length,
              ),
          )
          .map((entry) => (
            <p key={entry.agent} className="text-body-sm">
              {participants.length > 1 && `${named(entry.agent)}: `}
              {activityOutcomeReason(entry.state, entry.reason)}
            </p>
          ))}
        {expanded &&
          renderHistory &&
          history.map((entry) => (
            <div key={entry.id}>
              <ExpandedActivityGroupContext.Provider
                value={repeatsTime(entry) ? "repeat" : "time"}
              >
                {renderHistory(entry)}
              </ExpandedActivityGroupContext.Provider>
            </div>
          ))}
      </ActivityDisclosure>
    </AgentResponsePreview>
  );
}
