import { createAgentWorkspaces } from "./agent-workspaces";
import { connectExternalAgent } from "./external-bridge";
import { MODEL_FIELDS, resolveModelRoute, routable } from "./model-routing";
import { hasMember } from "../relay/membership";
import { wakeGap } from "../relay/wake-gap";
import { followUpQueue } from "../messages/follow-up-queue";
import type {
  AgentModelSettingsContext,
  AgentModelSettingsReadout,
} from "./model-settings";
import {
  createSessionAdmissions,
  type AgentSessionRouter,
} from "./session-admission";
import {
  createMentionPlacements,
  PLACEMENT_NOTE_LIMIT,
  type MentionPlacer,
} from "./mention-placement";
import { mentionContext, type MentionContextSource } from "./mention-context";
import type {} from "../navigation/service";
import {
  createAgentExecutions,
  type AgentExecutionProvider,
  type AgentExecutionSession,
} from "./execution";
import type { JsonValue } from "../navigation/targets";
import { removeSessionPrompts } from "./session-prompts";
import { removeStandaloneSessions } from "./standalone-sessions";
import {
  attentionSpend,
  attentionWakes,
  removeAttentionWakes,
} from "./attention-spend";
import { appClient, readFile } from "../../buzz-mcp/app-client";
import { respond } from "../../buzz-mcp/rpc";
import { memorySlug } from "./memory";
import {
  deleteMemory,
  type MemoryStore,
  writeMemory,
} from "../../buzz-mcp/memory-write";
import type { ExternalScope } from "./external-connection";
import { externalMcpEnabled } from "./external-connection";
import { connectMcp } from "../../buzz-mcp/connection";
import { harnessKit } from "../agent-harness/kit";
import { repositoriesContext } from "../communities/repositories";
import type {
  HostMcpServer,
  HostProcess,
  HostProcessOptions,
} from "../host/service";
import { spawnAgentCommand } from "./command";
import { bundledAttention } from "./attention-command";
import {
  CHAT_KINDS,
  interestPaused,
  sourceCompleted,
  sourceSignature,
} from "./attention";
import { AgentProtectionService } from "../agent-protection/service";
import { createLocalAgentActivity } from "./local-activity";
import { remoteStop } from "./remote-stop";
import { bindKeepAwake } from "./keep-awake";
import { AgentConfigStore, type Subject } from "./agent-config";
import { isSynced, resolveStart } from "./agent-start";
import {
  type CommunityConfig,
  type ConfigAgent,
  type ConfigBase,
  type Side,
  changes,
  communityConfig,
  SIDE_TYPE,
  SIDES,
} from "./community-config";
import { headFields, type Saved } from "./config-writes";
import {
  agentSubject,
  createConfigChannels,
  importedTeamId as syncedTeamId,
} from "./config-channels";
import {
  SyncedTeams,
  teamArtifact,
  teamBody,
  teamSources,
} from "./team-config";
import type { TeamResult, TeamSent } from "./team-ops";
import type { RevertOutcome } from "./AgentConfigHistory";
import { PanelSubview } from "../panels/PanelSubview";
import { AgentSaveButton } from "./AgentSaveButton";
import { useOpenTranscript } from "./OpenedConversation";
import { TranscriptPanel } from "./TranscriptPanel";
import { isBundledOwner, isIssuedOwner } from "../../plugins/provenance";
import { pluginInstalled } from "../../plugins/installation-status";
import { pluginCallerLive } from "../../plugins/status";
import {
  awaitRecommendation,
  candidatesFor,
  offRecommended,
  onRecommended,
  pickRecommendedSurely,
  recommendationFinal,
  recommendationReady,
  recommendedCandidates,
  type RecommendedPick,
  SOURCE_MS,
  withRecommended,
} from "./recommended";
import {
  checkNote,
  noteId,
  noteOf,
  notesOf,
  type PluginNote,
  withNote,
} from "./plugin-notes";
import {
  compactionProposalProblem,
  settingsProposalMatches,
  settingsProposalProblem,
} from "./settings-proposal";
import { nativeRelayInfo } from "../relay/native";
import {
  AgentRunners,
  type Connection,
  type GuardedWakeOutcome,
  type Revision,
  TIMEOUT_LIMIT_MS,
} from "./runner";
import { CoreMemoryCache } from "./core-memory-cache";
import {
  createAgentHooks,
  dispatchAgentHooks,
  type AgentHook,
  type AgentHookContext,
  type AgentHookDispatchOptions,
} from "./hooks";
import { type AgentBinding, agentBinding, liveOf } from "./agent-binding";
import { ownerReads, readyAgentReads, type AgentReads } from "./reads";
import { type CancelTurnStatus, ControlUnanswered } from "./agent-control";
import { AgentInbox } from "./inbox";
import { createToolOperation, type AgentToolProvider } from "./tool-operation";
import {
  AgentMessageOutbox,
  messageQueues,
  readAgentMessageReceipt,
  type AgentMessageDelivery,
} from "./message-delivery";
import {
  assignConversationFolder as assignFolder,
  ALREADY_STARTED,
  conversationFolder as storedFolder,
  conversationKey,
} from "./conversation-folders";
import {
  conversationInstructions as storedInstructions,
  forgetConversationInstructions,
  setConversationInstructions as storeInstructions,
} from "./conversation-instructions";
import {
  checkedSections,
  conversationSections as storedSections,
  forgetConversationSections,
  setConversationSections as storeSections,
  sectionsClaims,
  usableSections,
} from "./conversation-sections";
import { pluginSection } from "../agent-harness/sections";
import type { SectionChoices } from "../agent-harness/sections/choices";
import { placeOf, replacedBy } from "../agent-harness/sections/compose";
import {
  type InstructionSources,
  readInstructionBlocks,
} from "../agent-harness/instruction-blocks";
import { worksElsewhere } from "../agent-harness/project";
import { ownerChoices } from "./prompt-sections";
// Agents: agents that are plugins from the start. A plugin registers an agent
// type (its summary line, peek view, settings tabs and `run`); each agent made
// from it has its own native-held key, an `agent-attention/v1` configuration the
// app owns and the agent edits through its handle, and a config blob the type
// owns. The app delivers matching live events to
// `run` from the stream the owner already receives in the agent's community,
// selected or not, so no plugin opens a socket or a REQ.
//
// A hosted type's provider holds the key and runs the agent instead. The app
// creates it through the type's `remote` steps and signs only the owner's
// attestation. Every agent of either kind is listed in the owner's kind 30177
// records with its type as the `runtime` tag, so every device of the owner's
// can show it: as here, hosted, or on another device.
import { migrateAgentStorage } from "./migrate-storage";
import { migrateWatchFilters } from "./migrate-filter";
import { migrateWatchKeywords } from "./migrate-keywords";
import {
  agentPageRecovered,
  agentStorage,
  executionStorage,
  type AgentStore,
} from "./state";
import { MentionListeners } from "./mention-listeners";
import { Service, symbols, type Context } from "@deepseek-ai/cordis";
import { npubEncode } from "nostr-tools/nip19";
import { bytesToHex } from "nostr-tools/utils";
import {
  createContributions,
  type Contribution,
} from "../../plugins/contributions";
import { channelTemplates, templateAgents } from "../channel-templates/local";
import { moveHome, TeamMoves, type SyncState } from "./team-migration";
import { NoTeamChannel, teamResultOf } from "./team-ops";
import type { LocalAgentsSnapshot } from "./local";
import { unshare } from "./agent-share";
import {
  deleteAgentRecord,
  publishAgentRecord,
  type AgentRecordBody,
  removeAgentFromChannels,
  removeRelayAgent,
  archiveAgent,
  type OwnerConsent,
} from "./relay-removal";
import { UnattestedProfile } from "../relay/identity-archives";
import {
  communityDestination,
  RelayPolicyError,
  relayOrigin,
  resolveCommunity,
} from "../communities/destination";
import {
  prepareRemoteAgentAuthorization,
  type NipOaAuthorization,
} from "../host/service";
import { avatarSource } from "../../shared/avatar-source";
import { publicKeyLabels } from "../../shared/identity/public-key";
import {
  eventDto,
  hasEventProof,
  newer,
  type EventData,
  type RelayEvent,
} from "../relay/events";
import { relayPartition } from "../relay/partition";
import { threadReference } from "../relay/thread-reference";
import { reactionTarget } from "../relay/reaction-target";
import { agentSender as classedAsAgent } from "../relay/quiet-agents";
import {
  type ModelRouter,
  setModelRouters,
  type TurnPick,
  withRoutes,
} from "./model-routes";
import { channelTabs } from "../../bundled/channels/useChannelTabState";
import type { RelayData } from "../relay/service";
import type { RelaySession } from "../relay/session";
import { replyInvocationIntents } from "../relay/messages";
import {
  addressesFallbackAgent,
  folderFallbackAdmissions,
  saveFolderFallback,
  TurnFolderError,
  type MissingFolderFallback,
} from "./turn-folder-fallback";
import { INVOCATION_INTENT_VERSION } from "../relay/contracts";
import { parseSlug, type AttentionObject } from "./attention";
import type { ClassifierAvailability } from "./attention-objects";
import { excerpt, mentionFacts, type ClassifierContext } from "./classifier";
import type { Decisions, DecisionProviderStatus } from "../decisions/service";
import {
  nativeAgents,
  type AgentIdentity,
  type Carry,
  type AgentsNative,
  type OldTeam,
  type PortSource,
} from "./native";
import { agentKey, pubkeyOf, type AgentKey } from "./membership";
import {
  readArchiveUnchecked,
  readRecords,
  recordKey,
  recordText,
  readTeams,
  readUnfinished,
  setAttention,
  writeArchiveUnchecked,
  recentEntries,
  removeRecord,
  splitLegacyRecords,
  writeRecord,
  writeTeams,
  writeUnfinished,
  withProgress,
  type AgentRecord,
  type AttentionEntry,
  type TimerProgress,
  type Team,
  type Unfinished,
} from "./store";
import { isHuddleRoom } from "../huddle/lifecycle";
import { flatChannel, soloChat } from "./solo-chat";
import {
  addWritten,
  agentSender,
  attentionChanges,
  mirrored,
  ownerSender,
  pendingSet,
  publishChanges,
  relayAttention,
  type AttentionSet,
  type RelayAttention,
  type Written,
} from "./attention-relay";
import {
  readCheckpoints,
  splitLegacyCheckpoints,
  writeCheckpoints,
  type Checkpoints,
} from "./catch-up";
import {
  readInterrupted,
  readSavedInterrupted,
  writeInterrupted,
} from "./interrupted";
import {
  autoResumes,
  readAutoResumed,
  readAutoResumes,
  saveAutoResumed,
} from "./auto-resume";
import { AttentionSources, type AttentionProducer } from "./attention-sources";
import type { ImportedAttention } from "./snapshot-attention";
import { type AddedTool, BUZZ_SESSION } from "../../buzz-mcp/session-tools";
import { nameSoloChat } from "./solo-chat-name";
import { visibleTeams } from "./visible-teams";
import {
  clearDeletedDefaultAgent,
  defaultAgentControl,
  forgetDefaultAgent,
} from "../solo/default-agent";
import type { DeviceSettings } from "../../shared/device-settings";
import {
  gatewayRoutes,
  HARNESS,
  TURN_READINESS_WAIT_MS,
} from "./gateway/route";

import type {
  Agent,
  AgentAddedTab,
  AgentAvatarSource,
  AgentChange,
  AgentCommunities,
  AgentCreationRequest,
  AgentInstructions,
  AgentInstructionBlock,
  AgentInstructionBlocks,
  AgentReadout,
  Agents,
  AgentsSnapshot,
  AgentType,
  AgentUpdate,
  AgentUpdateRequest,
  AgentVoicePipe,
  AgentWake,
  ConfigBinding,
  ConfigHistory,
  ConversationSection,
  GatewayHarnessSource,
  HandoffSource,
  HostedAgentType,
  HostedAttention,
  HostedAttentionRead,
  HostedInstructions,
  Models,
  ModelSettings,
  NewAgent,
  NoteChange,
  Ported,
  PortInput,
  RecommendedSource,
  RegisteredAgentAvatarSource,
  RegisteredAgentType,
  RemoteAgentType,
  RetypePreview,
  SessionControlAction,
  SessionPlace,
  SessionState,
  TeamChange,
  TeamPort,
  TeamReadout,
  TeamUpdateRequest,
  Trigger,
  TurnInstructions,
} from "./types";
export type * from "./types";
/** Most UTF-8 bytes one `AgentInstructions` text may have, after trimming.
 * It goes with every turn, so this matches a watch classifier's true/false
 * text, not the once-a-session blocks such as agent instructions. */
const INSTRUCTIONS_TEXT_LIMIT = 4 * 1024;
/** Most UTF-8 bytes one conversation's instructions may have, after
 * trimming: room for a role's text, still small enough to send each turn. */
const CONVERSATION_INSTRUCTIONS_LIMIT = 8 * 1024;
/** A hosted agent's instructions changed since the caller read them. */
export const HOSTED_INSTRUCTIONS_CHANGED =
  "Its instructions were changed elsewhere. Check the latest, then try again.";
/** The provider's session name; undefined when it has none or throws. */
function attentionSession(provider: NonNullable<RemoteAgentType["attention"]>) {
  if (!provider.session) return "";
  try {
    return provider.session();
  } catch (error) {
    console.warn("A hosted agent type's attention session failed", error);
    return undefined;
  }
}
/** Whether the binding's owner owns the agent, by the partition Yours uses. */
function ownedBy({ owner }: Pick<AgentIdentity, "owner">, binding: Binding) {
  return binding.scope === relayPartition(binding.origin, owner);
}
/** Whether the agent is in Yours under the binding: its owner's, there. */
function yours(identity: AgentIdentity, binding: Binding) {
  return (
    !identity.deleted &&
    originOf(identity.relay) === binding.origin &&
    ownedBy(identity, binding)
  );
}
/** The selected community is not the one a creation was prepared for. */
export class CommunityChanged extends Error {
  constructor() {
    super(
      "The community changed while saving. Save again to create the agent here.",
    );
    this.name = "CommunityChanged";
  }
}

/** Whether `value` can be sent as JSON, as every session's tool list is. */
const serializable = (value: unknown) => {
  try {
    JSON.stringify(value);
    return true;
  } catch {
    return false;
  }
};
/** Bounds one cleanup attempt, whose relay steps otherwise wait on the outbox. */
const CLEANUP_TIMEOUT_MS = 60_000;
/** How long this device's own relay attention writes show before a set
 * from the relay must show them. */
const WRITTEN_MS = 60_000;
const TIMER_TICK_MS = 5_000;
/** How often a failed connection to an unselected community is tried again. */
const RETRY_MS = 30_000;
/** How long a tool call waits for a reloading community; past the 8-second
 * connection deadline, so a failed reload reports its own error. */
const RELOAD_WAIT_MS = 10_000;
/** How often agents are said to be online; the relay keeps it 180 seconds. */
const PRESENCE_MS = 60_000;
/** The most agents one presence event names. */
const PRESENCE_BATCH = 256;
const EMPTY = Object.freeze({});
const blank = (key: AgentKey): AgentRecord => ({
  pubkey: key,
  attention: EMPTY,
  config: undefined,
});
/** What a membership other than the agent's home keeps of `record`: its
 * attention and timers. */
const ownRecord = (
  key: AgentKey,
  { config: _, ...record }: AgentRecord,
): AgentRecord => ({ ...record, pubkey: key, config: undefined });
/** `record` with the owner's `change` to its settings; throws when the
 * change is not valid for it. */
function changed(record: AgentRecord, change: AgentChange): AgentRecord {
  for (const [slug, expected] of Object.entries(
    change.attentionExpected ?? {},
  )) {
    if (JSON.stringify(record.attention[slug]) !== JSON.stringify(expected))
      throw new Error("Attention changed. Review it and try again.");
  }
  let next = record;
  if (change.config !== undefined) next = { ...next, config: change.config };
  if (change.attentionEnabled !== undefined) {
    const { attentionEnabled: _, ...rest } = next;
    next = change.attentionEnabled ? { ...rest, attentionEnabled: true } : rest;
  }
  for (const [slug, value] of Object.entries(change.attention ?? {}))
    next = setAttention(
      next,
      slug,
      value,
      undefined,
      change.restart?.includes(slug) ? "restart" : undefined,
    );
  for (const [slug, { enabled, expected }] of Object.entries(
    change.watchEnabled ?? {},
  )) {
    const current = next.attention[slug];
    if (!current || JSON.stringify(current) !== JSON.stringify(expected))
      throw new Error(
        "This watch changed. Review its current settings and try again.",
      );
    if (current.value.type === "interest") throw new Error("Choose a watch");
    if (enabled && current.value.type === "timer" && !current.value.enabled)
      throw new Error("Ask the agent to rearm this timer.");
    if (current.value.enabled !== enabled) {
      const history = next.attentionHistory;
      const completed = sourceCompleted(next.sourceRuns, current);
      next = setAttention(next, slug, { ...current.value, enabled });
      if (history) next = { ...next, attentionHistory: history };
      const updated = next.attention[slug];
      if (completed && updated)
        next = {
          ...next,
          sourceRuns: { ...next.sourceRuns, [slug]: sourceSignature(updated) },
        };
    }
  }
  // As the spec's writer: an Interest stays while anything still uses it,
  // a skipped watch too, which would otherwise run without it.
  const uses = [
    ...Object.values(next.attention),
    ...Object.values(next.skipped ?? {}),
  ].map(({ value }) => value as { type?: unknown; interest_id?: unknown });
  for (const [slug, value] of Object.entries(change.attention ?? {})) {
    const id = parseSlug(slug)?.id;
    if (value !== null || !slug.startsWith("interest/") || !id) continue;
    if (
      uses.some(
        (value) =>
          value && value.type !== "interest" && value.interest_id === id,
      )
    )
      throw new Error(
        "Remove or move the watches and timers that use this Interest first",
      );
  }
  return next;
}
/** A new agent's settings: its type's defaults. */
function defaults(pubkey: string, type: RegisteredAgentType) {
  const { config, attention = {} } = type.defaults();
  let record: AgentRecord = { pubkey, attention: {}, config };
  for (const [slug, value] of Object.entries(attention))
    record = setAttention(record, slug, value);
  return record;
}
/** A classifier runs where its provider is ready, or cannot confirm its
 * setup but may still answer; see the runner's `classify`. */
const classifierRuns = (
  status: DecisionProviderStatus | "unavailable" | undefined,
): ClassifierAvailability =>
  status === "ready" || status === "unconfirmed" ? "available" : "unavailable";

/** How long the classifier waits for a reply's parent before it goes on. */
const PARENT_LOOKUP_MS = 5_000;
/** How long each read of an owner's memory edit may take. */
const MEMORY_EDIT_TIMEOUT_MS = 30_000;
const message = (error: unknown) =>
  String(error instanceof Error ? error.message : error);
/** The one of `items` whose id or exact name is `target`. */
function pick<T>(
  items: readonly T[],
  target: string,
  keys: (item: T) => readonly [string, string],
  noun: "agent" | "team",
): T {
  const byId = items.find((item) => keys(item)[0] === target);
  if (byId) return byId;
  const named = items.filter((item) => keys(item)[1] === target);
  if (named.length > 1)
    throw new Error(
      `Several ${noun}s have that name; use its ${noun === "agent" ? "pubkey" : "id"}`,
    );
  const [found] = named;
  if (!found)
    throw new Error(`Your owner has no ${noun} here by that name or id`);
  return found;
}
/** The team sections for agent `self`: each team it is on, its members that
 * still exist by name and npub (by npub alone where `agents` has no name),
 * and the team's instructions. */
export function teamPrompt(
  teams: readonly Team[],
  agents: readonly Readonly<{ pubkey: string; name?: string }>[],
  self: string,
) {
  const names = new Map(agents.map((agent) => [agent.pubkey, agent.name]));
  return teams
    .filter((team) => team.members.includes(self))
    .map((team) => {
      const roster = team.members.flatMap((pubkey) => {
        if (!names.has(pubkey)) return [];
        const name = names.get(pubkey);
        const npub = npubEncode(pubkey);
        return [
          `- ${name === undefined ? npub : `${name} (${npub})`}${pubkey === self ? ", you" : ""}`,
        ];
      });
      return [
        "<team>",
        `You are on the team ${JSON.stringify(team.name)}. Its members, you included:`,
        ...roster,
        "Mention a teammate by name, with their npub, to reach them.",
        ...(team.instructions.trim()
          ? [
              "<team-instructions>",
              team.instructions.trim(),
              "</team-instructions>",
            ]
          : []),
        "</team>",
      ].join("\n");
    })
    .join("\n\n");
}
export { fromOwner, mentionAuthority } from "./owner-attestation";
import { freezeArray } from "../../shared/freeze-array.ts";
import { clearMcpFailures, type McpList, mcpStatus } from "./mcp-servers";

type Binding = {
  scope: string;
  origin: string;
  viewer: string;
  session: RelaySession;
  /** The community UUID the session's transport read from NIP-11, if any. */
  communityId?: string | undefined;
  /** Aborts when this binding is replaced, so no work outlives its session. */
  controller: AbortController;
  stopLive: () => void;
  connection: Connection;
  /** The channels its agents' watches name that it keeps live, and its stop. */
  attending?: Readonly<{ key: string; stop: () => void }>;
  /** The agents it hears the owner's control frames for, and its stop. */
  controlling?: Readonly<{ key: string; stop: () => void }>;
  /** Its config support while no config channels are up: being checked, the
   * check failed (and when), or the relay has none. */
  support?: "checking" | "unsupported" | Readonly<{ failed: number }>;
};
/** An agent's own connection on a host that connects each agent as itself,
 * with what it keeps live for that agent's watches and Stop. */
type OwnConnection = Pick<Binding, "attending" | "controlling"> & {
  binding: AgentBinding;
  session: RelaySession;
  scope: string;
  /** When its listener started; a same-scope replacement keeps it. */
  start: number;
  /** Aborts when the connection closes. */
  controller: AbortController;
  close: () => void;
  stop: () => void;
};
/** A community the viewer has an agent in, and its session while live. */
type Bound = {
  relay: RelayData;
  stop: () => void;
  binding?: Binding | undefined;
  /** When its failed connection was last tried again. */
  retried?: number;
  /** Whether its relay is reloading in place. */
  reloading?: true;
  /** Who its last session listened as, and since when. */
  listened?: {
    viewer: string;
    scope: string;
    start: number;
    mentionStart?: number;
  };
};
/** A saved identity, which is the agent's membership in one community, with
 * that membership's key. */
type Member = AgentIdentity & Readonly<{ key: AgentKey }>;
/** A change of type, as planned from the agent's settings now. */
type RetypePlan = Readonly<{
  record: AgentRecord;
  adopted: unknown;
  preview: RetypePreview;
}>;
/** The origin a relay URL or community ID names, if it is a valid one. */
const originOf = (value: string) => {
  try {
    return communityDestination(value).url;
  } catch {
    return undefined;
  }
};
/** The origin a relay URL or community ID names whatever the relay policy:
 * the identity its keys and synced config are stored under, never permission
 * to connect. */
const storedOrigin = (value: string) => {
  try {
    return resolveCommunity(value).url;
  } catch {
    return undefined;
  }
};
/** Whether this build's relay policy refuses a relay URL or community ID. */
const relayBlocked = (value: string) => {
  try {
    communityDestination(value);
    return false;
  } catch (error) {
    return error instanceof RelayPolicyError;
  }
};
/** One of the viewer's kind 30177 agent records. Ones without a `runtime`
 * are earlier agent systems', not shown; replacing one keeps its settings. */
type Listing = Readonly<{
  pubkey: string;
  name: string;
  picture?: string;
  runtime?: string;
  /** The record as read or written, kept by the next one written. */
  prior?: AgentRecordBody | undefined;
}>;
const RUNTIME = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/;
/** The newest record of each agent, read as listings. */
function listingsOf(events: readonly EventData[], viewer: string) {
  const heads = new Map<string, EventData>();
  for (const event of events) {
    const d = event.tags.find((tag) => tag[0] === "d")?.[1] ?? "";
    if (event.kind === 30177 && event.pubkey === viewer)
      heads.set(d, newer(heads.get(d), event));
  }
  const listings: Listing[] = [];
  for (const [pubkey, event] of heads) {
    if (!/^[0-9a-f]{64}$/.test(pubkey)) continue;
    const runtime = event.tags.find((tag) => tag[0] === "runtime")?.[1] ?? "";
    let body: unknown = null;
    try {
      body = JSON.parse(event.content);
    } catch {}
    const content =
      body && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    const name = typeof content.name === "string" ? content.name.trim() : "";
    const picture = recordPicture(content.picture);
    listings.push(
      Object.freeze({
        pubkey,
        name,
        ...(picture ? { picture } : {}),
        ...(RUNTIME.test(runtime) ? { runtime } : {}),
        prior: { content, tags: event.tags },
      }),
    );
  }
  return freezeArray(listings);
}
/** A picture as a record carries it: an HTTPS image URL, never inline data. */
const recordPicture = (value: unknown) => {
  const source = avatarSource(value);
  return source?.startsWith("https:") ? source : undefined;
};
/** A proposed picture as a record carries it; refuses any other. */
const proposedPicture = (value: string | undefined) => {
  if (value === undefined) return undefined;
  const picture = recordPicture(value);
  if (!picture) throw new Error("Propose an HTTPS image URL as the picture");
  return picture;
};
/** The `wss://` URL of a community, as agents and their providers know it. */
const wssOf = (origin: string) =>
  relayOrigin(origin).replace(/^https:/, "wss:");

/** Each agents service's runners. Not a field: cordis hands plugins a proxy
 * that reads any data property, and the runners make run handles that hold
 * host-only capabilities such as the device settings registry. Not `#private`
 * either: methods a plugin calls run with cordis's proxy as `this`. */
const agentRunners = new WeakMap<object, AgentRunners>();
const runnersOf = (service: object): AgentRunners => {
  const self =
    (Reflect.get(service, symbols.original) as object | undefined) ?? service;
  const runners = agentRunners.get(self);
  if (!runners) throw new Error("This agents service has no runners");
  return runners;
};

/** What an agent's own connection is made from: a live session signed in as
 * the agent, in its own partition of its community. */
type OwnLive = Readonly<{
  origin: string;
  scope: string;
  session: RelaySession;
  relay: RelayData;
  memoryListing?: AgentReads["memoryListing"];
}>;
type OwnAgent = Pick<Member, "key" | "owner" | "pubkey">;
let bindOwn: (
  service: AgentsService,
  agent: OwnAgent,
  live: OwnLive,
) => () => void;
/** Runs the agent on `live`, a session signed in as the agent itself, rather
 * than on its owner's, until the returned stop. A host that connects each
 * agent as itself calls it; it is no method of the service, which cordis
 * hands to every plugin. */
export function connectAgent(
  service: AgentsService,
  agent: OwnAgent,
  live: OwnLive,
) {
  const self =
    (Reflect.get(service, symbols.original) as AgentsService | undefined) ??
    service;
  return bindOwn(self, agent, live);
}

let prepareAgentRestart: (
  service: AgentsService,
) => Promise<(() => Promise<void>) | null>;
/** Restart admission belongs to the host. Cordis exposes service methods
 * to plugins, including methods omitted from the plugin's TypeScript type. */
export function agentRestartControls(service: AgentsService) {
  const runners = runnersOf(service);
  return {
    hasPendingWork: () => runners.hasPendingWork(),
    holdStarts: () => runners.holdStarts(),
    holdForRestart: () => prepareAgentRestart(service),
  };
}

export class AgentsService extends Service implements Agents {
  static {
    bindOwn = (service, agent, live) => service.#connectAgent(agent, live);
    prepareAgentRestart = (service) => service.#holdForRestart();
  }
  private readonly sessionAdmissions;
  readonly invocationSubthreads = true as const;
  readonly invocationTurnContext = true as const;
  readonly invocationIntentVersion = INVOCATION_INTENT_VERSION;
  registerSessionRouter(router: AgentSessionRouter) {
    this.sessionAdmissions.register(this.ctx, router);
  }
  private readonly mentionPlacements;
  registerMentionPlacement(placer: MentionPlacer) {
    this.mentionPlacements.register(this.ctx, placer);
  }
  private readonly mentionContexts;
  registerMentionContext(source: MentionContextSource) {
    if (
      typeof source?.id !== "string" ||
      !/^[a-z0-9][a-z0-9._-]*$/.test(source.id) ||
      typeof source.note !== "function"
    )
      throw new Error("A mention context source needs an id and note callback");
    this.mentionContexts.register(this.ctx, source);
  }
  private readonly executions;
  private async checkExecution(key: AgentKey, type: string) {
    if (!(await this.executions.inspect(key))) return;
    if (!this.types().find((kind) => kind.key === type)?.execution)
      throw new Error(
        "This runtime does not support the saved execution binding",
      );
    await this.executions.check(key, type);
  }
  private async checkExecutionType(pubkey: string, type: string) {
    for (const member of this.identities)
      if (member.pubkey === pubkey && !member.deleted)
        await this.checkExecution(member.key, type);
  }

  registerExecution(provider: AgentExecutionProvider) {
    this.executions.register(this.ctx, provider);
  }
  /** The plugins running agent work: their agent types have work in a lane
   * or a turn working, or their execution providers have open sessions.
   * Replacing such a plugin stops that work. */
  readonly workingPlugins = () => [
    ...new Set([
      ...runnersOf(this).workingPlugins(),
      ...this.executions.inUse(),
    ]),
  ];
  async bindExecution(
    key: AgentKey,
    binding: Readonly<{ id: string; config?: JsonValue }>,
  ) {
    const member = this.liveMember(key);
    if (
      !member ||
      !this.types().find((type) => type.key === member.type)?.execution
    )
      throw new Error("This agent does not support plugin execution");
    if (member.protection)
      throw new Error("Plugin execution does not support protected agents");
    if (!this.types().find((type) => type.key === member.type)?.retire)
      throw new Error(
        "This runtime cannot safely change its execution provider",
      );
    await runnersOf(this).retype(key, member.name, () =>
      this.typeChange(member, async (retire) => {
        await retire();
        await this.executions.bind(this.ctx, key, member.type, binding);
      }),
    );
  }
  executionBinding(key: AgentKey) {
    if (!this.liveMember(key)) throw new Error("No such agent on this device");
    return this.executions.read(key);
  }
  async startsProtected() {
    return (await this.protection.snapshot()).defaults !== null;
  }
  async inspectExecution(key: AgentKey) {
    if (!this.liveMember(key)) throw new Error("No such agent on this device");
    return this.executions.inspect(key);
  }
  async execution(key: AgentKey, session: AgentExecutionSession) {
    const member = this.liveMember(key);
    if (!member) throw new Error("No such agent on this device");
    if (member.protection && (await this.executions.inspect(key)))
      throw new Error("Plugin execution does not support protected agents");
    return this.executions.open(this.ctx, key, member.type, session);
  }
  private readonly hookContributions;
  registerHook(hook: AgentHook) {
    const adapter = this.contributions
      .snapshot()
      .find((type) => type.key === hook.harness);
    if (adapter && !adapter.hooks?.events.includes(hook.event))
      throw new Error(
        `Hook event ${hook.event} is not supported by ${hook.harness}`,
      );
    this.hookContributions.register(this.ctx, hook);
  }
  dispatchHook(
    harness: string,
    event: string,
    input: unknown,
    context: AgentHookContext,
    options: AgentHookDispatchOptions,
  ) {
    const owner = this.ctx.pluginOwner;
    if (!owner || !harness.startsWith(`${owner.id}/`))
      throw new Error(
        "Plugins can dispatch hooks only for their own agent types",
      );
    return dispatchAgentHooks(
      this.hookContributions.handlers(harness, event),
      input,
      context,
      options.accepts,
      options.milliseconds,
      options.compose,
    );
  }
  private readonly contributions;
  private readonly tabContributions;
  private readonly modelRouters;
  /** Each registered type's own `models`, before routes are added, by key. */
  private readonly ownModels = new Map<
    string,
    (agent: Agent) => Promise<Models>
  >();
  private readonly avatarSourceContributions;
  private sortedAvatarSources: readonly RegisteredAgentAvatarSource[] = [];
  private readonly attentionControls;
  private readonly addedTools;
  private readonly operationNames = new Set<string>();
  private readonly addedInstructions;
  /** Every added tool's name, its plugin active or still starting. */
  private readonly toolNames = new Set<string>();
  private readonly attentionSources;
  private readonly sourceTails = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();
  private requests: readonly AgentCreationRequest[] = [];
  private updates: readonly AgentUpdateRequest[] = [];
  private teamUpdates: readonly TeamUpdateRequest[] = [];
  private readonly approving = new Set<string>();
  private readonly updateProgress = new Map<
    string,
    {
      base: ConfigBase;
      localConfig: unknown;
      type: string;
      name: string;
      picture: Agent["picture"];
      saved: Set<string>;
    }
  >();
  /** Every saved membership, deleted ones included: native's list is the
   * agent list, and `records` only adds settings to it. */
  private identities: readonly Member[] = [];
  /** Each membership's settings as saved, by key, and as the owner and the
   * agent see them. Its home record also keeps the agent's config. */
  private records: Record<AgentKey, AgentRecord>;
  /** Each membership's last change in its queue, until it settles. */
  private readonly changes = new Map<AgentKey, Promise<void>>();
  /** How many changes other than timer progress each membership has queued. */
  private readonly changing = new Map<AgentKey, number>();
  /** Each membership's timer progress that is not saved yet. */
  private readonly progressing = new Map<AgentKey, readonly TimerProgress[]>();
  private teamList: readonly Team[];
  /** Synced teams as discovery last found them, by home community. */
  private readonly syncedTeams: SyncedTeams;
  private readonly teamMoves: TeamMoves;
  /** Local teams with a move running. */
  private readonly moving = new Set<string>();
  /** Local teams kept from moving, as while their editor has a draft: how
   * many holds each has. */
  private readonly held = new Map<string, number>();
  /** Teams whose last hold went, or whose community reconnected, while a
   * move of them ran: tried again once it ends. */
  private readonly unheld = new Set<string>();
  /** Local teams whose community already has a different copy, by id: the
   * community. */
  private readonly conflicts = new Map<string, string>();
  /** The account whose synced teams `state.teams` shows. */
  private teamsFor: string | undefined;
  /** Each new synced team's home, fixed at its first Save, by draft id. */
  private readonly teamDrafts = new Map<string, string>();
  private state: AgentsSnapshot;
  /** By origin, so each agent listens in its own community, selected or not. */
  private bound = new Map<string, Bound>();
  /** True on the first call after the machine slept. */
  private woke = wakeGap();
  /** Agents whose community a reload made ready, with that session, until
   * their first wait sees its gateway access check answer or time out. */
  private reloaded = new Map<AgentKey, RelaySession>();
  /** Agents held with stopped turns on this page. Each is considered once,
   * when this copy first holds it; what still waits is the notice's to ask. */
  private readonly autoTried = new Set<AgentKey>();
  /** Those waiting for the device to check and save the try, kept out of the
   * notice. */
  private readonly autoSaving = new Set<AgentKey>();
  /** Chats of turns this page resumed without asking. An agent first held
   * later whose turn there asks pauses their follow-ups too. */
  private readonly autoChats = new Set<string>();
  /** The local memberships gateway routing was last told about. */
  private gatewayKeys = new Set<AgentKey>();
  private readonly coreMemory: CoreMemoryCache;
  /** Counts list requests, so only the latest one is applied. */
  private listed = 0;
  /** The newest list request that has landed, and who waits for one. */
  private listSettled = 0;
  private listWaiters: (() => void)[] = [];
  /** Each running cleanup of a deleted membership, by key, how to stop it,
   * and whether it finished. */
  private cleaning = new Map<
    AgentKey,
    { stop: AbortController; done: Promise<void> }
  >();
  /** Memberships a re-import or add is taking back; no cleanup starts for
   * them. */
  private reclaiming = new Set<AgentKey>();
  /** Durable reviewed settings awaiting an observed native installation. */
  private importDrafts = new Map<
    string,
    { type: string; record: AgentRecord }
  >();
  /** Memberships, imported or added, whose archive state could not be
   * checked yet, saved so Retry survives a restart until a check confirms
   * the state. */
  private unarchiving: Set<AgentKey>;
  /** Each Delete running, by pubkey, so pressing it again joins it. */
  private deleting = new Map<string, Promise<void>>();
  /** Why each hosted agent's provider couldn't remove it after its Delete
   * archived it, by session scope, then pubkey. */
  private stranded = new Map<string, Map<string, string>>();
  /** The synced settings head each agent last tried to take its type from. */
  private followedType = new Map<string, string>();
  /** Agents whose type is changing here. No community attaches them
   * meanwhile, even one whose config comes up mid-change, so none moves
   * their settings in under the old type. */
  private retyping = new Set<string>();
  /** Agents on Automatic already checked this launch for the recommended
   * harness, so each moves at most once per launch. */
  private harnessChecked = new Set<string>();
  /** The first recommended candidate ready on this computer, as a new
   * agent's pick finds it, while it is being found: agents checked meanwhile
   * share it, and one checked later, as one just created, finds it afresh. */
  private harnessPick:
    | Promise<RecommendedPick | "unsure" | undefined>
    | undefined;
  /** Whether this launch has said that a check didn't answer. */
  private harnessUnsureLogged = false;
  /** Each Remove from a community running, by key, as `deleting`. */
  private leaving = new Map<AgentKey, Promise<void>>();
  private unfinished: readonly Unfinished[];
  /** The viewer's agent records in each community, by origin, as last read
   * from its live session and written since. */
  private listings = new Map<string, readonly Listing[]>();
  /** Memberships whose record is being written, so a sync writes each once. */
  private listing = new Set<AgentKey>();
  /** By origin until its records are first read: the listings written or
   * removed meanwhile, which the read must not undo. */
  private edits = new Map<string, Map<string, Listing | null>>();
  /** By origin, the binding whose read of its records is under way. */
  private reading = new Map<string, Binding>();
  /** Hosted agents whose setup, save or delete is running, so one waits for
   * the others. */
  private busy = new Set<string>();
  /** Hosted and elsewhere agents as last shown, kept while unchanged. */
  private shown = new Map<string, Agent>();
  /** By origin: the agents last said to be online there, and when. */
  private presence = new Map<
    string,
    {
      session: RelaySession;
      online: ReadonlySet<string>;
      at: number;
      /** The session cannot send presence, so it is not tried again. */
      unable?: boolean;
    }
  >();
  /** Confirmed synced config copies, the only synced launch source. */
  private readonly configStore: AgentConfigStore;
  /** Each bound community's config channels, while config sync is on. */
  private readonly communityConfigs = new Map<string, CommunityConfig>();
  /** The relay attention of each agent whose attention is stored there, for
   * the binding it reads through. */
  private readonly relayAttention = new Map<
    AgentKey,
    { relay: RelayAttention; binding: Binding | OwnConnection }
  >();
  /** Agents whose relay attention has shown a complete set in this session. */
  private readonly attentionLive = new Set<AgentKey>();
  /** What this device's relay writes of each agent's attention replaced,
   * by slug, until a set shows each or a minute after it was written: a
   * removed record's removal looks the same in a set as a set made before it
   * was created. */
  private readonly attentionWritten = new Map<AgentKey, Written>();
  /** Origins whose presence is being sent. */
  private announcing = new Set<string>();

  private readonly protection: AgentProtectionService;
  private readonly mentionListeners: MentionListeners;
  constructor(
    ctx: Context,
    private readonly communities: AgentCommunities,
    private readonly native: AgentsNative | undefined = nativeAgents(),
    readonly storage: AgentStore = agentStorage(),
    private readonly authorize: (
      pubkey: string,
      signal: AbortSignal,
    ) => Promise<NipOaAuthorization> = prepareRemoteAgentAuthorization,
    private readonly localActivity = createLocalAgentActivity(),
    /** Runs watch classifiers on this device's decision backend. */
    private readonly decisions: Decisions | undefined = undefined,
    /** Which artifact types an agent has synced, from its config channel
     * binding. Unset, every agent starts `local`. */
    private readonly bindingFor?: (agent: Agent) => ConfigBinding,
    /** The Buzz settings on this device that agents' runs can change. Only
     * the run handle below reaches it: cordis hands plugins a proxy that
     * reads any property, so it is no field. */
    deviceSettings?: DeviceSettings,
  ) {
    super(ctx, "agents");
    const recovered = agentPageRecovered();
    this.mentionListeners = new MentionListeners(storage, recovered);
    this.sessionAdmissions = createSessionAdmissions(
      ctx,
      executionStorage(storage),
      async (key, id, signal) => {
        const agent = this.agent(key);
        if (!agent) return;
        const event = await this.readParent(agent, id, signal);
        return event && (hasEventProof(event) ? event : eventDto(event));
      },
    );
    this.executions = createAgentExecutions(ctx, executionStorage(storage));
    this.mentionPlacements = createMentionPlacements(ctx);
    this.mentionContexts = createContributions<MentionContextSource>(ctx);
    this.contributions = createContributions<HostedAgentType>(ctx);
    this.hookContributions = createAgentHooks(ctx);
    this.tabContributions = createContributions<AgentAddedTab>(ctx);
    this.avatarSourceContributions =
      createContributions<AgentAvatarSource>(ctx);
    this.attentionControls = createContributions<{ id: string }>(ctx);
    this.addedTools = createContributions<AddedTool & { id: string }>(ctx);
    this.addedInstructions = createContributions<AgentInstructions>(ctx);
    this.attentionSources = createContributions<AttentionProducer>(ctx);
    this.modelRouters = createContributions<ModelRouter>(ctx);
    ctx.effect(() => {
      const publish = () => setModelRouters(this.modelRouters.snapshot());
      const stop = this.modelRouters.subscribe(publish);
      publish();
      return () => {
        stop();
        setModelRouters([]);
      };
    });
    // Agents on Automatic follow this launch's setup once it is final.
    void awaitRecommendation((signal) => this.recommendedAnswer(signal)).then(
      () => {
        for (const identity of this.identities)
          if (!identity.deleted) this.followRecommendedHarness(identity);
      },
    );
    // Routes wait for a plugin's harness list, or for start-up to end
    // without one.
    gatewayRoutes.selectHarnesses(this.selectedHarnesses());
    // So `ready` readers hear when start-up ends and the setup is final.
    const status = ctx.pluginStatus as Context["pluginStatus"] | undefined;
    if (status) {
      let started = this.pluginsStarted();
      ctx.effect(() =>
        status.subscribe(() => {
          if (this.pluginsStarted() === started) return;
          started = !started;
          this.notify();
        }),
      );
    }
    void recommendationReady().then(() => this.notify());
    // Each changes the copy at once and logs a failed save itself.
    void migrateAgentStorage(storage);
    void migrateWatchFilters(storage);
    void migrateWatchKeywords(storage);
    this.records = readRecords(storage);
    void splitLegacyRecords(storage, this.records);
    void splitLegacyCheckpoints(storage);
    this.unfinished = freezeArray(readUnfinished(storage));
    this.unarchiving = readArchiveUnchecked(storage);
    this.teamList = freezeArray(readTeams(storage));
    this.syncedTeams = new SyncedTeams(storage);
    this.teamMoves = new TeamMoves(storage);
    this.state = Object.freeze({
      status: native ? "loading" : "unavailable",
      agents: [],
      running: [],
      interrupted: [],
      watchReadFailures: freezeArray([]),
      teams: this.teamList,
    });
    this.protection = new AgentProtectionService(
      ctx,
      () => ({
        owner: this.communities.snapshot().viewer,
        agents: this.state.running,
        types: this.types(),
      }),
      {
        read: async (owner) => {
          if (!this.native?.protectionDefaults)
            throw new Error("Native agent protection is unavailable");
          return this.native.protectionDefaults(owner);
        },
        save: async (owner, revision, provider, policy) => {
          if (!this.native?.setProtectionDefaults)
            throw new Error("Native agent protection is unavailable");
          await this.native.setProtectionDefaults(
            owner,
            revision,
            provider,
            policy,
          );
        },
        update: async (pubkey, revision, provider, policy) => {
          const setProtection = this.native?.setProtection?.bind(this.native);
          if (!setProtection)
            throw new Error("Native agent protection is unavailable");
          await this.changeProtection(pubkey, policy !== null, () =>
            setProtection(pubkey, revision, provider, policy),
          );
        },
      },
    );
    this.configStore = new AgentConfigStore(storage);
    this.teamsChanged();
    // A synced copy that changes reaches running agents as a local save does.
    this.configStore.subscribe(() => {
      this.teamsChanged();
      this.update();
    });
    this.coreMemory = new CoreMemoryCache((key) => this.readsOf(key));
    /** The catch-up progress this program last read or saved. */
    let savedProgress: Checkpoints = {};
    const runners = new AgentRunners({
      startupRecovery: this.mentionListeners.restarting
        ? "restart"
        : recovered
          ? "page"
          : undefined,
      placeMention: (agent, channel, event, signal) =>
        this.mentionPlacements.place(agent.key, channel, event, signal),
      mentionContext: (agent, channel, event) =>
        this.contextForMention(agent, channel, event),
      routeConversation: (
        agent,
        type,
        trigger,
        placement,
        signal,
        nativePlacement,
        pinNativePlacement,
      ) =>
        this.sessionAdmissions.route(
          {
            agent: agent.key,
            owner: agent.owner,
            harness: type.key,
            communityOrigin: communityDestination(agent.relay).url,
            ...placement,
            invocationId:
              trigger.type === "mention" ? trigger.event.id : trigger.id,
            ...(trigger.type === "mention" ? { event: trigger.event } : {}),
            resumed: trigger.type === "mention" && !!trigger.resumed,
            signal,
          },
          nativePlacement,
          pinNativePlacement,
        ),
      route: (agent, type, trigger, place, pick, signal) =>
        this.modelRoute(agent, type, trigger, place, pick, signal),
      prepareSession: async (agent, type, trigger, placement, signal) => {
        if (
          !type.sessionAdmission ||
          (trigger.type !== "mention" &&
            trigger.type !== "plugin" &&
            trigger.type !== "attention")
        )
          return;
        return this.sessionAdmissions.prepare({
          agent: agent.key,
          owner: agent.owner,
          harness: agent.type,
          communityOrigin: communityDestination(agent.relay).url,
          ...placement,
          invocationId:
            trigger.type === "mention" ? trigger.event.id : trigger.id,
          ...(trigger.type === "mention" ? { event: trigger.event } : {}),
          resumed: trigger.type === "mention" && !!trigger.resumed,
          signal,
        });
      },
      // Only the copy that runs an agent keeps its watched channels live.
      ownershipChanged: () => {
        this.attend(this.state.running);
        this.control(this.state.running);
        this.notify();
        // An agent this copy has just claimed may follow its recommendation.
        for (const identity of this.identities)
          if (!identity.deleted) this.followRecommendedHarness(identity);
      },
      watchReadFailuresChanged: () => queueMicrotask(() => this.notify()),
      transitionChanged: (pubkey) => {
        const identity = this.liveMember(pubkey);
        if (identity) this.followType(identity);
        this.notify();
      },
      ready: (key) => this.ready(key),
      reloading: (key) => this.reloading(key),
      // Without a binding there is no discovery left to decide it.
      known: (agent, channel) =>
        !this.connectionOf(agent) || this.known(agent, channel),
      online: (agent) => {
        // A save or a turn ending can drain before the tick sees the sleep.
        this.probeAfterSleep();
        const live = this.connectionOf(agent)?.session.live.snapshot();
        // Held only while the socket comes up or is checked: a final error
        // runs the turn, which reports it.
        return !(
          live?.checking ||
          live?.status === "connecting" ||
          live?.status === "retrying"
        );
      },
      recheck: (agent, channel, signal) => this.recheck(agent, channel, signal),
      settle: async (agent, signal, gateway) => {
        const reloading = this.reloading(agent.key);
        if (reloading)
          await readyAgentReads(
            this.relay(agent.key),
            agent,
            AbortSignal.any([signal, AbortSignal.timeout(RELOAD_WAIT_MS)]),
          ).catch(() => {});
        signal.throwIfAborted();
        // Then the gateway access check the reloaded session started.
        const session = gateway && this.reloaded.get(agent.key);
        if (!session || this.connectionOf(agent)?.session !== session)
          return reloading;
        await gatewayRoutes.routeForTurn(
          agent.key,
          AbortSignal.any([
            signal,
            AbortSignal.timeout(TURN_READINESS_WAIT_MS),
          ]),
        );
        signal.throwIfAborted();
        if (this.reloaded.get(agent.key) === session)
          this.reloaded.delete(agent.key);
        return true;
      },
      agent: (key) => this.agent(key),
      spend: (key, signal) => {
        const agent = this.agent(key);
        return attentionSpend(
          this.storage,
          key,
          agent,
          agent && this.types().find((type) => type.key === agent.type),
          signal,
        );
      },
      savedAttention: (key) => this.records[key]?.attention ?? EMPTY,
      member: (agent, event) => this.member(agent, event),
      reads: (agent, event) => this.reads(agent, event),
      // The inbox reads only while this copy runs the agent; a copy that
      // does not would retry a read that always throws. It still keeps the
      // stream's checkpoint, so a takeover catches up from it.
      privateMentionsDue: (agent) => {
        const due = this.inbox(agent.key)?.due();
        return due === undefined
          ? undefined
          : due &&
              runnersOf(this).runs(agent.key) &&
              !!this.liveMember(agent.key);
      },
      readPrivateMentions: (agent, filter, signal) => {
        const inbox = this.inbox(agent.key);
        if (!inbox) throw new Error("The agent has no reads of its own here");
        return inbox.mentions(filter, signal);
      },
      profile: (agent, pubkey) => this.readsOf(agent.key)?.profile(pubkey),
      ownerHidden: (agent, event) => {
        const channel = event.tags.find((tag) => tag[0] === "h")?.[1];
        const channels = this.connectionOf(agent)?.session.channels;
        // On its own session the agent reads its DMs itself, and its list
        // has them, so only the confirmed roster shows the owner's absence.
        if (this.own?.has(agent.key)) {
          const summary = this.channelOf(agent, event);
          return (
            summary?.channelType === "dm" &&
            !summary.cached &&
            hasMember(summary.members, agent.pubkey) &&
            !hasMember(summary.members, agent.owner)
          );
        }
        return (
          !!channel &&
          !!this.inbox(agent.key)?.channel(channel) &&
          !(
            channels?.list().channels.some((item) => item.id === channel) ||
            channels?.get?.(channel)
          )
        );
      },
      readAsAgent: (agent, filter, signal) =>
        this.inbox(agent.key)?.readAsAgent(filter, signal),
      resolveChannels: async (agent, ids, signal) => {
        const channels = this.connectionOf(agent)?.session.channels;
        const unknown = ids.filter(
          (id) => !this.channelOf(agent, { tags: [["h", id]] }),
        );
        if (unknown.length)
          await channels?.resolve?.(unknown, { signal, viewerLookup: false });
      },
      dm: (agent, event) => this.dm(agent, event),
      unattended: (agent, event, live) => {
        const channel = event.tags.find((tag) => tag[0] === "h")?.[1];
        const session = this.connectionOf(agent)?.session;
        const inbox = this.inbox(agent.key);
        if (!live && inbox && channel && !this.channelOf(agent, event))
          return false;
        return (
          !channel ||
          !session ||
          !!inbox?.channel(channel) ||
          session.unattended(channel, live)
        );
      },
      flat: (agent, channelId) => {
        const { channelType } =
          this.channelOf(agent, { tags: [["h", channelId]] }) ?? {};
        return channelType === "dm" || channelType === "solo";
      },
      starting: (agent, channelId) =>
        this.connectionOf(agent)?.session.channelWrites.starting(channelId),
      community: (agent) => this.connectionOf(agent)?.community,
      resumeFollowUps: (agent, turns) => {
        const session = this.connectionOf(agent)?.session;
        if (session)
          followUpQueue(session).resumeAfter(agent.pubkey, turns, (entry) => {
            if (
              this.state.running.some(
                (recipient) =>
                  entry.recipients.includes(recipient.pubkey) &&
                  this.connectionOf(recipient)?.session === session &&
                  this.sessionState(recipient.key, {
                    channelId: entry.channelId,
                  }) === "compacting",
              )
            )
              throw new Error(
                "Wait for compaction to finish, or interrupt it.",
              );
          });
      },
      abandonFollowUps: (agent, turns) => {
        const session = this.connectionOf(agent)?.session;
        if (session) followUpQueue(session).pauseAfter(agent.pubkey, turns);
        return !!session;
      },
      autoResumes: () =>
        readAutoResumes(this.storage).catch((error) => {
          console.warn(
            "The choice to resume without asking was not read",
            error,
          );
          return false;
        }),
      // As `readInterrupted` does: the session drops events of a channel
      // known only from the saved roster, as at startup.
      confirmChannels: async (agent, channels, signal) => {
        const session = this.connectionOf(agent)?.session;
        if (!session) return false;
        try {
          await listed(session.channels, signal);
          if (channels.length)
            await session.channels.resolve?.(channels, {
              signal,
              viewerLookup: false,
            });
          return true;
        } catch (error) {
          if (signal.aborted) throw error;
          return false;
        }
      },
      records: () => Object.values(this.records),
      checkpoints: {
        read: () => (savedProgress = readCheckpoints(this.storage)),
        write: (checkpoints) => {
          const saving = writeCheckpoints(
            this.storage,
            checkpoints,
            savedProgress,
          );
          savedProgress = checkpoints;
          return saving.catch((error) => {
            // Compare the next write with what survived in storage.
            savedProgress = readCheckpoints(this.storage);
            throw error;
          });
        },
      },
      interrupted: {
        read: () => readInterrupted(this.storage),
        write: (key, turns) => writeInterrupted(this.storage, key, turns),
        changed: () => this.update(true),
        // A harness signed in again: its agents' turns that failed signed
        // out are considered for resuming without asking, as at start.
        renewed: (keys) => {
          for (const key of keys) this.autoTried.delete(key);
        },
        resumed: (key) => {
          const agent = this.state.running.find((item) => item.key === key);
          const shown = this.state.resumedAutomatically ?? [];
          if (!agent || shown.some((prior) => prior.key === key)) return;
          this.state = Object.freeze({
            ...this.state,
            resumedAutomatically: freezeArray([...shown, agent]),
          });
          this.notify();
        },
      },
      scope: (agent) => this.connectionOf(agent)?.scope,
      attentionShown: () => this.attentionShown(),
      pluginsSettled: () => this.ctx.pluginStatus.settled?.() ?? true,
      record: (key) => {
        const member = this.liveMember(key);
        if (!member) throw new Error("No such agent on this device");
        return this.recordOf(member);
      },
      change: async (key, apply, checked, revision) => {
        const record = await this.change(
          key,
          () => {
            const member = this.liveMember(key);
            if (!member) throw new Error("No such agent on this device");
            // In turn, so this is the newest saved record.
            return apply(this.recordOf(member));
          },
          undefined,
          "agent",
          checked,
          revision,
        );
        if (!record) throw new Error("No such agent on this device");
        return record;
      },
      changing: (key) => this.changing.has(key),
      revision: (key, slug) => this.attentionRevision(key, slug),
      timers: (key) => this.timersOf(key),
      progress: (key, ran) => this.progress(key, ran),
      start: async (agent) => {
        await this.checkExecution(agent.key, agent.type);
        return this.resolve(
          agent,
          (this.records[agent.pubkey] ?? agent).config,
        );
      },
      team: (key) => this.teamSections(key),
      protection: (agent) => this.protection.bind(agent),
      agentTypes: () =>
        this.types()
          .filter((type) => !type.remote)
          .map(({ key, title }) => ({ key, title })),
      createAgent: async (agent, { picture: upload, ...input }) => {
        const request = (picture?: string): AgentCreationRequest => {
          const binding = this.bindingOf(agent);
          if (!binding || !this.liveMember(agent.key))
            throw new Error("The requesting agent is no longer available");
          if (!input.name.trim()) throw new Error("Name the agent");
          const kind = this.types().find((entry) => entry.key === input.type);
          if (!kind) throw new Error("That agent type is not available");
          if (kind.remote)
            throw new Error("A hosted agent's key stays with its provider");
          if (input.instructions && !kind.adopt)
            throw new Error(`${kind.title} agents have no instructions to set`);
          if (this.pendingRequests() >= 16)
            throw new Error("Review the pending agent requests first");
          return {
            id: crypto.randomUUID(),
            requester: agent.pubkey,
            requesterName: agent.name,
            owner: agent.owner,
            community: binding.origin,
            type: input.type,
            name: input.name.trim(),
            ...(input.instructions && { instructions: input.instructions }),
            ...(picture && { picture }),
          };
        };
        // Its picture uploads only for a valid request, which is then
        // checked again.
        request();
        const next = request(proposedPicture(await upload?.()));
        this.requests = [...this.requests, next];
        this.notify();
        return { requestId: next.id, saved: false };
      },
      updateAgent: async (
        agent,
        { agent: target, picture: upload, ...proposed },
      ) => {
        /** `wanted`: the target; `pending`: a picture still to upload, a
         * change until its URL is known. */
        const request = (
          wanted: (identity: AgentIdentity) => boolean,
          picture?: string,
          pending = false,
        ): AgentUpdateRequest => {
          const binding = this.bindingOf(agent);
          if (!binding || !this.liveMember(agent.key))
            throw new Error("The requesting agent is no longer available");
          const matches = this.identities.filter(
            (identity) =>
              !identity.deleted &&
              !identity.deleting &&
              identity.owner === agent.owner &&
              originOf(identity.relay) === binding.origin &&
              wanted(identity),
          );
          const [identity] = matches;
          if (!identity)
            throw new Error("Your owner has no agent here by that name or key");
          if (matches.length > 1)
            throw new Error("Several agents have that name; use its pubkey");
          const name = proposed.name?.trim();
          const change: AgentUpdate = {
            ...(name !== undefined && name !== identity.name && { name }),
            ...(proposed.type !== undefined &&
              proposed.type !== identity.type && { type: proposed.type }),
            ...(proposed.instructions !== undefined && {
              instructions: proposed.instructions,
            }),
            ...(picture !== undefined &&
              picture !== identity.picture && { picture }),
            ...(proposed.settings && { settings: proposed.settings }),
          };
          if (Object.keys(change).length === 0 && !pending)
            throw new Error("Propose at least one change");
          this.updateKind(identity, change);
          let draft = change;
          if (change.settings && !change.type) {
            const current = this.view(identity, this.recordOf(identity));
            if (
              !current.configProblem &&
              settingsProposalMatches(current.config, change.settings)
            ) {
              const { settings: _, ...otherChanges } = change;
              if (!pending && Object.keys(otherChanges).length === 0)
                throw new Error(
                  "The proposed settings match the saved settings.",
                );
              draft = otherChanges;
            }
          }
          if (this.pendingRequests() >= 16)
            throw new Error("Review the pending agent requests first");
          return {
            id: crypto.randomUUID(),
            requester: agent.pubkey,
            requesterName: agent.name,
            owner: agent.owner,
            community: binding.origin,
            agent: identity.pubkey,
            agentName: identity.name,
            agentType: identity.type,
            ...draft,
          };
        };
        // Its picture uploads only for a valid request, which is then
        // checked again for the same agent, even if renamed meanwhile.
        const { agent: key } = request(
          (identity) => identity.pubkey === target || identity.name === target,
          undefined,
          upload !== undefined,
        );
        const next = request(
          (identity) => identity.pubkey === key,
          proposedPicture(await upload?.()),
        );
        this.updates = [...this.updates, next];
        this.notify();
        return { requestId: next.id, saved: false };
      },
      readAgents: async (agent, target) => {
        const origin = this.callerOrigin(agent);
        const held = this.identities.filter(
          (identity) =>
            !identity.deleted &&
            !identity.deleting &&
            identity.owner === agent.owner &&
            originOf(identity.relay) === origin,
        );
        // Hosted ones and ones on the owner's other devices, as listed here,
        // with their synced instructions where the owner can read them.
        // Still here, but a Delete or Remove left it half done.
        const stuck = this.identities.flatMap((entry) => {
          const unfinished =
            !entry.deleted &&
            entry.owner === agent.owner &&
            originOf(entry.relay) === origin &&
            this.unfinishedRemoval(entry);
          if (!unfinished) return [];
          const readout = {
            pubkey: entry.pubkey,
            name: entry.name,
            type: entry.type,
            unavailable: unfinished,
            modelSettings: { unavailable: unfinished },
          };
          return [{ entry, read: async () => readout }];
        });
        const config = origin ? this.communityConfigs.get(origin) : undefined;
        const listed = this.listedAgents(
          origin,
          new Set(
            [...held, ...stuck.map(({ entry }) => entry)].map(
              (identity) => identity.pubkey,
            ),
          ),
        ).filter((item) => item.owner === agent.owner && !item.unfinished);
        const remote = async (item: (typeof listed)[number]) => {
          const read = await config
            ?.readInstructions(item.pubkey)
            .catch(() => undefined);
          const base = {
            pubkey: item.pubkey,
            name: item.name,
            type: item.type,
            modelSettings: {
              unavailable:
                item.place === "hosted"
                  ? "Its provider keeps its model settings"
                  : "Its model settings are on another device",
            },
          };
          return read
            ? { ...base, ...read, synced: true }
            : {
                ...base,
                unavailable:
                  item.place === "hosted"
                    ? "Its provider keeps its config"
                    : "Its config is on another device",
              };
        };
        if (target === undefined)
          return [
            ...(await Promise.all(
              held.map((identity) => this.agentReadout(identity)),
            )),
            ...(await Promise.all(stuck.map(({ read }) => read()))),
            ...(await Promise.all(listed.map(remote))),
          ];
        // Only the one asked for is read from the relay.
        const readers = [
          ...held.map((entry) => ({
            entry,
            read: () => this.agentReadout(entry),
          })),
          ...stuck,
          ...listed.map((entry) => ({ entry, read: () => remote(entry) })),
        ];
        return pick(
          readers,
          target,
          ({ entry }) => [entry.pubkey, entry.name],
          "agent",
        ).read();
      },
      readTeams: async (agent, target) => {
        const found = this.callerTeams(agent).map((team) =>
          this.teamReadout(team),
        );
        return target === undefined
          ? found
          : pick(found, target, (item) => [item.id, item.name], "team");
      },
      updateTeam: async (agent, { team: target, ...proposed }) => {
        const team = pick(
          this.callerTeams(agent),
          target,
          (item) => [item.id, item.name],
          "team",
        );
        const name = proposed.name?.trim();
        if (name === "") throw new Error("Name the team");
        const change = {
          ...(name !== undefined && name !== team.name && { name }),
          ...(proposed.instructions !== undefined &&
            proposed.instructions !== team.instructions && {
              instructions: proposed.instructions,
            }),
        };
        if (Object.keys(change).length === 0)
          throw new Error("Propose at least one change");
        if (this.pendingRequests() >= 16)
          throw new Error("Review the pending agent requests first");
        const next: TeamUpdateRequest = {
          id: crypto.randomUUID(),
          requester: agent.pubkey,
          requesterName: agent.name,
          owner: agent.owner,
          community: this.callerOrigin(agent),
          team: team.id,
          base: {
            name: team.name,
            instructions: team.instructions,
            ...(team.revision && { revision: team.revision }),
          },
          ...change,
        };
        this.teamUpdates = [...this.teamUpdates, next];
        this.notify();
        return { requestId: next.id, saved: false };
      },
      plugins: (agent) =>
        this.ctx.pluginRequests?.forAgent({
          pubkey: agent.pubkey,
          name: agent.name,
          live: () => !!this.liveMember(agent.key),
        }),
      handoff: (agent, { from, ...wake }) =>
        this.wakeIn(agent.key, wake, { from }),
      threadsApart: (agent, channelId) => this.threadsApart(agent, channelId),
      verifiedProfileAuthority: (agent) => {
        const snapshot = this.relay(agent.key)?.snapshot();
        // Not knowing the authority is not having none: a session still
        // connecting must not let a send skip the verified-name check.
        if (snapshot?.status !== "ready")
          throw new Error("The community session is not ready");
        return snapshot.session.profiles.verifiedAuthority?.();
      },
      isRoutedSubthread: (agent, channelId, root) =>
        this.sessionAdmissions.routed(agent.key, agent.type, {
          channelId,
          root,
        }),
      quietOwnerMentions: (agent, channelId, root) =>
        this.quietOwnerMentions(agent, channelId, root),
      instructions: (agent) => this.turnInstructions(agent),
      conversationInstructions: (agent, channelId, root) =>
        this.turnConversationInstructions(agent, channelId, root),
      promptSections: (agent, channelId, root) =>
        this.turnSections(agent, channelId, root),
      templates: (agent) => {
        // The agents Agents shows for this community, as the create dialog
        // offers a template's.
        const origin = originOf(agent.relay);
        const here = new Set(
          [
            ...this.state.running.filter(
              (a) => originOf(a.relay) === origin && this.bindingOf(a),
            ),
            ...this.listedAgents(origin),
          ].map((a) => a.pubkey),
        );
        return channelTemplates.snapshot().map((template) => ({
          name: template.name,
          canvas: template.canvas,
          agents: templateAgents(template, this.allTeams(), here),
        }));
      },
      workspaces: (agent) =>
        createAgentWorkspaces(agent, {
          native,
          bindingOf: (target) => this.bindingOf(target),
          liveMember: (key) => this.liveMember(key),
        }),
      tabs: (agent) => {
        const session = this.bindingOf(agent)?.session;
        return session && channelTabs(session, ctx.navigation);
      },
      settings: () => deviceSettings,
      bestie: (agent) => {
        const binding = this.bindingOf(agent);
        return binding && defaultAgentControl(binding.session, binding.scope);
      },
      classifier: (community) => this.classifier(community),
      decisions: () => this.decisions,
      context: (agent, event) => this.context(agent, event),
      displayName: (agent, pubkey) => this.displayName(agent, pubkey),
      custody: native && {
        ...native,
        claim: async (pubkey) => {
          try {
            return await native.claim(
              pubkey,
              this.identities.find(
                (agent) => agent.pubkey === pubkey && !agent.deleted,
              )?.protectionRevision ?? 0,
            );
          } catch (error) {
            void this.refresh().catch(() => undefined);
            throw error;
          }
        },
      },
      activity: this.localActivity,
      channel: (agent, event) => this.channelOf(agent, event),
      soloChat: (agent, channel, signal) =>
        soloChat(
          () => this.relay(agent.key),
          agent.owner,
          channel,
          signal,
          agent.pubkey,
        ),
      flatChannel: (agent, channel) =>
        flatChannel(this.relay(agent.key), agent, channel),
      remembered: (key, slug, body) => this.coreMemory.wrote(key, slug, body),
      woke: (key, object, events) => {
        const at = Math.floor(Date.now() / 1000);
        void attentionWakes(this.storage, key).add(object.slug);
        this.history(
          key,
          object,
          // A timer has no event, so its wake is what it was asked to do.
          events?.map((event) => ({
            id: event.id,
            at: event.created_at,
            author: event.pubkey,
            channel: event.tags.find(([name]) => name === "h")?.[1],
            text: event.content,
            mentions: event.tags.flatMap(([name, value]) =>
              name === "p" && value ? [value] : [],
            ),
            mentionReferences: event.tags.flatMap((tag) =>
              tag.length === 2 && tag[0] === "mention" && tag[1]
                ? [tag[1]]
                : [],
            ),
          })) ??
            (object.value.type === "timer"
              ? [{ at, text: object.value.prompt }]
              : undefined),
          at,
        );
      },
      finished: (key) => {
        void this.coreMemory.refresh(key);
        this.retakeType(key);
      },
      named: (agent, event, title) =>
        void nameSoloChat(
          this.relay(agent.key),
          agent.owner,
          agent.pubkey,
          event,
          title,
        ).catch((error) => console.warn("Couldn't name the Solo chat", error)),
    });
    agentRunners.set(this, runners);
    if (native)
      ctx.effect(() =>
        bindKeepAwake(runnersOf(this), (hold) => native.keepAwake(hold)),
      );
    ctx.effect(() => {
      const running = new Map<Contribution<AttentionProducer>, () => void>();
      const reconcile = () => {
        const active = this.attentionSources.snapshot();
        for (const [source, stop] of running) {
          if (active.includes(source)) continue;
          stop();
          running.delete(source);
        }
        for (const source of active) {
          if (!running.has(source))
            running.set(source, this.startAttentionSource(source));
        }
      };
      const unsubscribe = this.attentionSources.subscribe(reconcile);
      reconcile();
      return () => {
        unsubscribe();
        for (const stop of running.values()) stop();
      };
    });
    ctx.effect(() => {
      const stops = [
        this.contributions.subscribe(() => {
          this.hookContributions.validate(this.contributions.snapshot());
          this.update();
          this.notify();
        }),
        // Every agent's Attention turns on or off with its controls.
        this.attentionControls.subscribe(() => {
          this.update();
          this.notify();
        }),
        // Startup's end lets agents on Automatic follow their harness.
        this.ctx.pluginStatus.subscribe(() => {
          for (const identity of this.identities)
            if (!identity.deleted) this.followRecommendedHarness(identity);
        }),
        // A new state object, so views reading `attentionProviders()` or
        // `presentWatch()` render again as sources come and go.
        this.attentionSources.subscribe(() => {
          this.state = Object.freeze({ ...this.state });
          this.notify();
        }),
        // A new state object, so views reading `addedTabs()` render again.
        this.tabContributions.subscribe(() => {
          this.state = Object.freeze({ ...this.state });
          this.notify();
        }),
        // Key order, so activation or re-enable order never moves a tab.
        this.avatarSourceContributions.subscribe(() => {
          this.sortedAvatarSources = freezeArray(
            [...this.avatarSourceContributions.snapshot()].sort((a, b) =>
              a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
            ),
          );
          this.notify();
        }),
        communities.subscribe(() => {
          const { viewer } = communities.snapshot();
          const kept = this.requests.filter(
            (request) => request.owner === viewer,
          );
          const updates = this.updates.filter(
            (request) => request.owner === viewer,
          );
          const teamUpdates = this.teamUpdates.filter(
            (request) => request.owner === viewer,
          );
          if (
            kept.length !== this.requests.length ||
            updates.length !== this.updates.length ||
            teamUpdates.length !== this.teamUpdates.length
          ) {
            this.requests = kept;
            this.updates = updates;
            this.teamUpdates = teamUpdates;
            this.notify();
          }
          this.watch();
          // Synced teams are the signed-in account's.
          if (viewer !== this.teamsFor) this.teamsChanged();
          this.update();
        }),
        // Another provider, or its setup, can make classifiers available.
        this.decisions?.subscribe(() => this.updateClassifier()) ?? (() => {}),
      ];
      this.watch();
      void this.refresh();
      this.updateClassifier();
      // Wakes each runner, which starts any timer that is due. After a sleep,
      // each live socket must answer a probe first (`online`), whichever of
      // this tick and the relay's own wake tick runs first.
      this.woke = wakeGap();
      const tick = setInterval(() => {
        this.probeAfterSleep();
        runnersOf(this).tick();
        this.reconnect();
        this.announce();
        runnersOf(this).catchUp(true);
        this.drainMessages();
      }, TIMER_TICK_MS);
      return () => {
        clearInterval(tick);
        // A list still being read is stale: it must not reopen communities.
        this.settleList(++this.listed);
        for (const stop of stops) stop();
        for (const origin of [...this.bound.keys()]) this.unbind(origin);
        runnersOf(this).clear();
        this.presence.clear();
        // Clear what is shown without reconciling, which would make new runners.
        this.state = Object.freeze({
          ...this.state,
          agents: freezeArray([]),
          running: freezeArray([]),
          interrupted: freezeArray([]),
          resumedAutomatically: freezeArray([]),
          syncsTeams: false,
        });
        this.notify();
      };
    });
  }

  register<Config>(type: AgentType<Config>) {
    if (
      !/^[a-z0-9][a-z0-9._-]*$/.test(type.id ?? "") ||
      !type.title ||
      typeof type.defaults !== "function"
    )
      throw new Error("Agent types need an id, a title and defaults");
    if (
      type.timeoutMs !== undefined &&
      !(
        Number.isInteger(type.timeoutMs) &&
        type.timeoutMs >= 1 &&
        type.timeoutMs <= TIMEOUT_LIMIT_MS
      )
    )
      throw new Error(
        `Agent type timeoutMs must be a whole number from 1 to ${TIMEOUT_LIMIT_MS}`,
      );
    const folders = type.skillFolders;
    if (
      folders !== undefined &&
      !(
        Array.isArray(folders) &&
        folders.length <= 8 &&
        Array.from(folders).every((folder) => typeof folder === "string")
      )
    )
      throw new Error("Agent type skillFolders must be up to 8 folders");
    const skillFolders = folders
      ? freezeArray(folders.map((folder) => folder.trim()).filter(Boolean))
      : undefined;
    const { remote } = type;
    if (
      remote &&
      (type.run ||
        type.models ||
        type.timeoutMs !== undefined ||
        (["provision", "activate", "profile", "remove"] as const).some(
          (step) => typeof remote[step] !== "function",
        ))
    )
      throw new Error(
        "A hosted agent type has provision, activate, profile and remove, and no run, models or timeoutMs",
      );
    const attention = remote?.attention;
    if (
      attention !== undefined &&
      (typeof attention?.read !== "function" ||
        [attention.session, attention.subscribe].some(
          (step) => step !== undefined && typeof step !== "function",
        ))
    )
      throw new Error(
        "Hosted attention needs a read function, and session and subscribe must be functions when given",
      );
    const voice = (type as unknown as AgentType).voice;
    const models = type.models;
    const pluginId = this.ctx.pluginOwner?.id;
    const own =
      models &&
      (async (agent: Agent<Config>) => {
        await this.checkExecution(agent.key, agent.type);
        return models(agent);
      });
    if (own && pluginId) {
      const key = `${pluginId}/${type.id}`;
      this.ownModels.set(key, own as (agent: Agent) => Promise<Models>);
      this.ctx.effect(() => () => {
        if (this.ownModels.get(key) === (own as unknown))
          this.ownModels.delete(key);
      });
    }
    this.contributions.register(this.ctx, {
      ...type,
      ...(skillFolders && { skillFolders }),
      ...(own && {
        models: async (agent: Agent<Config>) => {
          const listed = await own(agent);
          // Only where a turn can run on one: see `modelRoute`.
          return routable(agent) ? withRoutes(type.id, listed) : listed;
        },
      }),
      ...(voice
        ? {
            voice: (seat: AgentVoicePipe) =>
              runnersOf(this).openVoice(seat, voice, pluginId),
          }
        : {}),
    } as unknown as HostedAgentType);
    const sessionChanged = attention?.subscribe?.bind(attention);
    if (sessionChanged)
      // A new state object, so views asking `hostedAttention` ask again.
      this.ctx.effect(() =>
        sessionChanged(() => {
          this.state = Object.freeze({ ...this.state });
          this.notify();
        }),
      );
  }
  types = () => this.contributions.snapshot();
  registerTab(tab: AgentAddedTab) {
    if (
      !/^[a-z0-9][a-z0-9._-]*$/.test(tab.id ?? "") ||
      !tab.title ||
      typeof tab.component !== "function" ||
      (tab.when !== undefined && typeof tab.when !== "function") ||
      (tab.subscribe !== undefined && typeof tab.subscribe !== "function")
    )
      throw new Error("Agent tabs need an id, a title and a component");
    this.tabContributions.register(this.ctx, tab);
    // A new state object, so views asking `when` render again.
    const { subscribe } = tab;
    if (subscribe)
      this.ctx.effect(() =>
        subscribe(() => {
          this.state = Object.freeze({ ...this.state });
          this.notify();
        }),
      );
  }
  addedTabs = () => this.tabContributions.snapshot();
  registerAvatarSource(source: AgentAvatarSource) {
    const component: unknown = source?.component;
    if (
      typeof source?.id !== "string" ||
      !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(source.id) ||
      typeof source.title !== "string" ||
      !source.title.trim() ||
      source.title.length > 64 ||
      typeof source.image !== "function" ||
      // Any ComponentType: a function, or React.memo/forwardRef/lazy.
      !(
        typeof component === "function" ||
        (typeof component === "object" &&
          component !== null &&
          "$$typeof" in component)
      )
    )
      throw new Error(
        "Avatar sources need an id, a title of up to 64 characters, an image function and a component",
      );
    this.avatarSourceContributions.register(this.ctx, source);
  }
  avatarSources = () => this.sortedAvatarSources;
  controlAttention() {
    this.attentionControls.register(this.ctx, { id: "attention" });
  }
  memoryEditable(agent: Agent) {
    return !!this.native && this.agent(agent.key)?.place === "here";
  }
  writeMemory(
    agent: Agent,
    slug: string,
    body: string,
    expected: string | undefined,
  ) {
    this.bundledCaller("writeMemory");
    if (!memorySlug(slug)) throw new Error(`Bad memory name ${slug}`);
    return writeMemory(this.memoryStore(agent), slug, body, expected);
  }
  deleteMemory(agent: Agent, slug: string, expected: string) {
    this.bundledCaller("deleteMemory");
    if (!memorySlug(slug)) throw new Error(`Bad memory name ${slug}`);
    return deleteMemory(this.memoryStore(agent), slug, expected);
  }
  /** The owner's guarded access to a local agent's memory, written with the
   * agent's key as its own tools write it. */
  private memoryStore(agent: Agent): MemoryStore {
    const { native } = this;
    // The agent as this device runs it, not the caller's copy: the key that
    // passed the check is the one that reads and signs.
    const held = this.memoryEditable(agent) ? this.agent(agent.key) : undefined;
    if (!native || !held)
      throw new Error("This agent's memory can't be edited here.");
    const { key, pubkey, relay } = held;
    return {
      memories: (slug, strong) => {
        const reads = this.readsOf(key);
        if (!reads)
          throw new Error("Memory can be edited once Buzz is connected.");
        return reads.memoryListing(
          AbortSignal.timeout(MEMORY_EDIT_TIMEOUT_MS),
          slug,
          strong,
        );
      },
      remember: async (slug, body, after) => {
        await native.remember({ pubkey, relay }, slug, body, after);
        // Runs started from now see the owner's `core`, as after the
        // agent's own write.
        this.coreMemory.wrote(key, slug, body);
      },
    };
  }
  /** The plugin `recommend` asks this launch, once it has called. */
  private recommendSource?: Readonly<{
    plugin: string;
    source: RecommendedSource;
  }>;
  /** Whether this launch's setup is final, so `recommend` is too late. */
  private recommendClosed = false;
  /** Tells the wait in `recommendedAnswer` a plugin called `recommend`. */
  private recommendCalled = () => {};
  recommend(source: RecommendedSource) {
    const owner = this.ctx.pluginOwner;
    // Only the build's own plugins: an installed one must not take it over,
    // even by claiming a "bundled" revision (provenance.ts).
    if (!owner || !isBundledOwner(owner))
      throw new Error(
        "A recommended agent setup must come from a bundled plugin",
      );
    const plugin = owner.id;
    if (typeof source !== "function")
      throw new Error("recommend needs a function");
    if (this.recommendSource || this.recommendClosed) {
      console.warn(
        `Plugin ${plugin}'s recommended agent setup is ignored: ${this.recommendSource ? "another plugin gives this launch's" : "it came after the setup was final"}`,
      );
      return;
    }
    this.recommendSource = { plugin, source };
    this.recommendCalled();
  }
  /** The plugin `gatewayHarnesses` asks this launch, once it has called. */
  private harnessSource?: Readonly<{
    plugin: string;
    source: GatewayHarnessSource;
  }>;
  /** Whether this launch's harness list is decided, so a call is too late. */
  private harnessClosed = false;
  /** Tells the wait in `selectedHarnesses` a plugin called. */
  private harnessCalled = () => {};
  gatewayHarnesses(source: GatewayHarnessSource) {
    const plugin = this.bundledCaller("gatewayHarnesses");
    if (typeof source !== "function")
      throw new Error("gatewayHarnesses needs a function");
    if (this.harnessSource || this.harnessClosed) {
      console.warn(
        `Plugin ${plugin}'s gateway harnesses are ignored: ${this.harnessSource ? "another plugin gives this launch's" : "they came after start-up"}`,
      );
      return;
    }
    this.harnessSource = { plugin, source };
    this.harnessCalled();
  }
  /** This launch's harness list from the plugin that calls
   * `gatewayHarnesses`: undefined when bundled plugins started (or
   * `SOURCE_MS` passed) with none calling, none when its answer fails or
   * comes more than `SOURCE_MS` after the call. */
  private async selectedHarnesses(): Promise<readonly string[] | undefined> {
    const status = this.ctx.pluginStatus as Context["pluginStatus"] | undefined;
    // Only a bundled plugin can call, so installed plugins still starting
    // never hold the access checks back.
    const started = () =>
      status?.bundledSettled
        ? status.bundledSettled()
        : (status?.settled?.() ?? true);
    // The wait for a call is capped from start-up; its answer gets its own
    // `SOURCE_MS` from the call, so a slow start-up never cuts it short.
    const disposed = new AbortController();
    this.ctx.effect(() => () => disposed.abort());
    const calling = new AbortController();
    const deadline = setTimeout(() => calling.abort(), SOURCE_MS);
    const call = () => calling.abort();
    disposed.signal.addEventListener("abort", call);
    const given = await new Promise<typeof this.harnessSource>((resolve) => {
      let stop = () => {};
      const check = () => {
        if (!this.harnessSource && !calling.signal.aborted && !started())
          return;
        stop();
        calling.signal.removeEventListener("abort", check);
        this.harnessCalled = () => {};
        this.harnessClosed = true;
        resolve(this.harnessSource);
      };
      this.harnessCalled = check;
      calling.signal.addEventListener("abort", check);
      stop = status?.subscribe(check) ?? stop;
      check();
    });
    clearTimeout(deadline);
    disposed.signal.removeEventListener("abort", call);
    if (!given) return undefined;
    const ended = new AbortController();
    const timer = setTimeout(() => ended.abort(), SOURCE_MS);
    const end = () => ended.abort();
    // Disposed while waiting for the call: the answer's wait is over too.
    if (disposed.signal.aborted) end();
    disposed.signal.addEventListener("abort", end);
    try {
      const answer: unknown = await Promise.race([
        (async () => given.source(ended.signal))(),
        new Promise((_, reject) => {
          const late = () => reject(new Error("it came too late"));
          if (ended.signal.aborted) late();
          ended.signal.addEventListener("abort", late);
        }),
      ]);
      const names = Array.isArray(answer) ? Array.from(answer) : undefined;
      if (
        !names ||
        names.length > 32 ||
        !names.every((name) => typeof name === "string" && HARNESS.test(name))
      )
        throw new Error("it is not a list of harness names");
      return freezeArray([...new Set<string>(names)]);
    } catch (error) {
      console.warn(
        `Plugin ${given.plugin}'s gateway harnesses were not used, so none are enabled`,
        error instanceof Error ? error.message : error,
      );
      return freezeArray([]);
    } finally {
      clearTimeout(timer);
      disposed.signal.removeEventListener("abort", end);
      ended.abort();
    }
  }
  registerModelRouter(router: ModelRouter) {
    this.bundledCaller("registerModelRouter");
    if (
      !router ||
      typeof router.id !== "string" ||
      typeof router.routes !== "function" ||
      typeof router.select !== "function" ||
      (router.subscribe !== undefined && typeof router.subscribe !== "function")
    )
      throw new Error("A model router needs an id, routes and select");
    this.modelRouters.register(this.ctx, router);
  }
  private modelRoute(
    agent: Agent,
    type: RegisteredAgentType,
    trigger: Trigger,
    place: SessionPlace | undefined,
    pick: TurnPick,
    signal: AbortSignal,
  ) {
    return resolveModelRoute(
      {
        ownModels: this.ownModels,
        relay: (key) => this.relay(key),
        channelOf: (target, event) => this.channelOf(target, event),
        sessionPlace: (target, targetType, targetPlace) =>
          this.sessionPlace(target, targetType, targetPlace),
        conversationFolder: (key, targetPlace) =>
          this.conversationFolder(key, targetPlace),
      },
      agent,
      type,
      trigger,
      place,
      pick,
      signal,
    );
  }
  /** The calling plugin's id; throws unless it is bundled. */
  private bundledCaller(what: string) {
    const owner = this.ctx.pluginOwner;
    if (!owner || !isBundledOwner(owner))
      throw new Error(`${what} is available only to bundled plugins`);
    return owner.id;
  }
  private pluginsStarted = () =>
    (
      this.ctx.pluginStatus as Context["pluginStatus"] | undefined
    )?.settled?.() ?? true;
  private readyNow = () =>
    this.pluginsStarted() &&
    this.snapshot().status === "ready" &&
    recommendationFinal();
  isReady() {
    this.bundledCaller("isReady");
    return this.readyNow();
  }
  async whenReady(signal?: AbortSignal) {
    this.bundledCaller("whenReady");
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      let off = () => {};
      const abort = () => {
        off();
        reject(signal?.reason);
      };
      const check = () => {
        if (!this.readyNow()) return;
        off();
        signal?.removeEventListener("abort", abort);
        resolve();
      };
      signal?.addEventListener("abort", abort, { once: true });
      off = this.subscribe(check);
      check();
    });
  }
  private canSwitch = (agent: Agent) => {
    // Hosted, or run on another execution target, it runs on that one's
    // own settings, not Automatic.
    if (agent.place === "hosted" || agent.executionBinding) return false;
    const type = this.types().find((item) => item.key === agent.type);
    return (
      !!type &&
      !type.remote &&
      typeof type.recommends === "function" &&
      candidatesFor(type.id).length > 0
    );
  };
  switchable(agent: Agent) {
    this.bundledCaller("switchable");
    return this.canSwitch(agent);
  }
  switchableAgents() {
    this.bundledCaller("switchableAgents");
    const mine = new Map<string, Agent>();
    const { agents, running } = this.snapshot();
    for (const agent of [...agents, ...running])
      if (!mine.has(agent.pubkey) && this.canSwitch(agent))
        mine.set(agent.pubkey, agent);
    return [...mine.values()];
  }
  /** Saves a plugin's change to the agent's config from the copy it read, so
   * a stale one is refused, with its note when it gives one. */
  private savePlugin(
    agent: Agent,
    config: object,
    plugin: string,
    { note }: NoteChange,
  ) {
    if (note !== undefined) checkNote(note);
    if (note !== undefined && !noteId(plugin))
      throw new Error(`Plugin ${plugin}'s id can't hold a note`);
    if (
      agent.place !== "here" ||
      agent.unfinished ||
      agent.deleting ||
      agent.configProblem ||
      typeof agent.configBase?.settings !== "string"
    )
      throw new Error("This agent's settings can't be changed here now");
    // From the copy as it is now: one changed since it was read, here or by
    // sync, is refused before anything is saved.
    const now = this.liveAgent(agent.key);
    if (
      !now ||
      JSON.stringify(now.configBase) !== JSON.stringify(agent.configBase) ||
      JSON.stringify(now.config) !== JSON.stringify(agent.config)
    )
      throw new Error("This agent changed since it was read; read it again");
    return this.saveAs(agent.key, {
      config: note === undefined ? config : withNote(config, plugin, note),
      // Only the settings change, so only they are saved and checked.
      base: { settings: agent.configBase.settings },
    });
  }
  reserveVoice(key: AgentKey) {
    this.bundledCaller("reserveVoice");
    return runnersOf(this).reserveVoice(key);
  }
  async restartAgent(pubkey: string) {
    this.bundledCaller("restartAgent");
    const members = this.identities.filter(
      (agent) => agent.pubkey === pubkey && !agent.deleted,
    );
    const agent = members[0];
    if (!this.native || !agent) throw new Error("No such agent on this device");
    if (agent.protection)
      throw new Error("A protected agent can't be restarted here");
    const type = this.types().find((type) => type.key === agent.type);
    if (!type || type.remote)
      throw new Error("A hosted agent can't be restarted here");
    if (!type.retire)
      throw new Error("This agent's provider can't restart one agent");
    for (const member of members)
      if (await this.executions.inspect(member.key))
        throw new Error(
          "An agent on another execution target can't be restarted here",
        );
    await runnersOf(this).restart(agent.key, agent.name, async () => {
      for (const member of members) await type.retire?.(member.key);
      clearMcpFailures(pubkey);
    });
  }
  async switchToAutomatic(agent: Agent, options: NoteChange = {}) {
    const plugin = this.bundledCaller("switchToAutomatic");
    const config = (agent.config ?? {}) as Record<string, unknown>;
    if (!this.canSwitch(agent) || onRecommended(config))
      throw new Error("This agent can't be switched to Automatic");
    const previous: ModelSettings = Object.fromEntries(
      MODEL_FIELDS.flatMap((name) =>
        typeof config[name] === "string" && config[name]
          ? [[name, config[name]]]
          : [],
      ),
    );
    await this.savePlugin(agent, withRecommended(config), plugin, options);
    return { previous };
  }
  async restoreSettings(
    agent: Agent,
    previous: ModelSettings,
    options: NoteChange = {},
  ) {
    const plugin = this.bundledCaller("restoreSettings");
    // Not over a model the person picked since.
    if (!onRecommended(agent.config))
      throw new Error("This agent isn't on Automatic");
    const kept = Object.fromEntries(
      MODEL_FIELDS.flatMap((name) =>
        typeof previous?.[name] === "string" ? [[name, previous[name]]] : [],
      ),
    );
    const config = (agent.config ?? {}) as object;
    await this.savePlugin(
      agent,
      { ...offRecommended(config), ...kept },
      plugin,
      options,
    );
  }
  readNote(agent: Agent) {
    const plugin = this.bundledCaller("readNote");
    return noteOf(agent.config, plugin);
  }
  async setNote(agent: Agent, note: PluginNote | null) {
    const plugin = this.bundledCaller("setNote");
    // Clearing a note that isn't there changes nothing.
    if (note === null && !noteOf(agent.config, plugin)) return;
    await this.savePlugin(agent, (agent.config ?? {}) as object, plugin, {
      note,
    });
  }
  /** This launch's answer from the plugin that calls `recommend`, asked as
   * soon as it calls; nothing once plugins have started with none calling. */
  private async recommendedAnswer(signal: AbortSignal) {
    signal.addEventListener("abort", () => {
      this.recommendClosed = true;
    });
    const status = this.ctx.pluginStatus as Context["pluginStatus"] | undefined;
    const given = await new Promise<typeof this.recommendSource>((resolve) => {
      let stop = () => {};
      const check = () => {
        if (
          !this.recommendSource &&
          !signal.aborted &&
          !(status?.settled?.() ?? true)
        )
          return;
        stop();
        this.recommendCalled = () => {};
        resolve(this.recommendSource);
      };
      this.recommendCalled = check;
      signal.addEventListener("abort", check, { once: true });
      stop = status?.subscribe(check) ?? stop;
      check();
    });
    if (!given || signal.aborted) return undefined;
    let answered = false;
    signal.addEventListener("abort", () => {
      if (!answered)
        console.warn(
          `Plugin ${given.plugin} gave no recommended agent setup in time; using this build's`,
        );
    });
    try {
      return await given.source(signal);
    } finally {
      answered = true;
    }
  }
  /** Whether a plugin that shows Attention is on, so Attention may run. */
  private attentionShown = () => this.attentionControls.snapshot().length > 0;
  addTool(tool: AddedTool) {
    if (
      !/^[a-z][a-z0-9_]{0,63}$/.test(tool.name ?? "") ||
      BUZZ_SESSION.tools.some((core) => core.name === tool.name) ||
      // Reserved so a retired owner_ tool name can never reach plugin code.
      tool.name.startsWith("owner_") ||
      !tool.description ||
      tool.inputSchema?.type !== "object" ||
      !serializable(tool.inputSchema) ||
      typeof tool.call !== "function"
    )
      throw new Error(
        "Agent tools need a lowercase name no Buzz tool has, a description, a JSON object inputSchema and call",
      );
    // Reserved from registration, not activation: plugins starting together
    // are not active yet, and the second to take a name must fail.
    if (this.toolNames.has(tool.name))
      throw new Error(`Another plugin adds agent tool ${tool.name}`);
    this.addedTools.register(this.ctx, { ...tool, id: tool.name });
    this.ctx.effect(() => {
      this.toolNames.add(tool.name);
      return () => this.toolNames.delete(tool.name);
    });
  }
  createToolOperation(id: string): AgentToolProvider {
    const ctx = this.ctx;
    const owner = ctx.pluginOwner;
    if (!owner || !/^[a-z][a-z0-9_-]{0,63}$/.test(id))
      throw new Error("An installed plugin must name its agent operation");
    const name = `${owner.id}/${id}`;
    if (this.operationNames.has(name))
      throw new Error(`Agent operation already registered: ${name}`);
    let active = false;
    ctx.effect(() => {
      this.operationNames.add(name);
      active = true;
      return () => {
        active = false;
        this.operationNames.delete(name);
      };
    });
    return createToolOperation(name, (client, context, tool) => {
      const agent = this.ready(client.key);
      const binding = agent && this.connectionOf(agent);
      if (!agent || !binding)
        throw new Error("The agent operation needs a live community");
      const { connection, controller } = binding.community;
      const epoch = connection.epoch;
      // Signed in as its owner, the operation ends with the owner's
      // community view or its connection. Signed in as itself, it outlives a
      // reconnect inside the same session, as a token redial is.
      const owned = binding.viewer === binding.owner;
      // The operation acts for the owner, who must read its channel.
      const viewer = { ...agent, pubkey: binding.owner };
      let invalid = false;
      /** Whatever ends the operation for good; a dropped socket on the
       * agent's own session is the only check that may pass again. */
      const revoked = () =>
        invalid ||
        (owned &&
          (connection.epoch !== epoch ||
            connection.since === undefined ||
            this.communities.snapshot().viewer !== binding.viewer)) ||
        !active ||
        !ctx.pluginStatus.isActive(owner.id, owner.revision) ||
        !this.addedTools
          .snapshot()
          .includes(tool as Contribution<AddedTool & { id: string }>) ||
        controller.signal.aborted ||
        this.connectionOf(agent) !== binding ||
        this.ready(client.key)?.pubkey !== agent.pubkey ||
        client.pubkey !== agent.pubkey ||
        client.owner !== binding.owner ||
        !context.channel ||
        this.reads(agent, { tags: [["h", context.channel]] }) !== true ||
        this.reads(viewer, { tags: [["h", context.channel]] }) !== true;
      const check = () => {
        if (revoked() || connection.since === undefined)
          throw new Error("The agent operation binding is no longer active");
      };
      check();
      const release = binding.subscribeRoster(() => {
        if (revoked()) invalid = true;
      });
      return {
        viewer: binding.owner,
        community: binding.origin,
        check,
        release,
      };
    });
  }
  addInstructions(instructions: AgentInstructions) {
    // What is checked is what is kept, whatever the object does later.
    const { id, text, when } = instructions;
    if (
      !/^[a-z0-9][a-z0-9._-]*$/.test(id ?? "") ||
      typeof text !== "string" ||
      !text.trim() ||
      (when !== undefined && typeof when !== "function")
    )
      throw new Error("Agent instructions need an id and text");
    if (new TextEncoder().encode(text.trim()).length > INSTRUCTIONS_TEXT_LIMIT)
      throw new Error(
        `Agent instructions are over ${INSTRUCTIONS_TEXT_LIMIT} bytes`,
      );
    this.addedInstructions.register(
      this.ctx,
      when ? { id, text, when } : { id, text },
    );
  }
  /** The instructions active plugins give this agent's turns now, ordered by
   * plugin and id so the order plugins start in does not change a prompt. */
  private turnInstructions(agent: Agent): readonly TurnInstructions[] {
    const current = this.agent(agent.key) ?? agent;
    return this.addedInstructions
      .snapshot()
      .filter((entry) => {
        try {
          // Only true admits them: an async `when` gives a Promise.
          return !entry.when || entry.when(current) === true;
        } catch (error) {
          console.warn("Agent instructions failed to match", entry.key, error);
          return false;
        }
      })
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map((entry) => ({ plugin: entry.pluginId, text: entry.text }));
  }
  addAttentionSource(source: import("./attention-sources").AttentionSource) {
    const plugin = this.ctx.pluginOwner?.id;
    if (
      bundledAttention.providers.some(
        ({ provider }) => provider === `${plugin}/${source.id}`,
      )
    )
      throw new Error(
        "Attention command sources are built into Buzz. Update the Attention UI plugin.",
      );
    if (
      !plugin ||
      !/^[a-z0-9][a-z0-9._-]*$/.test(source.id) ||
      typeof source.run !== "function" ||
      (source.present !== undefined && typeof source.present !== "function") ||
      (source.description !== undefined &&
        (typeof source.description !== "string" ||
          !source.description.trim())) ||
      (source.configExample !== undefined &&
        (!source.configExample ||
          typeof source.configExample !== "object" ||
          Array.isArray(source.configExample) ||
          !serializable(source.configExample)))
    )
      throw new Error(
        "A plugin source needs an id, run and valid discovery metadata",
      );
    const connect = async (
      key: AgentKey,
      options: Readonly<{
        signal: AbortSignal;
        channel?: string | undefined;
        root?: string | undefined;
        cwd?: string;
      }>,
    ): Promise<HostMcpServer> => {
      if (!this.ctx.pluginOwner)
        throw new Error("Only an installed plugin connects as an agent");
      options.signal.throwIfAborted();
      const handle = runnersOf(this).handle(key);
      if (!handle) throw new Error("This agent is not running here");
      const host = this.ctx.host;
      if (!host?.serveMcp)
        throw new Error("Agent connections require a desktop MCP host");
      const reads = () => {
        const source = this.readsOf(key);
        if (!source) throw new Error("The agent's community is not connected");
        return source;
      };
      const source = reads();
      const topLevel =
        options.channel !== undefined &&
        (await soloChat(
          () => this.relay(key),
          handle.owner,
          options.channel,
          options.signal,
          pubkeyOf(key),
        ));
      return connectMcp(
        host.serveMcp.bind(host),
        (signal) => {
          const client = appClient(handle, {
            signal,
            relayAuthor: source.relayAuthor?.(),
            signingAuthority: source.workflowAuthority() ?? null,
            searchFrom: source.searchFrom?.(),
            check: () => {
              handle.attention.enabled();
              if (reads().connection !== source.connection)
                throw new Error("The agent's community connection changed");
            },
            read: async (path) => {
              if (handle.protection) {
                if (!host.spawn)
                  throw new Error("Protected file reading is unavailable");
                return readFile(
                  host.spawn.bind(host),
                  options.cwd ?? "~",
                  path,
                  signal,
                  handle.protection.processProtection,
                );
              }
              if (!host.readFile)
                throw new Error("This plugin cannot read local files");
              return host.readFile(
                path,
                options.cwd === undefined ? undefined : { cwd: options.cwd },
              );
            },
            memories: (slug, strong) =>
              reads().memoryListing(signal, slug, strong),
          });
          return (message) =>
            respond(
              client,
              {
                ...(options.channel === undefined
                  ? {}
                  : { channel: options.channel }),
                ...(topLevel
                  ? { topLevel: true }
                  : options.root === undefined
                    ? {}
                    : { root: options.root }),
              },
              message,
            );
        },
        options.signal,
      );
    };
    const spawn = async (
      key: AgentKey,
      watch: string,
      process: string,
      options: Omit<HostProcessOptions, "mcp"> & {
        signal: AbortSignal;
        channel?: string | undefined;
        root?: string | undefined;
      },
    ): Promise<HostProcess> => {
      options.signal.throwIfAborted();
      const host = this.ctx.host;
      if (!host?.spawn)
        throw new Error("Agent commands require a desktop process host");
      const handle = runnersOf(this).handle(key);
      if (!handle) throw new Error("This agent is not running here");
      if (handle.protection)
        throw new Error(
          "Protected agents cannot run external Attention commands until that execution path supports complete protection",
        );
      const connectionSource = this.readsOf(key);
      if (!connectionSource)
        throw new Error("The agent's community is not connected");
      const current = runnersOf(this).attentionCommandCurrent(key);
      const spawn = host.spawn.bind(host);
      return spawnAgentCommand(
        {
          connect: (signal) => connect(key, { ...options, signal }),
          spawn: (settings) =>
            spawn(process, {
              ...settings,
              env: {
                ...settings.env,
                BUZZ_ATTENTION_COMMAND: JSON.stringify([
                  key,
                  plugin,
                  source.id,
                  watch,
                  process,
                ]),
              },
            }),
          subscribe: (changed) => {
            const agent = this.subscribe(changed);
            const community = this.relay(key)?.subscribe(changed);
            return () => {
              agent();
              community?.();
            };
          },
          check: () => {
            if (!current())
              throw new Error(
                "This agent can no longer run the Attention command",
              );
            if (this.readsOf(key)?.connection !== connectionSource.connection)
              throw new Error("The agent's community connection changed");
          },
        },
        options,
      );
    };
    this.attentionSources.register(this.ctx, {
      ...source,
      run: async (input) => {
        const {
          agent,
          watch: { channel, root },
        } = input;
        const completed = new AbortController();
        const signal = AbortSignal.any([input.signal, completed.signal]);
        try {
          await source.run({
            ...input,
            spawn: (process, options) =>
              spawn(agent, input.id, process, {
                ...options,
                signal,
                channel,
                root,
              }),
          });
        } finally {
          completed.abort();
        }
      },
      ...(source.configExample === undefined
        ? {}
        : { configExample: JSON.parse(JSON.stringify(source.configExample)) }),
    });
  }
  private attentionProvider(source: Contribution<AttentionProducer>) {
    return (
      bundledAttention.providers.find(
        ({ plugin, id }) => source.pluginId === plugin && source.id === id,
      )?.provider ?? source.key
    );
  }
  attentionProviders = () =>
    this.attentionSources.snapshot().map((source) => {
      const { description, configExample } = source;
      return {
        provider: this.attentionProvider(source),
        ...(this.attentionProvider(source) !== source.key
          ? { builtIn: true }
          : {}),
        ...(description === undefined ? {} : { description }),
        ...(configExample === undefined
          ? {}
          : { configExample: JSON.parse(JSON.stringify(configExample)) }),
      };
    });
  presentWatch = (watch: import("./attention").SourceWatch, title: string) => {
    const source = this.attentionSources
      .snapshot()
      .find((source) => this.attentionProvider(source) === watch.provider);
    try {
      return source?.present?.(watch, title);
    } catch (error) {
      // One plugin's mistake leaves its watches plain, not the page broken.
      console.warn(
        `Attention source ${watch.provider} failed to present`,
        error,
      );
      return undefined;
    }
  };
  private history(
    key: AgentKey,
    object: AttentionObject,
    events: readonly AttentionEntry[] = [],
    lastWokeAt?: number,
  ) {
    void this.queued(key, async () => {
      const record = this.records[key];
      if (!record || record.attention[object.slug] !== object) return;
      const { output, ...prior } = record.attentionHistory?.[object.slug] ?? {};
      const kept = recentEntries([...(prior.events ?? []), ...events]);
      // Entries replace the one string a watch kept before them.
      const entry = {
        ...prior,
        ...(lastWokeAt !== undefined ? { lastWokeAt } : {}),
        ...(kept.length
          ? { events: kept }
          : output !== undefined
            ? { output }
            : {}),
      };
      await this.commit(key, record, {
        ...record,
        attentionHistory: { ...record.attentionHistory, [object.slug]: entry },
      });
      this.update();
    }).catch((error) => console.warn("Attention history was not saved", error));
  }
  private startAttentionSource(source: Contribution<AttentionProducer>) {
    const sources = new AttentionSources(
      {
        completed: (key, object) =>
          sourceCompleted(this.records[key]?.sourceRuns, object),
        finish: (key, object, revision) =>
          runnersOf(this).completeSource(key, object, revision),
        revision: (key, slug) => this.attentionRevision(key, slug),
        emit: (key, object, text, current, revision) => {
          const agent = this.state.running.find((agent) => agent.key === key);
          if (
            !agent?.attentionEnabled ||
            agent.attention[object.slug] !== object ||
            !object.value.enabled ||
            interestPaused(agent.attention, object.value.interest_id)
          )
            throw new Error("This source watch is no longer enabled");
          // Output keeps its end, where a failure is summarised.
          this.history(key, object, [
            { at: Math.floor(Date.now() / 1000), text: text.slice(-2000) },
          ]);
          runnersOf(this).wakeSource(
            key,
            {
              type: "source",
              slug: object.slug,
              watch: object.value,
              plugin: source.pluginId,
              text,
            },
            object,
            current,
            revision,
          );
        },
      },
      this.sourceTails,
    );
    const update = () =>
      sources.reconcile(
        this.attentionProvider(source),
        source,
        this.state.running.filter(({ key }) => runnersOf(this).runs(key)),
        (key) => runnersOf(this).transitioning(key),
      );
    const unsubscribe = this.subscribe(update);
    update();
    return () => {
      unsubscribe();
      sources.stop();
    };
  }
  tools = () => {
    const tools = this.addedTools.snapshot();
    if (!this.supportsMessageDelivery()) return tools;
    for (const tool of tools) {
      if (messageQueues.has(tool)) continue;
      messageQueues.set(tool, (client, channel, input, check) => {
        const checkCaller = () => {
          check();
          const agent = this.ready(client.key);
          if (
            !channel ||
            !agent ||
            agent.pubkey !== client.pubkey ||
            agent.owner !== client.owner ||
            !this.addedTools.snapshot().includes(tool) ||
            this.reads(agent, { tags: [["h", channel]] }) !== true
          )
            throw new Error("The calling agent's conversation is unavailable");
        };
        checkCaller();
        return this.messageOutbox.queue(
          this.messageOperation(tool.pluginId, client.key),
          input,
          checkCaller,
        );
      });
    }
    return tools;
  };

  private supportsMessageDelivery() {
    return (
      !!this.native?.signMessage &&
      !!this.native.postMessage &&
      typeof indexedDB !== "undefined" &&
      !!navigator.locks
    );
  }

  private messageOperation(plugin: string, caller: AgentKey) {
    const member = this.liveMember(caller);
    const origin = member && originOf(member.relay);
    if (
      !member ||
      !origin ||
      member.owner !== this.communities.snapshot().viewer
    )
      throw new Error("The message's calling agent is unavailable");
    return { partition: relayPartition(origin, member.owner), plugin, caller };
  }

  private messageSender(operation: { partition: string; caller: AgentKey }) {
    const member = this.liveMember(operation.caller);
    const binding = member && this.bindingOf(member);
    if (
      !member ||
      !binding ||
      binding.scope !== operation.partition ||
      binding.controller.signal.aborted ||
      this.communities.snapshot().viewer !== binding.viewer ||
      !runnersOf(this).runs(member.key)
    )
      return;
    return { member, binding };
  }

  private messageAccess(
    operation: ReturnType<AgentsService["messageOperation"]>,
    route: {
      channel: string;
      root: string | undefined;
      replyTo: string | undefined;
    },
    admission?: true,
  ) {
    const { caller } = operation;
    if (pluginInstalled(this.ctx, operation.plugin) === false) return "denied";
    // Only an applied, complete native list can settle a missing membership.
    if (
      this.state.status === "ready" &&
      this.listed === this.listSettled &&
      !this.reclaiming.has(caller) &&
      !this.reclaiming.has(pubkeyOf(caller)) &&
      !this.liveMember(caller)
    )
      return "denied";
    const sender = this.messageSender(operation);
    if (
      !sender ||
      !this.addedTools
        .snapshot()
        .some((tool) => tool.pluginId === operation.plugin)
    )
      return "unavailable";
    return sender.binding.session.agentMessageAccess(
      sender.member.pubkey,
      route,
      admission,
    );
  }

  private readonly messageOutbox = new AgentMessageOutbox({
    holdWakeClaim: () => runnersOf(this).holdWakeClaim(),
    access: (operation, route, admission) => {
      const access = this.messageAccess(operation, route, admission);
      return access === "unavailable" ? "unknown" : access;
    },
    sign: (operation, template) => {
      const sender = this.messageSender(operation);
      const native = this.native;
      if (!sender || !native?.signMessage)
        throw new Error("The caller's signer is unavailable");
      return native.signMessage(sender.member, template);
    },
    confirmed: (operation, event) => {
      const sender = this.messageSender(operation);
      if (!sender)
        throw new Error("The message's calling agent is unavailable");
      return readAgentMessageReceipt(
        sender.binding.session,
        event,
        sender.binding.controller.signal,
      );
    },
    post: (operation, event, canDispatch) => {
      const sender = this.messageSender(operation);
      const native = this.native;
      if (!sender || !native?.postMessage)
        throw new Error("The caller's signer is unavailable");
      return native.postMessage(sender.member, event, canDispatch);
    },
  });

  get messageDelivery(): AgentMessageDelivery | undefined {
    const owner = this.ctx.pluginOwner;
    if (!owner || !this.supportsMessageDelivery()) return undefined;
    const check = () => {
      if (!this.ctx.pluginStatus.isActive(owner.id, owner.revision))
        throw new Error("The message delivery plugin is unavailable");
    };
    return {
      supportsPendingGuard: true,
      status: async (caller, id) => {
        check();
        const operation = this.messageOperation(owner.id, caller);
        const receipt = await this.messageOutbox.status(operation, id);
        check();
        if (
          this.messageOperation(owner.id, caller).partition !==
          operation.partition
        )
          throw new Error("The message receipt's account changed");
        return receipt;
      },
      wake: (caller, id, recipient, wake, options) => {
        check();
        const operation = this.messageOperation(owner.id, caller);
        if (
          operation.partition !==
          this.messageOperation(owner.id, recipient).partition
        )
          throw new Error("Wake recipient is in a different community");
        if (typeof options?.current !== "function")
          throw new Error("A guarded wake needs a current predicate");
        if (options.signal !== undefined) AbortSignal.any([options.signal]);
        const custodyGeneration = runnersOf(this).custodyGeneration(recipient);
        const address = Object.freeze({ ...wake });
        const trigger = this.pluginWake(address, { plugin: owner.id });
        return this.messageOutbox.wake(operation, id, {
          recipient,
          wake: address,
          check,
          run: (route) =>
            this.guardedWake(recipient, trigger, {
              ...options,
              durable: { custodyGeneration },
              current: () => {
                const access = this.messageAccess(operation, route);
                if (access === "denied" || access === "unavailable")
                  return false;
                const proof = options.current();
                return access === "unknown" && proof === true
                  ? "pending"
                  : proof;
              },
            }),
        });
      },
    };
  }

  private drainMessages() {
    if (!this.supportsMessageDelivery()) return;
    for (const { binding } of this.bound.values()) {
      if (!binding) continue;
      void this.messageOutbox
        .drain(binding.scope, binding.controller.signal)
        .catch((error: unknown) =>
          console.warn("Agent message journal unavailable", error),
        );
    }
  }
  readonly harness = harnessKit({
    relay: (key) => this.relay(key),
    reads: (key) => this.conversationReads(key),
    core: (key) => this.core(key),
    added: () => this.tools(),
    repositories: repositoriesContext,
  });
  readonly ui: NonNullable<Agents["ui"]> = Object.freeze({
    Transcript: TranscriptPanel,
    SaveButton: AgentSaveButton,
    Subview: PanelSubview,
    useOpenTranscript,
  });
  readonly supportsGuardedWake = true as const;
  canDeliverMention(key: AgentKey): boolean {
    return !!this.ready(key) && runnersOf(this).runs(key);
  }
  async deliverMention(
    key: AgentKey,
    event: RelayEvent,
    options: Readonly<{ note?: string }> = {},
  ): Promise<import("./runner").MentionDelivery> {
    const owner = this.ctx.pluginOwner;
    if (!owner || !this.ctx.pluginStatus.isActive(owner.id, owner.revision))
      throw new Error("Only an enabled plugin delivers a mention");
    let signed: RelayEvent;
    try {
      signed = hasEventProof(event) ? event : eventDto(event);
    } catch {
      return { status: "dropped", reason: "not-owner" };
    }
    const agent = this.ready(key);
    if (!agent) return { status: "dropped", reason: "unavailable" };
    const channel = signed.tags.find(([name]) => name === "h")?.[1];
    if (
      signed.pubkey !== agent.owner ||
      !CHAT_KINDS.includes(signed.kind) ||
      !channel
    )
      return { status: "dropped", reason: "not-owner" };
    if (this.member(agent, signed) !== true)
      return { status: "dropped", reason: "unavailable" };
    const note =
      typeof options.note === "string" && options.note.trim()
        ? options.note.trim().slice(0, PLACEMENT_NOTE_LIMIT)
        : undefined;
    return runnersOf(this).deliverMention(key, signed, channel, note);
  }
  wake(key: AgentKey, wake: AgentWake): void;
  wake(
    key: AgentKey,
    wake: AgentWake,
    options: Parameters<Agents["wake"]>[2],
  ): ReturnType<Agents["wake"]>;
  wake(
    key: AgentKey,
    wake: AgentWake,
    options?: Parameters<Agents["wake"]>[2],
  ) {
    const owner = this.ctx.pluginOwner;
    if (!owner) throw new Error("Only a plugin wakes an agent");
    const trigger = this.pluginWake(wake, { plugin: owner.id });
    if (options === undefined) return runnersOf(this).wakeIn(key, trigger);
    if (typeof options?.current !== "function")
      throw new Error("A guarded wake needs a current predicate");
    // Validate before returning a Promise, as with the wake arguments.
    if (options.signal !== undefined) AbortSignal.any([options.signal]);
    const { current, signal } = options;
    return this.guardedWake(key, trigger, {
      current,
      ...(signal && { signal }),
    }).then((outcome) =>
      outcome.status === "pending"
        ? ({ status: "dropped", reason: "stale" } as const)
        : outcome,
    );
  }
  private async guardedWake(
    key: AgentKey,
    trigger: Extract<Trigger, { type: "plugin" }>,
    options: Parameters<AgentRunners["wakeGuarded"]>[2],
  ): Promise<GuardedWakeOutcome> {
    const ctx = this.ctx;
    const owner = ctx.pluginOwner;
    if (!owner) throw new Error("Only a plugin wakes an agent");
    const agent = this.ready(key);
    const binding = agent && this.bindingOf(agent);
    if (!agent || !binding) return { status: "dropped", reason: "unavailable" };
    const epoch = binding.connection.epoch;
    const lifetime = new AbortController();
    let pending = true;
    const release = ctx.effect(() => () => {
      if (pending) lifetime.abort();
    });
    const availability = () => {
      const current = this.ready(key);
      const address = { tags: [["h", trigger.channel]] };
      const authorized =
        ctx.pluginStatus.isActive(owner.id, owner.revision) &&
        this.bindingOf(agent) === binding &&
        this.communities.snapshot().viewer === binding.viewer &&
        current?.pubkey === agent.pubkey &&
        current.owner === agent.owner &&
        current.type === agent.type &&
        this.member(current, address) === true &&
        this.reads({ ...current, pubkey: binding.viewer }, address) === true;
      if (!authorized) return "unavailable";
      // A live transport can reconnect within this binding. A replacement
      // binding does not carry the old attempt's authority.
      return binding.connection.epoch === epoch &&
        binding.connection.since !== undefined
        ? "available"
        : "reconnecting";
    };
    try {
      return await runnersOf(this).wakeGuarded(
        key,
        trigger,
        options,
        availability,
        AbortSignal.any([lifetime.signal, binding.controller.signal]),
      );
    } finally {
      pending = false;
      release();
    }
  }
  private wakeIn(
    key: AgentKey,
    wake: AgentWake,
    source: Readonly<{ plugin: string } | { from: HandoffSource }>,
  ) {
    runnersOf(this).wakeIn(key, this.pluginWake(wake, source));
  }
  private pluginWake(
    { channel, root, topLevel, text }: AgentWake,
    source: Readonly<{ plugin: string } | { from: HandoffSource }>,
  ): Extract<Trigger, { type: "plugin" }> {
    if (!channel || !text.trim())
      throw new Error("A wake needs a channel and text");
    // Harnesses find the thread from a well-formed id; any other would leave
    // them answering at the wake's own id.
    if (root !== undefined && !/^[0-9a-f]{64}$/i.test(root))
      throw new Error("A wake's root must be the thread's 64-hex event id");
    if (topLevel !== undefined && (topLevel !== true || root !== undefined))
      throw new Error("A wake is in a thread or at the top level, not both");
    return {
      type: "plugin",
      ...source,
      channel,
      ...(root ? { root: root.toLowerCase() } : {}),
      ...(topLevel ? { topLevel } : {}),
      text,
      id: bytesToHex(crypto.getRandomValues(new Uint8Array(32))),
      at: Date.now(),
    };
  }
  snapshot = () => this.state;
  subscribeSteps = (agent: AgentKey, listener: () => void) => {
    const pubkey = pubkeyOf(agent);
    const { reader } = this.localActivity;
    /** Each of the agent's work rows' latest step, by its message. */
    const steps = () =>
      new Map(
        reader
          .work()
          .flatMap((work) =>
            work.agent === pubkey && work.step
              ? [
                  [
                    `${work.scope} ${work.messageId}`,
                    `${work.step.tool} ${work.step.target ?? ""}`,
                  ] as const,
                ]
              : [],
          ),
      );
    let last = steps();
    return reader.subscribeWork(() => {
      const next = steps();
      const stepped = [...next].some(([work, step]) => last.get(work) !== step);
      last = next;
      if (stepped) listener();
    });
  };
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  /** Whether any local agent has a turn working now, of any kind: mentions,
   * watches, timers and plugin wakes. Quitting or restarting stops it. */
  isWorking = () => runnersOf(this).isWorking();
  /** Reserves an idle restart and saves the relay replay boundary before Quit.
   * Call the returned release if the restart is canceled or fails. */
  async #holdForRestart() {
    const release = await runnersOf(this).holdForRestart();
    if (!release) return null;
    try {
      await this.mentionListeners.prepareRestart();
    } catch (error) {
      release();
      throw error;
    }
    let canceled: Promise<void> | undefined;
    return () =>
      (canceled ??= this.mentionListeners.cancelRestart().finally(release));
  }
  /** Whether a local agent is in a call, a Huddle or a phone DM voice call. */
  inVoiceCall = () => runnersOf(this).inVoiceCall();
  subscribeWorking = (listener: () => void) =>
    runnersOf(this).subscribeWorking(listener);

  resumeInterrupted = () => {
    runnersOf(this).resumeInterrupted(this.interruptedKeys());
    this.update();
  };
  dismissInterrupted = () => {
    runnersOf(this).dismissInterrupted(this.interruptedKeys());
    this.update();
  };
  interruptedBySignIn = (agent: Agent) =>
    runnersOf(this).interruptedBySignIn(agent.key);
  interruptedBySwitch = (agent: Agent) =>
    runnersOf(this).interruptedBySwitch(agent.key);
  dismissResumedAutomatically = () => {
    if (!this.state.resumedAutomatically?.length) return;
    this.state = Object.freeze({
      ...this.state,
      resumedAutomatically: freezeArray([]),
    });
    this.notify();
  };
  /** Resumes `held` agents' stopped turns without asking, when the owner
   * chose that in Settings. Only agents this copy first holds now: one the
   * notice already asks about keeps asking when the owner turns the setting
   * on. A turn this device already resumed that way and the app stopped
   * again asks instead, as that turn may be what stopped it; so do turns the
   * runner finds old or from someone who can no longer direct the agent
   * (`resumeInterrupted`'s `automatic`). */
  private autoResume(held: readonly Agent[]) {
    const tried = held.filter((agent) => !this.autoTried.has(agent.key));
    for (const agent of tried) this.autoTried.add(agent.key);
    const runners = runnersOf(this);
    // The setting is for turns Buzz closing stopped: one a change of harness
    // stopped always asks.
    const fresh = autoResumes(this.storage)
      ? tried.filter((agent) => !runners.interruptedBySwitch(agent.key))
      : [];
    const asking = tried.filter((agent) => !fresh.includes(agent));
    if (asking.length)
      runners.pauseFollowUps(
        asking.map((agent) => agent.key),
        this.autoChats,
      );
    if (!fresh.length) return;
    for (const agent of fresh) this.autoSaving.add(agent.key);
    const turns = (agent: Agent) =>
      Object.keys(runners.interruptedTurns(agent.key));
    // Another copy that held an agent during the check, even if this one
    // holds it again, may have run its turns.
    const generations = new Map(
      fresh.map((agent) => [agent.key, runners.custodyGeneration(agent.key)]),
    );
    const moved = (key: AgentKey) =>
      runners.custodyGeneration(key) !== generations.get(key);
    // Another copy may have held these agents since this one started, and
    // resumed or finished their turns, or the owner may have turned the
    // setting off there: check what is saved now. An agent with a turn no
    // longer saved, or already resumed this way, asks.
    const check = async () => {
      const [on, saved, tried] = await Promise.all([
        readAutoResumes(this.storage),
        readSavedInterrupted(this.storage),
        Promise.all(
          fresh.map((agent) => readAutoResumed(this.storage, agent.key)),
        ),
      ]);
      if (!on) return { on, resuming: [] };
      const resuming = fresh.filter((agent, index) => {
        const ids = turns(agent);
        const still = saved[agent.key] ?? {};
        return (
          ids.length && ids.every((id) => id in still && !tried[index]?.has(id))
        );
      });
      // Saved before any turn starts, so a turn that stops the app again is
      // known next time. Earlier tries still saved as stopped keep asking.
      await Promise.all(
        resuming.map((agent) => {
          const still = saved[agent.key] ?? {};
          const before = tried[fresh.indexOf(agent)] ?? new Set<string>();
          return saveAutoResumed(this.storage, agent.key, [
            ...new Set([
              ...[...before].filter((id) => id in still),
              ...turns(agent),
            ]),
          ]);
        }),
      );
      return { on, resuming };
    };
    const done = ({
      on,
      resuming,
    }: {
      on: boolean;
      resuming: readonly Agent[];
    }) => {
      for (const agent of fresh) {
        this.autoSaving.delete(agent.key);
        // Another copy took it during the check: considered again once held.
        // One already held again asks, as that copy may have run its turns.
        if (!runners.runs(agent.key)) this.autoTried.delete(agent.key);
      }
      const still = runners.interrupted();
      const keys = resuming
        .map((agent) => agent.key)
        .filter(
          (key) =>
            still.has(key) &&
            runners.runs(key) &&
            !moved(key) &&
            // A change of harness stopped a turn during the check: it asks.
            !runners.interruptedBySwitch(key),
        );
      if (on && keys.length && autoResumes(this.storage)) {
        // Follow-ups in a chat these agents resume in, shared with an agent
        // that asks, wait for the owner's Send rather than for these turns.
        const chats = new Set(
          keys.flatMap((key) =>
            Object.values(runners.interruptedTurns(key)).filter(Boolean),
          ),
        );
        runners.pauseFollowUps(
          [...still].filter((key) => !keys.includes(key) && runners.runs(key)),
          chats,
        );
        for (const chat of chats) this.autoChats.add(chat);
        runners.resumeInterrupted(keys, true);
      }
      // So do ones first held now that ask, in chats resumed earlier.
      runners.pauseFollowUps(
        fresh
          .map((agent) => agent.key)
          .filter(
            (key) => still.has(key) && !keys.includes(key) && runners.runs(key),
          ),
        this.autoChats,
      );
      this.update();
    };
    void check().then(done, (error) => {
      console.warn("Stopped turns were not resumed automatically", error);
      done({ on: false, resuming: [] });
    });
  }
  // Shown to the owner, so only what the owner's own session knows.
  interruptedTurns = (agent: Agent) =>
    Object.entries(runnersOf(this).interruptedTurns(agent.key)).map(
      ([id, channelId]) => {
        const channels = this.bindingOf(agent)?.session.channels;
        return {
          id,
          channelId,
          channel:
            channels?.list().channels.find((item) => item.id === channelId) ??
            channels?.get?.(channelId),
        };
      },
    );
  readInterrupted = async (agent: Agent, given: AbortSignal) => {
    const binding = this.bindingOf(agent);
    if (!binding) throw new Error(`${agent.name}'s community isn't connected`);
    const { session } = binding;
    // A replaced session never settles its list, so stop with it.
    const signal = AbortSignal.any([given, binding.controller.signal]);
    const turns = runnersOf(this).interruptedTurns(agent.key);
    const ids = Object.keys(turns);
    // The session drops events of a channel known only from this device's
    // saved roster, as at startup, so confirm the turns' channels first: only
    // into a discovered list, which a lookup may extend but never stand in for.
    // Not a viewer lookup: a preview must not change what reaches agents.
    await listed(session.channels, signal);
    const channels = [...new Set(Object.values(turns))].filter(Boolean);
    let unconfirmed: unknown;
    if (channels.length)
      await session.channels
        .resolve?.(channels, { signal, viewerLookup: false })
        .catch((error: unknown) => {
          // A channel it could not confirm only hides its own rows.
          if (signal.aborted) throw error;
          unconfirmed = error;
        });
    const events = (
      await session.readRemote([{ ids, limit: ids.length }], {
        signal,
        fresh: true,
      })
    ).filter(hasEventProof) as RelayEvent[];
    // Nothing found while a channel is still unconfirmed may be a passing
    // failure, so fail and let the next open read again.
    if (
      unconfirmed !== undefined &&
      !events.length &&
      channels.some(
        (id) =>
          (
            session.channels.list().channels.find((item) => item.id === id) ??
            session.channels.get?.(id)
          )?.cached,
      )
    )
      throw unconfirmed;
    return events;
  };
  /** The agents the notice names, and only they, are resumed or forgotten. */
  private interruptedKeys() {
    return this.state.interrupted.map((agent) => agent.key);
  }
  find = (pubkey: string) =>
    this.state.agents.find((agent) => agent.pubkey === pubkey);
  handle(key: AgentKey) {
    const owner = this.ctx.pluginOwner;
    return owner && runnersOf(this).handle(key, owner.id);
  }
  canConnectExternal(key: AgentKey) {
    const handle = runnersOf(this).handle(key);
    return (
      externalMcpEnabled(this.communities.snapshot().selected) &&
      !!handle &&
      !handle.protection
    );
  }
  async connectExternal(
    key: AgentKey,
    signal: AbortSignal,
    connected: () => void,
    scopes: readonly ExternalScope[],
  ) {
    return connectExternalAgent(
      {
        ctx: this.ctx,
        communities: this.communities,
        runnerHandle: (target) =>
          runnersOf(this).handle(target, undefined, true),
        relay: (target) => this.relay(target),
        agent: (target) => this.agent(target),
        subscribe: (listener) => this.subscribe(listener),
        types: () => this.types(),
        tools: () => this.addedTools.snapshot(),
      },
      key,
      signal,
      connected,
      scopes,
    );
  }
  note(key: AgentKey, channelId: string, text: string, root?: string) {
    return runnersOf(this).note(key, channelId, text, root);
  }
  relay = (key: AgentKey) => {
    const agent = this.agent(key);
    return agent && this.relayOf(agent);
  };
  /** The agent's reads through its connection. */
  private readsOf(key: AgentKey) {
    const agent = this.agent(key);
    if (!agent) return undefined;
    if (!this.own)
      return ownerReads(this.relayOf(agent), pubkeyOf(key), agent.owner);
    return this.connectionOf(agent)?.reads();
  }
  private readonly inboxes = new WeakMap<object, Map<AgentKey, AgentInbox>>();
  private inbox(key: AgentKey) {
    const agent = this.agent(key);
    const binding = agent && this.connectionOf(agent);
    const owner = this.readsOf(key);
    const native = this.native;
    if (!agent || !binding?.session.relayAuthor || !owner || !native)
      return undefined;
    let inboxes = this.inboxes.get(binding.community);
    if (!inboxes) {
      inboxes = new Map();
      this.inboxes.set(binding.community, inboxes);
    }
    let inbox = inboxes.get(key);
    if (!inbox) {
      inbox = new AgentInbox(
        owner,
        agent.pubkey,
        binding.session.relayAuthor,
        async (filters) => {
          const current = () => {
            if (
              !runnersOf(this).runs(key) ||
              this.connectionOf(agent) !== binding ||
              !this.liveMember(key)
            )
              throw new Error("The agent is no longer running here");
          };
          current();
          const events = await native.query(agent, filters);
          current();
          return events;
        },
        binding.community.controller.signal,
      );
      inboxes.set(key, inbox);
    }
    return inbox;
  }
  conversationReads = (key: AgentKey): AgentReads | undefined =>
    this.inbox(key)?.reads ?? this.readsOf(key);
  core = (key: AgentKey, signal?: AbortSignal) =>
    this.coreMemory.core(key, signal);
  private localCache:
    | {
        identities: readonly AgentIdentity[];
        state: Pick<AgentsSnapshot, "status" | "error" | "teams">;
        bindings: number;
        remote: ReadonlySet<AgentKey>;
        hosted: readonly Agent[];
        value: LocalAgentsSnapshot;
      }
    | undefined;
  private hostedCache:
    | { agents: readonly Agent[]; hosted: readonly Agent[] }
    | undefined;
  /** Local identities in every community, plus completed hosted choices in the
   * selected community. Hosted choices grant no local custody. */
  local = (): LocalAgentsSnapshot => {
    const { identities, state } = this;
    // Every name lookup asks for this snapshot: filter the agents again only
    // when the list changes.
    if (this.hostedCache?.agents !== state.agents)
      this.hostedCache = {
        agents: state.agents,
        hosted: state.agents.filter(
          (agent) => agent.place === "hosted" && !agent.unfinished,
        ),
      };
    const { hosted } = this.hostedCache;
    const cached = this.localCache;
    const unchanged =
      cached?.identities === identities &&
      cached.hosted.length === hosted.length &&
      hosted.every((agent, index) => agent === cached.hosted[index]) &&
      cached.state.status === state.status &&
      cached.state.error === state.error &&
      cached.state.teams === state.teams;
    // Reread each agent's binding only after one may have changed.
    const bindings = this.executions.bindingChanges();
    if (unchanged && cached.bindings === bindings) return cached.value;
    const remote = new Set(
      identities
        .filter(
          (identity) => !identity.deleted && this.executions.read(identity.key),
        )
        .map((identity) => identity.key),
    );
    if (
      unchanged &&
      cached.remote.size === remote.size &&
      [...remote].every((key) => cached.remote.has(key))
    ) {
      this.localCache = { ...cached, bindings };
      return cached.value;
    }
    const value: LocalAgentsSnapshot = Object.freeze({
      status: state.status,
      agents: freezeArray(
        identities
          .filter((identity) => !identity.deleted)
          .map(({ key, pubkey, name, relay, owner, picture, type, deleting }) =>
            Object.freeze({
              pubkey,
              name,
              relayUrl: relay,
              owner,
              type,
              ...(deleting ? { deleting: true as const } : {}),
              ...(remote.has(key) ? { execution: "remote" as const } : {}),
              ...(picture ? { picture } : {}),
            }),
          ),
      ),
      ...(hosted.length
        ? {
            hosted: freezeArray(
              hosted.map(({ pubkey, name, relay, owner, picture, type }) =>
                Object.freeze({
                  pubkey,
                  name,
                  relayUrl: relay,
                  owner,
                  runtime: type,
                  ...(picture ? { picture } : {}),
                }),
              ),
            ),
          }
        : {}),
      teams: freezeArray(
        state.teams.map(({ id, members }) => Object.freeze({ id, members })),
      ),
      ...(state.error ? { error: state.error } : {}),
    });
    this.localCache = { identities, state, bindings, remote, hosted, value };
    return value;
  };

  async create({ type, name, picture, config, community }: NewAgent) {
    if (!name.trim()) throw new Error("Name the agent");
    // Checked against the store, not a rendered prop; every write below
    // reads the same selection in this same turn.
    if (
      community !== undefined &&
      originOf(community) !== this.selectedBinding().origin
    )
      throw new CommunityChanged();
    const remote = this.types().find((entry) => entry.key === type)?.remote;
    if (remote) {
      const listed = recordPicture(picture);
      if (picture && !listed)
        console.warn(`Agent ${name.trim()} picture is not an HTTPS image URL`);
      const binding = this.selectedBinding();
      const pending = this.unfinished.find(
        (setup) =>
          setup.type === type &&
          setup.name === name.trim() &&
          setup.relay === wssOf(binding.origin) &&
          setup.owner === binding.viewer,
      );
      if (pending) {
        if (config !== undefined || listed)
          await this.writeUnfinished(
            this.unfinished.map((setup) =>
              setup === pending
                ? {
                    ...setup,
                    ...(config !== undefined ? { config } : {}),
                    ...(listed ? { picture: listed } : {}),
                  }
                : setup,
            ),
          );
        return this.finish(pending.pubkey);
      }
      return this.provision(type, remote, name.trim(), listed, config);
    }
    return this.add(
      type,
      async (native, destination, owner) => ({
        agent: await native.create(destination, owner, type, name.trim()),
      }),
      { config, picture },
    );
  }
  creationRequests = () => this.requests;
  dismissCreation = (id: string) => {
    if (this.approving.has(id)) return;
    this.requests = this.requests.filter((request) => request.id !== id);
    this.notify();
  };
  async approveCreation(id: string, input: NewAgent) {
    const request = this.requests.find((item) => item.id === id);
    if (!request || this.approving.has(id))
      throw new Error("No such pending agent request");
    const binding = this.bindingOf({
      relay: request.community,
      owner: request.owner,
    });
    if (!binding || binding.controller.signal.aborted)
      throw new Error("Connect to the requesting community first");
    if (!input.name.trim()) throw new Error("Name the agent");
    this.approving.add(id);
    try {
      const agent = await this.add(
        input.type,
        async (native, destination, owner) => ({
          agent: await native.create(
            destination,
            owner,
            input.type,
            input.name.trim(),
          ),
        }),
        input,
        binding,
      );
      this.requests = this.requests.filter((item) => item.id !== id);
      this.notify();
      return agent;
    } finally {
      this.approving.delete(id);
    }
  }
  updateRequests = () => this.updates;
  dismissUpdate = (id: string) => {
    if (this.approving.has(id)) return;
    this.updates = this.updates.filter((request) => request.id !== id);
    this.updateProgress.delete(id);
    this.notify();
  };
  async approveUpdate(id: string, input: NewAgent, opened?: Agent) {
    const request = this.updates.find((item) => item.id === id);
    if (!request || this.approving.has(id))
      throw new Error("No such pending agent request");
    // The agent as it is in the community that asked.
    const identity = this.identities.find(
      (member) =>
        member.pubkey === request.agent &&
        member.owner === request.owner &&
        originOf(member.relay) === request.community &&
        !member.deleted,
    );
    if (!identity || identity.deleting)
      throw new Error(`${request.agentName} no longer exists`);
    const binding = this.bindingOf(identity);
    if (!binding || binding.controller.signal.aborted)
      throw new Error("Connect to the agent's community first");
    const current = this.view(identity, this.recordOf(identity));
    let progress = this.updateProgress.get(id);
    if (request.settings) {
      if (
        !opened ||
        current.key !== opened.key ||
        current.type !== (progress?.type ?? opened.type) ||
        current.name !== (progress?.name ?? opened.name) ||
        current.picture !== (progress ? progress.picture : opened.picture) ||
        current.protectionRevision !== opened.protectionRevision ||
        JSON.stringify(current.executionBinding) !==
          JSON.stringify(opened.executionBinding) ||
        (progress
          ? JSON.stringify(this.settingsOf(identity).config) !==
            JSON.stringify(progress.localConfig)
          : JSON.stringify(current.config) !== JSON.stringify(opened.config)) ||
        SIDES.some(
          (side) =>
            current.configBase?.[side] !==
            (progress?.base ?? opened.configBase)?.[side],
        )
      )
        throw new Error(
          "The agent changed while this review was open. Close it and ask for a new proposal.",
        );
      if (!progress?.saved.has("Harness")) {
        const proposedType = request.type ?? request.agentType;
        const support = this.types().find(
          (kind) => kind.key === proposedType,
        )?.settingsProposal;
        const problem = settingsProposalProblem(
          request.settings,
          current,
          current.executionBinding,
          support,
          request.agentType,
        );
        if (problem) throw new Error(problem);
      }
      progress ??= {
        base: { ...opened.configBase },
        localConfig: this.settingsOf(identity).config,
        type: current.type,
        name: current.name,
        picture: current.picture,
        saved: new Set(),
      };
      this.updateProgress.set(id, progress);
    }
    const { type, name, picture, config } = input;
    this.updateKind(identity, {
      name,
      type,
      ...(type === (request.type ?? request.agentType) &&
        request.settings && { settings: request.settings }),
    });
    const { key } = identity;
    const retyped = type !== identity.type;
    this.approving.add(id);
    try {
      const recordRevision = (side: Side, revision: string) => {
        if (!progress) return;
        progress.base[side] = revision;
        progress.saved.add(side === "settings" ? "Settings" : "Instructions");
      };
      if (retyped) {
        await this.retype(
          key,
          type,
          config === undefined ? undefined : { config },
          progress?.base,
          recordRevision,
        );
        if (progress) {
          progress.type = type;
          progress.localConfig = this.settingsOf(identity).config;
          progress.saved.add("Harness");
        }
      }
      if (progress) {
        if (!retyped && config !== undefined) {
          await this.save(key, { config, base: progress.base }, recordRevision);
          progress.localConfig = this.settingsOf(identity).config;
          progress.saved.add("Settings");
        }
        await this.save(key, { name });
        if (name !== current.name) progress.saved.add("Name");
        progress.name = name.trim();
        if (picture) {
          await this.save(key, { picture });
          if (picture !== current.picture) progress.saved.add("Picture");
          progress.picture = picture;
        }
      } else {
        await this.save(key, {
          name,
          ...(picture && { picture }),
          ...(!retyped && config !== undefined && { config }),
        });
      }
      this.updateProgress.delete(id);
      this.updates = this.updates.filter((item) => item.id !== id);
      this.notify();
    } catch (error) {
      if (!progress?.saved.size) throw error;
      throw new Error(
        `Saved so far: ${[...progress.saved].join(", ")}. ${message(error)}. You can retry Save.`,
      );
    } finally {
      this.approving.delete(id);
    }
  }
  teamUpdateRequests = () => this.teamUpdates;
  dismissTeamUpdate = (id: string) => {
    if (this.approving.has(id)) return;
    this.teamUpdates = this.teamUpdates.filter((request) => request.id !== id);
    this.notify();
  };
  async approveTeamUpdate(
    id: string,
    { name, instructions }: Pick<Team, "name" | "instructions">,
  ) {
    const request = this.teamUpdates.find((item) => item.id === id);
    if (!request || this.approving.has(id))
      throw new Error("No such pending team request");
    const team = this.allTeams().find((item) => item.id === request.team);
    if (!team) throw new Error("That team no longer exists");
    const { base } = request;
    if (
      team.revision !== base.revision ||
      team.name !== base.name ||
      team.instructions !== base.instructions
    )
      throw new Error(
        "The team changed since this was proposed; close this and ask again",
      );
    this.approving.add(id);
    try {
      await this.saveTeam({
        id: team.id,
        opened: team,
        name,
        instructions,
        members: team.members,
      });
      this.teamUpdates = this.teamUpdates.filter((item) => item.id !== id);
      this.notify();
    } finally {
      this.approving.delete(id);
    }
  }
  private pendingRequests() {
    return this.requests.length + this.updates.length + this.teamUpdates.length;
  }
  /** The community `agent` asks from. */
  private callerOrigin(agent: Agent) {
    const binding = this.connectionOf(agent);
    if (!binding || !this.liveMember(agent.key))
      throw new Error("The requesting agent is no longer available");
    return binding.origin;
  }
  /** The teams the Agents page shows in `agent`'s community. */
  private callerTeams(agent: Agent) {
    return visibleTeams(this, this.callerOrigin(agent));
  }
  async readModelSettings(key: AgentKey): Promise<AgentModelSettingsReadout> {
    const identity = this.liveMember(key);
    if (!identity) return { unavailable: "No such agent on this device" };
    const unfinished = this.unfinishedRemoval(identity);
    if (unfinished) return { unavailable: unfinished };
    return (await this.agentReadout(identity)).modelSettings;
  }
  private async agentReadout(identity: Member): Promise<AgentReadout> {
    const kind = this.types().find((type) => type.key === identity.type);
    const saved = this.settingsOf(identity);
    const editor = this.editorConfig(identity, saved.config as object);
    const config = editor?.config ?? saved.config;
    const confirmed = editor && "synced" in editor ? editor.synced : undefined;
    const side = this.configBinding(identity).instructions;
    const synced = !!side && isSynced(this.configStore, side);
    const head = synced ? this.configStore.state(side.subject).head : undefined;
    let execution: AgentModelSettingsContext["execution"] = "local";
    if (kind?.execution) {
      try {
        execution = (await this.executions.inspect(identity.key))
          ? "remote"
          : "local";
      } catch {
        execution = "unavailable";
      }
    }
    const base = {
      pubkey: identity.pubkey,
      name: identity.name,
      type: identity.type,
      modelSettings: editor?.problem
        ? { unavailable: "Its synced config could not be read" }
        : kind?.readModelSettings
          ? kind.readModelSettings(config, {
              execution,
              ...(confirmed && { synced: confirmed }),
            })
          : { unavailable: "Its type does not expose model settings here" },
    };
    // Synced instructions that are deleted, invalid or unreadable are not
    // empty ones.
    if (synced && editor?.problem)
      return { ...base, unavailable: editor.problem };
    return {
      ...base,
      instructions: kind?.adopt
        ? (kind.carry?.(config).instructions ?? "")
        : null,
      synced,
      ...(head && { revision: head.id }),
    };
  }
  private teamReadout(team: Team): TeamReadout {
    const labels = publicKeyLabels(new Set(team.members));
    return {
      id: team.id,
      name: team.name,
      instructions: team.instructions,
      members: team.members.map((pubkey) => ({
        pubkey,
        name: this.liveRows(pubkey)[0]?.name || (labels.get(pubkey) ?? pubkey),
      })),
      synced: !!team.revision,
      ...(team.revision && { revision: team.revision }),
    };
  }
  /** The type `change` leaves the agent with, refusing what it cannot apply. */
  private updateKind(identity: Member, change: AgentUpdate) {
    if (change.name !== undefined && !change.name.trim())
      throw new Error("Name the agent");
    const kind = this.types().find(
      (entry) => entry.key === (change.type ?? identity.type),
    );
    if (!kind) throw new Error("That agent type is not available");
    if (kind.remote)
      throw new Error("A hosted provider cannot take over a local agent key");
    if (change.instructions !== undefined && !kind.adopt)
      throw new Error(`${kind.title} agents have no instructions to change`);
    if (change.settings) {
      const { voice, apps } = change.settings;
      const support = kind.settingsProposal;
      if (!support)
        throw new Error(`${kind.title} does not accept settings proposals`);
      if (voice !== undefined && !support.voice)
        throw new Error(`${kind.title} does not offer a Huddle voice setting`);
      if (apps !== undefined && !support.apps)
        throw new Error(`${kind.title} does not offer a Codex apps setting`);
      const compactionProblem = compactionProposalProblem(
        change.settings,
        kind,
        Boolean(identity.protection),
      );
      if (compactionProblem) throw new Error(compactionProblem);
      const problem = settingsProposalProblem(
        change.settings,
        identity,
        this.executions.read(identity.key),
        support,
      );
      if (problem) throw new Error(problem);
    }
    return kind;
  }
  /** Whether watch classifiers can run in `community`: its decision
   * provider can be asked. A view that shows it must subscribe to the whole
   * snapshot, which is replaced on every decisions change. */
  classifier(community: string): ClassifierAvailability {
    return classifierRuns(this.decisions?.status(community));
  }
  /** A new snapshot on every decisions change, so views re-read each
   * community's availability. */
  private updateClassifier() {
    this.state = Object.freeze({ ...this.state });
    this.notify();
  }
  // Bound parent reads so one stuck lookup cannot hold up later mentions.
  private async readParent(agent: Agent, parent: string, signal?: AbortSignal) {
    if (!this.native) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    signal?.throwIfAborted();
    let abort: (() => void) | undefined;
    const [event] = await Promise.race([
      this.native.query(agent, [{ ids: [parent], limit: 1 }]),
      new Promise<never>((_, reject) => {
        if (signal) {
          abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
        }
        timer = setTimeout(
          () => reject(new Error("The parent lookup timed out")),
          PARENT_LOOKUP_MS,
        );
      }),
    ]).finally(() => {
      clearTimeout(timer);
      if (abort) signal?.removeEventListener("abort", abort);
    });
    return event;
  }
  /** The event's surroundings for the classifier, from what the app knows. */
  private async context(
    agent: Agent,
    event: RelayEvent,
  ): Promise<ClassifierContext> {
    const channelId = event.tags.find((tag) => tag[0] === "h")?.[1];
    const channels = this.bindingOf(agent)?.session.channels;
    const summary = channelId
      ? (channels?.list().channels.find((item) => item.id === channelId) ??
        channels?.get?.(channelId))
      : undefined;
    const parent = threadReference(event)?.parentId ?? null;
    const reaction = event.kind === 7 ? reactionTarget(event) : undefined;
    const [found, reacted] = await Promise.all([
      parent ? this.lookup(agent, parent) : undefined,
      reaction ? this.lookup(agent, reaction) : undefined,
    ]);
    const quote = (post: RelayEvent | undefined) =>
      post
        ? {
            author: {
              role:
                post.pubkey === agent.pubkey
                  ? ("self" as const)
                  : post.pubkey === agent.owner
                    ? ("owner" as const)
                    : ("other" as const),
              name: this.displayName(agent, post.pubkey),
            },
            content: excerpt(post.content),
          }
        : null;
    return {
      channel: { name: summary?.name ?? null },
      thread: { is_reply: !!parent, parent: quote(found) },
      // Only a post in the event's own channel, so no other channel leaks in.
      ...(reaction
        ? {
            reacted_to: quote(
              reacted?.tags.find((tag) => tag[0] === "h")?.[1] === channelId
                ? reacted
                : undefined,
            ),
          }
        : {}),
      mentions: mentionFacts(event.tags, agent.pubkey, agent.owner),
    };
  }
  /** One event by id from the agent's relay, or undefined. Bounded:
   * classified events release in order, so a stuck lookup would hold back
   * every later one. */
  private async lookup(
    agent: Agent,
    id: string,
  ): Promise<RelayEvent | undefined> {
    const native = this.native;
    if (!native) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const [found] = await Promise.race([
        native.query(agent, [{ ids: [id], limit: 1 }]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("The event lookup timed out")),
            PARENT_LOOKUP_MS,
          );
        }),
      ]);
      return found;
    } catch {
      // It stays unknown; the classifier still runs.
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }
  private displayName(agent: Agent, pubkey: string) {
    return (
      this.connectionOf(agent)?.session.profiles?.snapshot().get(pubkey)
        ?.name ?? null
    );
  }

  /** Has the provider make the agent, then sets it up. From here on it is
   * kept, unfinished until set up, so a failure never makes a second one. */
  private async provision(
    type: string,
    remote: RemoteAgentType,
    name: string,
    picture: string | undefined,
    config?: unknown,
  ) {
    const binding = this.selectedBinding();
    const community = wssOf(binding.origin);
    const { pubkey, picture: made } = await remote.provision({
      name,
      ...(picture ? { picture } : {}),
      community,
      ...(config !== undefined ? { config } : {}),
      signal: binding.controller.signal,
    });
    if (typeof pubkey !== "string" || !/^[0-9a-f]{64}$/.test(pubkey))
      throw new Error("The provider did not return the agent's key");
    if (
      pubkey === binding.viewer ||
      this.identities.some((identity) => identity.pubkey === pubkey) ||
      [...this.bound.keys()].some((origin) => this.rowOf(origin, pubkey))
    )
      throw new Error("The provider returned a key that is already in use");
    if (
      made !== undefined &&
      (typeof made !== "string" || !recordPicture(made))
    )
      throw new Error("The provider returned an invalid picture");
    await this.writeUnfinished([
      ...this.unfinished.filter((setup) => setup.pubkey !== pubkey),
      {
        pubkey,
        type,
        name,
        relay: community,
        owner: binding.viewer,
        ...(made ? { picture: made } : {}),
        ...(config !== undefined ? { config } : {}),
      },
    ]);
    return this.finish(pubkey);
  }

  finish(pubkey: string) {
    return this.exclusive(pubkey, () => this.setUp(pubkey));
  }
  private async setUp(pubkey: string) {
    const setup = this.unfinished.find((entry) => entry.pubkey === pubkey);
    if (!setup) throw new Error("That agent has no setup to finish");
    const remote = this.types().find(
      (entry) => entry.key === setup.type,
    )?.remote;
    if (!remote) throw new Error("That agent type is not available");
    const origin = originOf(setup.relay);
    const binding = this.bindingOf(setup);
    if (!origin || !binding) throw new Error("Connect to its community first");
    const { signal } = binding.controller;
    const auth = await this.authorize(pubkey, signal);
    if (auth[1] !== setup.owner)
      throw new Error("Sign in as the agent's owner to finish its setup");
    await remote.activate({
      pubkey,
      name: setup.name,
      community: setup.relay,
      auth,
      ...(setup.config !== undefined ? { config: setup.config } : {}),
      signal,
    });
    // Live at its provider, it no longer offers what a failed Delete did.
    this.strand(binding.scope, pubkey);
    const { picture } = setup;
    await this.writeListing(origin, binding, {
      pubkey,
      name: setup.name,
      ...(picture ? { picture } : {}),
      runtime: setup.type,
      prior: this.rowOf(origin, pubkey)?.prior,
    });
    await this.writeUnfinished(
      this.unfinished.filter((entry) => entry !== setup),
    );
    // Only its record makes a hosted agent a choice, so Solo chats can tag it.
    await binding.session.agentChoices.refresh(true, { fresh: true });
    const agent = this.find(pubkey);
    if (!agent) throw new Error("The agent was set up in another community");
    return agent;
  }

  async portable() {
    const native = this.native;
    if (!native) throw new Error("Agents run only in the desktop app");
    const found = await native.portable();
    const own = new Set(
      this.identities
        .filter((identity) => !identity.deleted)
        .map((identity) => identity.pubkey),
    );
    const binding = this.bound.get(this.selectedOrigin() ?? "")?.binding;
    return {
      ...found,
      agents: found.agents.filter((agent) => !own.has(agent.pubkey)),
      here: binding
        ? this.identities
            .filter((identity) => yours(identity, binding))
            .map((identity) => identity.pubkey)
        : [],
    };
  }

  async port(input: PortInput): Promise<Ported> {
    const { type } = input;
    if (input.source !== "shared")
      return this.portIdentity(
        input.source,
        input.pubkey,
        type,
        undefined,
        input.config,
        input.scope,
      );
    const name = input.name.trim();
    if (!name) throw new Error("Name the agent");
    const { picture, instructions } = input;
    // A shared agent has no key to keep; it is a new identity that carries
    // what was shared, as a brought-over one does.
    const agent = await this.add(
      type,
      async (native, destination, owner) => ({
        agent: await native.create(destination, owner, type, name),
        ...(instructions?.trim() ? { carry: { instructions } } : {}),
      }),
      {
        picture,
        ...(input.config !== undefined ? { config: input.config } : {}),
        ...(input.attention
          ? { attention: input.attention, strict: true }
          : {}),
      },
    );
    return { agent, notes: [] };
  }

  /** Takes over an identity an earlier agent system saved. One deleted here
   * whose cleanup already archived it comes back unarchived where the owner
   * can, and otherwise says it is still archived. */
  private async portIdentity(
    source: PortSource,
    pubkey: string,
    type: string,
    given?: Binding,
    config?: unknown,
    scope?: string,
  ): Promise<Ported> {
    const binding = given ?? this.selectedBinding();
    if (scope && binding.scope !== scope)
      throw new Error(
        "The community changed. Reopen this conversation to connect.",
      );
    if (this.reclaiming.has(pubkey))
      throw new Error(
        "This agent is already being connected. Wait for that attempt to finish.",
      );
    let staged: AgentRecord | undefined;
    const notes: string[] = [];
    // Hold the identity before staging: another port must not observe an
    // optimistic store value whose write has not reached disk yet.
    try {
      await this.reclaim(pubkey);
      if (config !== undefined) {
        const kind = this.types().find(
          (entry) => entry.key === type && !entry.remote,
        );
        if (!kind) throw new Error("That agent type is not available");
        if (
          this.identities.some(
            (identity) => identity.pubkey === pubkey && !identity.deleted,
          )
        )
          throw new Error(
            "This agent has already been imported. Open its Settings to configure it.",
          );
        // Save the reviewed choices before installing the identity, so a failed
        // write cannot start an imported agent with unintended model defaults.
        const draft = { ...defaults(pubkey, kind), config };
        const text = recordText(draft);
        const kept = await this.storage.add(recordKey(pubkey), text);
        if (kept !== text)
          throw new Error(
            "This agent already has saved setup. Finish importing it from Agents, then review its Settings.",
          );
        staged = draft;
        this.importDrafts.set(pubkey, { type, record: draft });
      }
      const agent = await this.add(
        type,
        async (native, destination, owner) => {
          const ported = await native.port(
            source,
            pubkey,
            destination,
            owner,
            type,
          );
          if (staged) this.records = { ...this.records, [pubkey]: staged };
          notes.push(...(ported.notes ?? []));
          return ported;
        },
        config === undefined ? {} : { config, strict: true },
        binding,
      );
      this.importDrafts.delete(pubkey);
      await this.unarchiveHere(agent, binding, notes);
      return { agent, notes };
    } catch (error) {
      if (staged) {
        try {
          // Refresh adopts the durable draft if installation persisted before
          // rejecting. Keep it for a later refresh if native listing also fails.
          await this.refresh();
        } catch (recoveryError) {
          console.warn(
            "Imported agent setup recovery did not finish",
            recoveryError,
          );
        }
      }
      throw error;
    } finally {
      this.reclaiming.delete(pubkey);
    }
  }
  /** Unarchives an agent that came into the binding's community, as one
   * deleted or removed there may have been archived, noting what is left. */
  private async unarchiveHere(agent: Agent, binding: Binding, notes: string[]) {
    try {
      const done = await unarchive(binding.session.archives, agent.pubkey);
      this.setArchiveUnchecked(agent.key, false);
      if (!done) notes.push(stillArchived(agent.name));
    } catch (error) {
      console.warn(`Agent ${agent.name} archive state was not checked`, error);
      this.setArchiveUnchecked(agent.key, true);
      this.update();
      this.notify();
      notes.push(
        `Couldn't check whether ${agent.name} is archived in this community. Retry from its settings.`,
      );
    }
  }

  async portTeam({
    id,
    type,
  }: Readonly<{ id: string; type: string }>): Promise<TeamPort> {
    const native = this.native;
    if (!native) throw new Error("Agents run only in the desktop app");
    // Every member and the team land here, whatever is opened meanwhile.
    const binding = this.selectedBinding();
    const origin = this.selectedOrigin();
    const kind = this.types().find((entry) => entry.key === type);
    if (!kind) throw new Error("That agent type is not available");
    if (kind.remote)
      throw new Error("A hosted agent's key stays with its provider");
    const moved = () => this.selectedOrigin() !== origin;
    // As old Buzz has it now, not as the Import tab showed it.
    const found = await native.portable();
    if (moved()) throw new Error("Community changed");
    const old = found.teams.find((team) => team.id === id);
    if (!old) throw new Error("That team is no longer saved there");
    const live = this.liveRows();
    /** Its membership here, else one in another community. */
    const memberOf = (pubkey: string) =>
      live.find(
        (identity) => identity.pubkey === pubkey && yours(identity, binding),
      ) ?? live.find((identity) => identity.pubkey === pubkey);
    const members: string[] = [];
    const imported: Agent[] = [];
    const failed: { name: string; error: string }[] = [];
    const elsewhere: string[] = [];
    const foreign: string[] = [];
    const notes: string[] = [];
    const listed = new Set(found.agents.map((agent) => agent.pubkey));
    // Synced where this community syncs config, so every device imports the
    // same team.
    const home = this.newTeamHome(origin);
    const localId = await importedTeamId(old, binding.scope);
    const teamId = home
      ? await syncedTeamId({
          owner: binding.viewer,
          community: home,
          source: "old-buzz-team",
          sourceId: old.id,
        })
      : localId;
    const labels = publicKeyLabels(old.members.map(({ pubkey }) => pubkey));
    /** Whether an agent already here may be on the team, noting why not. */
    const fits = (here: AgentIdentity, name: string) => {
      if (yours(here, binding)) return true;
      // Its keys are another account's; neither can take it from the other.
      if (!ownedBy(here, binding)) foreign.push(name);
      // A synced team's members are in its home community only.
      else if (home)
        notes.push(`Add ${name} to ${hostOf({ relay: home })} first.`);
      // Kept to its own community's copy of the team, never moved here.
      else elsewhere.push(name);
      return false;
    };
    for (const member of old.members) {
      const name =
        member.name.trim() || (labels.get(member.pubkey) ?? member.pubkey);
      const here = memberOf(member.pubkey);
      if (here) {
        if (fits(here, name)) members.push(member.pubkey);
        continue;
      }
      if (!listed.has(member.pubkey)) {
        failed.push({ name, error: "No longer available in old Buzz" });
        continue;
      }
      // Checked with no wait before the import starts.
      if (moved()) {
        failed.push({ name, error: "Community changed" });
        continue;
      }
      try {
        const ported = await this.portIdentity(
          member.source,
          member.pubkey,
          type,
          binding,
        );
        const { agent } = ported;
        notes.push(...ported.notes);
        imported.push(agent);
        members.push(agent.pubkey);
      } catch (error) {
        failed.push({ name, error: message(error) });
      }
    }
    // Members an earlier import saved are judged as these were; one not
    // here now stays, as nothing shows it belongs to anyone else.
    const judged = new Set(old.members.map(({ pubkey }) => pubkey));
    const saved = this.teamList.find((team) => team.id === localId);
    const kept = (saved?.members ?? []).filter((pubkey) => {
      const here = memberOf(pubkey);
      if (judged.has(pubkey)) return false;
      if (!here) return true;
      return fits(here, here.name || pubkey);
    });
    const result = { imported, failed, elsewhere, foreign, notes };
    // A saved team is rewritten so the members judged out leave it; a new
    // one is made only with members.
    if (!saved && !members.length) return result;
    if (home) {
      try {
        // An existing synced team keeps its name and instructions; a new one
        // takes the local copy's edits over old Buzz's text.
        await this.changeSyncedTeam(
          home,
          {
            id: teamId,
            name: saved?.name ?? old.name,
            instructions: saved?.instructions ?? old.instructions,
            members: [...kept, ...members],
          },
          { adopt: true },
        );
        // Templates follow an earlier import's local copy before it goes.
        if (saved) {
          channelTemplates.replaceTeam(saved.id, teamId);
          await this.writeTeams(this.teamList.filter((team) => team !== saved));
        }
      } catch (error) {
        notes.push(message(error));
        return { ...result, teamError: { name: old.name } };
      }
      const team = this.synced().find((entry) => entry.team.id === teamId);
      return { ...result, ...(team && { team: team.team }) };
    }
    try {
      const team = await this.writeImportedTeam(old, teamId, saved, [
        ...kept,
        ...members,
      ]);
      return { ...result, team };
    } catch (error) {
      console.warn(`Team ${old.name} was not saved`, error);
      return { ...result, teamError: { name: old.name } };
    }
  }

  /** Saves a new identity of `type` in the selected community, or `binding`'s,
   * with the type's default settings, or the `config` it was made with,
   * adopting what a brought-over one carried. */
  private async add(
    type: string,
    save: (
      native: AgentsNative,
      destination: string,
      owner: string,
    ) => Promise<Readonly<{ agent: AgentIdentity; carry?: Carry }>>,
    made: Readonly<{
      config?: unknown;
      picture?: string | undefined;
      attention?: ImportedAttention;
      strict?: true;
    }> = {},
    given?: Binding,
  ) {
    const native = this.native;
    if (!native) throw new Error("Agents run only in the desktop app");
    const binding = given ?? this.selectedBinding();
    const kind = this.types().find((entry) => entry.key === type);
    if (!kind) throw new Error("That agent type is not available");
    if (kind.remote)
      throw new Error("A hosted agent's key stays with its provider");
    const settings = defaults("", kind);
    const { agent: identity, carry } = await save(
      native,
      relayOrigin(binding.origin),
      binding.viewer,
    );
    let record: AgentRecord = { ...settings, pubkey: identity.pubkey };
    try {
      if (made.config !== undefined)
        record = { ...record, config: made.config };
      if (carry && kind.adopt)
        record = { ...record, config: kind.adopt(carry, record.config) };
      // A snapshot's attention is all of the agent's: it replaces the type's.
      if (made.attention) {
        for (const slug of Object.keys(record.attention))
          record = setAttention(record, slug, null);
        for (const [slug, value] of Object.entries(made.attention))
          record = setAttention(record, slug, value);
      }
      await this.change(identity.pubkey, () => record);
    } catch (error) {
      // The agent exists either way; unsaved settings start from the defaults.
      if (made.strict)
        throw new Error(
          "The identity was imported, but its settings could not be saved. Open Agents → Settings to finish setup.",
          { cause: error },
        );
      console.warn(`Agent ${identity.name} settings were not saved`, error);
    }
    // Before the refresh, which publishes its profile with the picture. The
    // agent exists either way; its picture can be set again later.
    let shown: Member = { ...identity, key: identity.pubkey };
    const { picture } = made;
    if (picture)
      await native.setPicture(identity, picture).then(
        () => {
          shown = { ...shown, picture };
        },
        (error: unknown) =>
          console.warn(`Agent ${identity.name} picture was not saved`, error),
      );
    await this.refresh();
    const listed = this.identities.find(
      (member) =>
        !member.deleted &&
        member.pubkey === identity.pubkey &&
        member.relay === identity.relay,
    );
    return this.view(listed ?? shown, record);
  }

  private selectedOrigin() {
    return originOf(this.communities.snapshot().selected ?? "");
  }

  /** The selected community's live binding, where agents are made. */
  private selectedBinding() {
    const selected = this.communities.snapshot().selected;
    const binding = selected
      ? this.bound.get(originOf(selected) ?? "")?.binding
      : undefined;
    if (!binding) throw new Error("Connect to a community first");
    return binding;
  }

  configHistory = (key: AgentKey): ConfigHistory | undefined => {
    const agent = this.liveMember(key);
    const pubkey = pubkeyOf(key);
    const config = agent && this.communityConfigs.get(this.configHome(agent));
    const sides = config?.history(pubkey);
    if (!agent || !config || !sides?.length) return undefined;
    const schema = this.types().find((type) => type.key === agent.type)
      ?.syncedSettings?.schema;
    return {
      read: config.read,
      sides,
      ...(schema && {
        settings: { agentType: agent.type, schema, owner: agent.owner },
      }),
      settingsProblem: this.otherType(agent)
        ? "These settings belong to another harness. Use a client with that harness to change or restore them."
        : undefined,
      revise: async (side, template) => {
        // As a save: a revert can't put this type back over another's.
        const problem = side === "settings" && this.otherType(agent);
        if (problem) return { status: "refused", message: problem };
        return revertOutcome(await config.revise(pubkey, side, template));
      },
    };
  };
  teamHistory = (id: string): ConfigHistory | undefined => {
    const community = this.teamHome(id, undefined);
    const config = community ? this.communityConfigs.get(community) : undefined;
    const side = config?.teamHistory(id);
    if (!config || !side) return undefined;
    return {
      read: config.read,
      sides: [side],
      revise: async (_side, template) => {
        try {
          return revertOutcome(await config.reviseTeam(id, template));
        } catch (error) {
          return { status: "refused", message: message(error) };
        }
      },
    };
  };
  /** A plugin's notes change only through `setNote` and its kin: any other
   * save keeps the agent's current ones. */
  save(
    key: AgentKey,
    change: AgentChange,
    onRevision?: (side: Side, revision: string) => void,
  ) {
    if (!change.config || typeof change.config !== "object")
      return this.saveAs(key, change, onRevision);
    // Its MCP servers change only through `setMcp` too: a save keeps the
    // list the owner published, and drops one they didn't, never signing it.
    const {
      pluginNotes: _,
      mcpServers: __,
      mcpPaused: ___,
      ...config
    } = change.config as {
      pluginNotes?: unknown;
      mcpServers?: unknown;
      mcpPaused?: unknown;
    };
    const live = this.liveAgent(key)?.config as
      | { mcpServers?: unknown; mcpPaused?: unknown }
      | undefined;
    const notes = notesOf(live);
    return this.saveAs(
      key,
      {
        ...change,
        config: {
          ...config,
          ...(notes && { pluginNotes: notes }),
          mcpServers: live?.mcpPaused ? undefined : live?.mcpServers,
        },
      },
      onRevision,
    );
  }
  async setMcp(key: AgentKey, list: McpList) {
    const agent = this.liveAgent(key);
    if (!agent) throw new Error("This agent isn't here");
    this.refuseUnfinishedRemoval(key);
    // A type without synced settings, like Pi, keeps its list on this device.
    const synced = this.types().find(
      (type) => type.key === agent.type,
    )?.syncedSettings;
    // Bound to its config channel too, or the save stays on this device.
    if (
      synced &&
      (!this.communityConfigs.get(this.configHome(agent)) ||
        !isSynced(this.configStore, this.configBinding(agent).settings))
    )
      throw new Error("MCP servers can be set once this agent's config syncs");
    const { mcpPaused: _, ...config } = agent.config as { mcpPaused?: unknown };
    await this.saveAs(key, { config: { ...config, mcpServers: list } });
  }
  currentMcp(key: AgentKey) {
    const agent = this.liveAgent(key);
    return agent ? mcpStatus(agent.config) : undefined;
  }
  /** Why a membership being removed, or one a Delete or Remove left half
   * done, can't be used: it stays stopped, with its config unbound, until the
   * removal finishes or is retried. */
  private unfinishedRemoval(member: Member) {
    if (!member.deleting) return undefined;
    if (this.deleting.has(member.pubkey))
      return `${member.name} is being deleted.`;
    if (this.leaving.has(member.key))
      return `${member.name} is being removed from this community.`;
    return this.liveRows(member.pubkey).some((row) => !row.deleting)
      ? `${member.name}'s Remove from this community didn't finish. Remove it again to finish.`
      : `${member.name}'s Delete didn't finish. Delete it again to finish.`;
  }
  private refuseUnfinishedRemoval(key: AgentKey) {
    const member = this.liveMember(key);
    const unfinished = member && this.unfinishedRemoval(member);
    if (unfinished) throw new Error(unfinished);
  }
  private liveAgent(key: AgentKey) {
    const { agents, running } = this.snapshot();
    return [...agents, ...running].find((item) => item.key === key);
  }
  private async saveAs(
    key: AgentKey,
    change: AgentChange,
    onRevision?: (side: Side, revision: string) => void,
  ) {
    const identity = this.liveMember(key);
    // A hosted agent's key is its pubkey.
    if (!identity)
      return this.exclusive(key, () => this.saveHosted(key, change));
    if (!this.native) throw new Error("No such agent on this device");
    this.refuseUnfinishedRemoval(key);
    const { pubkey } = identity;
    if (change.config !== undefined && runnersOf(this).transitioning(key))
      throw new Error(`${identity.name}'s provider is already changing`);
    const name = change.name?.trim();
    if (name === "") throw new Error("Name the agent");
    // Its config is its home record's, in every community; the rest is this
    // membership's own. Synced sides save to the relay first: an edit that
    // isn't saved there changes nothing here and stays in the editor.
    const home = key === pubkey;
    if (change.config !== undefined)
      await this.saveSynced(
        identity,
        change.config as object,
        change.base,
        onRevision,
      );
    if (!home && change.config !== undefined)
      await this.change(pubkey, (saved) =>
        changed(saved ?? this.settingsOf(identity), { config: change.config }),
      );
    const own = home ? change : { ...change, config: undefined };
    if (
      own.config !== undefined ||
      own.attention ||
      own.watchEnabled ||
      own.attentionEnabled !== undefined
    )
      await this.change(
        key,
        (saved) => changed(saved ?? this.recordOf(identity), own),
        undefined,
        own.attention || own.watchEnabled ? "owner" : undefined,
        true,
      );
    const picture =
      change.picture === undefined ? undefined : change.picture || null;
    const renamed = name !== undefined && name !== identity.name;
    const repictured =
      picture !== undefined && picture !== (identity.picture ?? null);
    if (renamed) await this.native.rename(pubkey, name);
    if (repictured) await this.native.setPicture(identity, picture);
    // Shows the new name or picture and publishes it as the agent's profile.
    if (renamed || repictured) await this.refresh();
  }

  /** Why `identity`'s synced settings can't be revised here: their head
   * names another type. */
  private otherType(identity: AgentIdentity) {
    const settings = this.configBinding(identity).settings;
    const head = settings && this.configStore.state(settings.subject).head;
    const named = head && settingsType(head);
    return named && named !== identity.type
      ? `This agent's settings are for its ${named} type now; change its type here to edit them`
      : undefined;
  }

  /** Saves each synced side an edit changed as the next revision of the head
   * its editor opened; throws unless every one saved. */
  private async saveSynced(
    identity: AgentIdentity,
    config: object,
    base: ConfigBase = this.editorConfig(identity, config)?.base ?? {},
    onRevision?: (side: Side, revision: string) => void,
    only?: Side,
  ) {
    const live = this.communityConfigs.get(this.configHome(identity));
    const binding = this.configBinding(identity);
    const agent = this.configAgent(identity, config);
    const applies = (side: Side) =>
      (!only || side === only) && (side === "instructions" || !!agent.schema);
    this.refuseWhileMoving(identity, applies);
    const edited = SIDES.filter((side) => {
      const subject = binding[side]?.subject;
      return (
        subject &&
        isSynced(this.configStore, binding[side]) &&
        applies(side) &&
        changes(
          side,
          agent,
          config,
          this.configStore.state(subject).head,
          identity.owner,
        )
      );
    });
    if (!edited.length) return;
    const typed = edited.includes("settings") && this.otherType(identity);
    if (typed) throw new Error(typed);
    if (!live) throw new Error("Connect to the community to save");
    // Its editor showed no copy to revise, so the edit can't be based on it.
    const problem = this.editorConfig(identity, config)?.problem;
    if (
      problem &&
      edited.some((side) => {
        const subject = binding[side]?.subject;
        return !!subject && this.configStore.state(subject).state !== "present";
      })
    )
      throw new Error(problem);
    const saved = await live.save(
      agent,
      config,
      only ? { [only]: base[only] } : base,
    );
    for (const side of SIDES) {
      const result = saved[side];
      if (result?.status === "saved") onRevision?.(side, result.head.id);
    }
    const failures = (Object.values(saved) as Saved[]).flatMap((result) =>
      result.status === "saved" ? [] : [saveProblem(result)],
    );
    // Not bound here yet, or not opened by the editor: nothing was sent.
    if (edited.some((side) => !saved[side]))
      failures.push("This agent's config isn't synced here yet; try again");
    if (failures.length) throw new Error(failures.join(" "));
  }
  /** Saved now, an edit would land in the local copy being moved and never
   * be sent, so it stays in its editor until the move is confirmed. */
  private refuseWhileMoving(
    identity: AgentIdentity,
    applies: (side: Side) => boolean = () => true,
  ) {
    const binding = this.configBinding(identity);
    if (
      SIDES.some((side) => applies(side) && binding[side]?.mode === "migrating")
    )
      throw new Error(
        "This agent's config is moving to the community; try again shortly",
      );
  }
  /** A hosted agent's name and picture are its provider's to publish; the app
   * then lists it under them. Its settings are the provider's, not saved here. */
  private async saveHosted(pubkey: string, change: AgentChange) {
    const { agent, remote, origin, binding } = this.hosted(pubkey);
    if (
      change.config !== undefined ||
      change.attention ||
      change.watchEnabled ||
      change.attentionEnabled !== undefined
    )
      throw new Error("A hosted agent's settings save through its provider");
    const name = change.name === undefined ? agent.name : change.name.trim();
    if (!name) throw new Error("Name the agent");
    const picture =
      change.picture === undefined
        ? agent.picture
        : recordPicture(change.picture ?? undefined);
    if (change.picture && !picture)
      throw new Error("A hosted agent's picture is an HTTPS image URL");
    // The provider can replace a picture but not clear one yet; listing the
    // agent without it would hide a picture its profile still shows.
    if (agent.picture && change.picture !== undefined && !change.picture)
      throw new Error(
        "A hosted agent's picture can't be removed yet; choose another picture",
      );
    if (name === agent.name && picture === agent.picture) return;
    await remote.profile({
      pubkey,
      community: agent.relay,
      name,
      ...(picture ? { picture } : {}),
      signal: binding.controller.signal,
    });
    await this.writeListing(origin, binding, {
      pubkey,
      name,
      ...(picture ? { picture } : {}),
      runtime: agent.type,
      prior: this.rowOf(origin, pubkey)?.prior,
    });
  }
  /** Whether the agent's threads in the channel have sessions of their own,
   * apart from its channel-level conversation: only where its type says it
   * runs one session per thread, outside a DM, Solo chat or huddle room (whose
   * text turns harnesses run in the room's one session). Any type that
   * offers session controls gets this; one that does not keeps the channel
   * one conversation. A channel not known here yet is undefined, which the
   * tools also treat as one conversation. */
  private threadsApart(agent: Agent, channelId: string) {
    const type = this.types().find((kind) => kind.key === agent.type);
    if (type?.sessionControls?.scope(agent) !== "thread") return false;
    const summary = this.channelOf(agent, { tags: [["h", channelId]] });
    if (!summary) return undefined;
    return (
      summary.channelType !== "dm" &&
      summary.channelType !== "solo" &&
      !isHuddleRoom(summary.description)
    );
  }
  /** Whether the agent's mention of its owner in this conversation stays
   * quiet for the owner: the owner's session for the agent's community has a
   * plugin's quiet-agent conversation there that keeps mentions quiet, and
   * classes this agent as an agent, so its other messages there are quiet
   * too. A DM never is one. */
  private quietOwnerMentions(agent: Agent, channelId: string, root?: string) {
    const snapshot = this.relay(agent.key)?.snapshot();
    if (
      snapshot?.status !== "ready" ||
      !agent.owner ||
      snapshot.viewer !== agent.owner ||
      !classedAsAgent(
        { signer: pubkeyOf(agent.key) },
        snapshot.session.profiles,
      )
    )
      return undefined;
    const match = snapshot.session.quietAgentMatch(channelId, root);
    if (match?.mentions !== "quiet") return undefined;
    return Object.freeze(match.hint ? { hint: match.hint } : {});
  }
  private sessionPlace(
    agent: Agent,
    type: RegisteredAgentType,
    source: SessionPlace,
  ): SessionPlace {
    const summary = this.channelOf(agent, { tags: [["h", source.channelId]] });
    const scope = type.sessionControls?.scope(agent);
    const isolated = this.sessionAdmissions.routed(
      agent.key,
      agent.type,
      source,
    );
    const whole =
      summary?.channelType === "solo" ||
      summary?.channelType === "dm" ||
      (!isolated && (scope === "channel" || scope === "community"));
    return {
      channelId: source.channelId,
      ...(!isolated && scope === "community" ? { community: true } : {}),
      ...(!whole && source.root
        ? {
            root: source.root,
            ...(isolated ? { isolated: true as const } : {}),
          }
        : {}),
    };
  }
  sessionState(key: AgentKey, place: SessionPlace): SessionState {
    const agent = this.agent(key);
    const type = agent && this.types().find((kind) => kind.key === agent.type);
    if (
      !agent ||
      (agent.protection && type?.protection !== true) ||
      !runnersOf(this).runs(key) ||
      runnersOf(this).transitioning(key)
    )
      return "unavailable";
    const source = this.sessionAdmissions.controlSource(
      key,
      agent.type,
      place,
      place.replyBranch,
      agent.owner,
    );
    if (!source) return "unavailable";
    return (
      type?.sessionControls?.state(
        agent,
        this.sessionPlace(agent, type, source),
      ) ?? "unavailable"
    );
  }
  async session(
    key: AgentKey,
    place: SessionPlace,
    action: SessionControlAction,
  ) {
    // Only the selected community's agent, as its composer shows it.
    const shown = () => this.state.agents.find((agent) => agent.key === key);
    const agent = shown();
    const type = agent && this.types().find((kind) => kind.key === agent.type);
    if (
      !agent ||
      !type?.sessionControls ||
      this.sessionState(key, place) === "unavailable"
    )
      throw new Error(
        "Use session controls in the Buzz app that runs this agent.",
      );
    await runnersOf(this).control(key, async () => {
      const current = shown();
      if (current?.type !== agent.type || !this.types().includes(type))
        throw new Error("The agent's harness changed. Try again.");
      const source = this.sessionAdmissions.controlSource(
        key,
        current.type,
        place,
        place.replyBranch,
        current.owner,
      );
      if (!source) throw new Error("The reply target is unavailable.");
      const actual = this.sessionPlace(current, type, source);
      await type.sessionControls?.run(
        current,
        actual,
        action,
        type.sessionAdmission
          ? (change) =>
              this.sessionAdmissions.reset(key, current.type, actual, change)
          : undefined,
      );
    });
  }

  async assignConversationFolder(
    key: AgentKey,
    place: SessionPlace,
    path: string,
  ) {
    const host = this.ctx.host;
    if (!this.ctx.pluginOwner || !host?.resolveDirectory)
      throw new Error("Only a desktop plugin assigns a conversation folder");
    const { scope, agent, conversation } = this.folderPlace(key, place);
    const type = this.types().find((kind) => kind.key === agent.type);
    if (!type?.conversationFolders)
      throw new Error(
        `${type?.title ?? "This"} agents do not support conversation folders`,
      );
    if (await this.executions.inspect(key))
      throw new Error(
        "Conversation folders are unavailable for agents on an execution target",
      );
    // Harnesses run a DM or Solo chat as one conversation, so a root would
    // name a conversation that never runs. They key a huddle room's
    // conversations differently, so none gets a folder.
    const reads = this.readsOf(key);
    const channel = await reads?.channel(place.channelId);
    if (isHuddleRoom(channel?.about))
      throw new Error("Conversation folders are unavailable in a huddle");
    if (await this.rootInWhole(key, agent.owner, place))
      throw new Error(
        "A DM or Solo chat is one conversation: give its folder without a root",
      );
    // With the calling plugin's own file access, which the host checks.
    const folder = await host.resolveDirectory(path, { create: false });
    // Its session's history stays where it began, so a folder given later
    // would start it over.
    if (!storedFolder(this.storage, scope, key, conversation)) {
      await type.sessions?.ready?.(key, conversation);
      if (
        type.sessions
          ?.list(key)
          .some(
            (session) =>
              !session.community &&
              conversationKey(session.channelId, session.root) === conversation,
          ) ||
        (await type.sessions?.history?.(agent, conversation))
      )
        throw new Error(ALREADY_STARTED);
    }
    return assignFolder(this.storage, scope, key, conversation, folder);
  }
  conversationFolder(key: AgentKey, place: SessionPlace) {
    try {
      const { scope, conversation } = this.folderPlace(key, place);
      return storedFolder(this.storage, scope, key, conversation);
    } catch {
      return undefined;
    }
  }
  async setConversationInstructions(
    key: AgentKey,
    place: SessionPlace,
    text: string,
  ) {
    const plugin = this.ctx.pluginOwner?.id;
    if (!plugin)
      throw new Error("Only a plugin sets conversation instructions");
    if (typeof text !== "string")
      throw new Error("Conversation instructions need text");
    const trimmed = text.trim();
    if (
      new TextEncoder().encode(trimmed).length > CONVERSATION_INSTRUCTIONS_LIMIT
    )
      throw new Error(
        `Conversation instructions are over ${CONVERSATION_INSTRUCTIONS_LIMIT} bytes`,
      );
    const { scope, conversation } = await this.instructionsPlace(key, place);
    await storeInstructions(
      this.storage,
      scope,
      key,
      conversation,
      plugin,
      trimmed,
    );
  }
  async conversationInstructions(key: AgentKey, place: SessionPlace) {
    try {
      const { scope, conversation } = await this.instructionsPlace(key, place);
      return (
        storedInstructions(this.storage, scope, key, conversation)?.text ||
        undefined
      );
    } catch {
      return undefined;
    }
  }
  async setConversationSections(
    key: AgentKey,
    place: SessionPlace,
    sections: Readonly<Record<string, string>>,
  ) {
    const owner = this.ctx.pluginOwner;
    if (!owner) throw new Error("Only a plugin sets conversation sections");
    const checked = checkedSections(sections, owner.agentPromptSections ?? []);
    const { scope, agent, conversation } = await this.instructionsPlace(
      key,
      place,
      "sections",
    );
    const type = this.types().find((kind) => kind.key === agent.type);
    if (!type?.conversationSections)
      throw new Error(
        `${type?.title ?? "This"} agents do not support conversation sections`,
      );
    if (this.communityWide(agent))
      throw new Error(
        "A community session has one prompt for every conversation, so it takes no conversation sections",
      );
    // A save that is still being written claims the conversation too, and a
    // removal frees it only once it is saved.
    const claims = sectionsClaims(this.storage, scope, key, conversation);
    if (
      [...claims].some(
        (plugin) =>
          plugin !== owner.id &&
          // Also while it starts, updates or failed to start: it is still on.
          this.ctx.pluginStatus.on?.(plugin),
      )
    )
      throw new Error("Another plugin manages this conversation");
    await storeSections(
      this.storage,
      scope,
      key,
      conversation,
      owner.id,
      checked,
    );
  }
  async conversationSections(key: AgentKey, place: SessionPlace) {
    const owner = this.ctx.pluginOwner;
    if (!owner) return undefined;
    try {
      const { scope, agent, conversation } = await this.instructionsPlace(
        key,
        place,
        "sections",
      );
      const saved = storedSections(this.storage, scope, key, conversation);
      if (saved?.plugin !== owner.id) return undefined;
      const usable = this.pluginSections(agent, saved);
      const choices = { owner: ownerChoices(this.storage) };
      return Object.fromEntries(
        Object.entries(saved.sections).map(
          ([id, text]): [string, ConversationSection] => {
            // A record can name a section by an ID it had before a rename.
            const current = pluginSection(id)?.id ?? id;
            const reason = agent.protection
              ? "protected"
              : this.communityWide(agent)
                ? "community"
                : replacedBy(current, choices)
                  ? "owner"
                  : current === "working-location" && this.executions.read(key)
                    ? "target"
                    : undefined;
            return [
              id,
              reason
                ? { text, applied: false, reason }
                : { text, applied: current in usable },
            ];
          },
        ),
      );
    } catch {
      return undefined;
    }
  }
  /** Whether the agent's type, as it is now, builds a conversation's
   * sections into its prompt: not while one community session serves every
   * conversation, as a record keyed by one of them would reach the others. */
  private sectionsType(agent: Agent) {
    return (
      !!this.types().find((kind) => kind.key === agent.type)
        ?.conversationSections && !this.communityWide(agent)
    );
  }
  /** Whether the agent runs one session for its whole community. */
  private communityWide(agent: Agent) {
    return (
      this.types()
        .find((kind) => kind.key === agent.type)
        ?.sessionControls?.scope(agent) === "community"
    );
  }
  /** The texts of `saved` that the agent's prompt uses now: only while its
   * plugin is active, for the sections its manifest declares now and for an
   * agent type that supports them. An agent on an execution target gets no
   * Working location text, as no plugin can give its conversations their
   * own folders. */
  private pluginSections(
    agent: Agent,
    saved: NonNullable<ReturnType<typeof storedSections>>,
  ) {
    const declared =
      this.sectionsType(agent) &&
      this.ctx.pluginStatus.promptSections?.(saved.plugin);
    if (!declared) return {};
    const usable = usableSections(saved, declared);
    if (!this.executions.read(agent.key)) return usable;
    const { "working-location": _, ...elsewhere } = usable;
    return elsewhere;
  }
  /** The choices a prompt for the agent is built with now: the owner's and,
   * in the conversation its harness keys as `channelId` and `root`, the
   * texts of the plugin that manages it, as `pluginSections` keeps them. A
   * protected agent gets none of them: its owner is the principal of its
   * policy, and a plugin is not. Nor does a turn outside any conversation. */
  private turnSections(
    agent: Agent,
    channelId?: string,
    root?: string,
  ): SectionChoices {
    const owner = ownerChoices(this.storage);
    const current = this.agent(agent.key) ?? agent;
    // A reconnecting relay keeps its scope, as a turn that starts then keeps
    // its conversation's folder.
    const scope = this.relay(agent.key)?.snapshot().scope;
    const saved =
      channelId && scope && !current.protection && this.sectionsType(current)
        ? storedSections(
            this.storage,
            scope,
            agent.key,
            conversationKey(channelId, root),
          )
        : undefined;
    const sections = saved && this.pluginSections(current, saved);
    return sections && Object.keys(sections).length
      ? { owner, plugin: { id: saved.plugin, sections } }
      : { owner };
  }
  /** Where the owner's local agent keeps a conversation's instructions, or
   * the `what` a plugin gave it, as its folder. A root for a conversation its
   * harness runs whole rejects: no turn would show them. So does a huddle
   * room, whose conversations harnesses key differently. */
  private async instructionsPlace(
    key: AgentKey,
    place: SessionPlace,
    what = "instructions",
  ) {
    const found = this.folderPlace(key, place, "instructions");
    const reads = this.readsOf(key);
    if (isHuddleRoom((await reads?.channel(place.channelId))?.about))
      throw new Error(`Conversation ${what} are unavailable in a huddle`);
    if (
      place.root &&
      (found.conversation === place.channelId ||
        (await this.rootInWhole(key, found.agent.owner, place)))
    )
      throw new Error(
        `This agent runs the channel as one conversation: give its ${what} without a root`,
      );
    return found;
  }
  /** The instructions a plugin gave the agent in the conversation its
   * harness keys as `channelId` and `root`. One removed from that channel
   * keeps none there: its turns say any it was shown no longer apply. */
  private turnConversationInstructions(
    agent: Agent,
    channelId: string,
    root?: string,
  ) {
    const scope = this.readsOf(agent.key)?.scope;
    const saved =
      scope &&
      storedInstructions(
        this.storage,
        scope,
        agent.key,
        conversationKey(channelId, root),
      );
    if (!saved) return undefined;
    return this.member(agent, { tags: [["h", channelId]] }) === false
      ? { ...saved, text: "" }
      : saved;
  }
  /** The team sections the agent's turns get. */
  private teamSections(key: AgentKey) {
    const member = this.liveMember(key);
    const origin = member && originOf(member.relay);
    // Only teammates in the same community, where it can reach them.
    return member && origin
      ? teamPrompt(this.allTeams(), this.teammates(origin), member.pubkey)
      : "";
  }
  /** Whether the caller may read agents' instruction blocks: a plugin whose
   * manifest declares `host.agentInstructionReads`, on the owner the runtime
   * issued it. A scope without an owner is refused too, since any plugin can
   * extend its context to drop its own; no host code reads these. A handle
   * kept after its plugin stopped or reloaded reads nothing. */
  private readsInstructions() {
    const owner = this.ctx.pluginOwner;
    return (
      isIssuedOwner(owner) &&
      owner?.agentInstructionReads === true &&
      pluginCallerLive(this.ctx)
    );
  }
  private refuseInstructionReads() {
    if (!this.readsInstructions())
      throw new Error(
        "Declare host.agentInstructionReads in the plugin manifest to read agent instructions",
      );
  }
  readonly instructionReads = true as const;
  async instructionBlocks(
    pubkey: string,
    place: Readonly<{ channelId: string; root?: string }>,
  ): Promise<AgentInstructionBlocks | undefined> {
    this.refuseInstructionReads();
    const sources = this.instructionSources(pubkey, {
      channelId: place.channelId,
      ...(place.root && { root: place.root }),
    });
    if (!sources) return undefined;
    if (sources === "remote") return { place: "elsewhere" };
    const ctx = this.ctx;
    const read = await readInstructionBlocks(sources);
    // A plugin that stopped while the Canvas and memory were read gets none.
    if (!pluginCallerLive(ctx)) return undefined;
    const status = this.ctx.pluginStatus as Context["pluginStatus"] | undefined;
    const plugin = (id: string) => ({ id, name: status?.name?.(id) ?? id });
    const managing = read.base.plugin;
    return {
      place: "here",
      blocks: read.blocks.map(
        (block): AgentInstructionBlock =>
          block.kind === "plugin" || block.kind === "conversation"
            ? { ...block, plugin: plugin(block.plugin) }
            : block,
      ),
      solo: read.solo,
      canvasKnown: read.canvasKnown,
      memory: read.memory,
      base: {
        owner: read.base.owner,
        ...(managing && {
          plugin: { ...plugin(managing.id), sections: managing.sections },
        }),
        text: read.composeBase(),
      },
    };
  }
  subscribeInstructions(listener: () => void) {
    this.refuseInstructionReads();
    const ctx = this.ctx;
    const status = ctx.pluginStatus as Context["pluginStatus"] | undefined;
    // A plugin's failure must not fail the change that notified it, such as
    // a team save or another plugin starting.
    const notify = () => {
      if (!pluginCallerLive(ctx)) return;
      try {
        listener();
      } catch (error) {
        console.error("Agent instructions listener failed", error);
      }
    };
    // Plugin instructions change with plugin activation, not agent state.
    // The plugin's scope ends both when the plugin stops.
    const stop = ctx.effect(() => {
      const stopAgents = this.subscribe(notify);
      const stopPlugins = status?.subscribe(notify);
      return () => {
        stopAgents();
        stopPlugins?.();
      };
    });
    return () => void stop();
  }
  /** Internal, the reader behind `instructionBlocks`: what the owner's agent
   * `pubkey` reads to build its next turn in `place`, read from the sources
   * its harness reads. "remote" when it runs elsewhere, where its prompt is
   * put together; undefined when it is not the owner's agent, is not ready
   * here, or the caller lacks `host.agentInstructionReads`. Plugins read
   * `instructionBlocks` instead. */
  instructionSources(
    pubkey: string,
    place: SessionPlace,
  ): InstructionSources | "remote" | undefined {
    if (!this.readsInstructions()) return undefined;
    const listed = this.find(pubkey);
    if (!listed) return undefined;
    // Hosted and elsewhere agents build their turns where they run.
    if (listed.place !== "here") return "remote";
    const agent = this.ready(listed.key);
    const type = agent && this.types().find((kind) => kind.key === agent.type);
    if (!agent || !type) return undefined;
    if (type.remote) return "remote";
    const reads = this.conversationReads(agent.key);
    const channelType = reads?.channelLabel(place.channelId)?.channelType;
    const solo = channelType === "solo";
    const scope = type.sessionControls?.scope(agent) ?? "thread";
    // Harnesses run a DM, a Solo chat and a channel- or community-scoped
    // agent's channel as one session. A channel's top-level message starts
    // a thread that has nothing of its own yet.
    const whole = solo || channelType === "dm" || scope !== "thread";
    const root = whole ? undefined : place.root;
    const fresh = !whole && !root;
    // A community session's base has only the owner's choices, as its
    // launch reads them for "@community".
    const sections =
      fresh || scope === "community"
        ? this.turnSections(agent)
        : this.turnSections(agent, place.channelId, root);
    // Conversation instructions are kept per thread unless the channel is
    // one conversation, and a community agent's turns read its thread's.
    const noteRoot =
      solo || channelType === "dm" || scope === "channel"
        ? undefined
        : place.root;
    const noted =
      scope === "community"
        ? !!place.root || solo || channelType === "dm"
        : !fresh;
    const conversation = { channelId: place.channelId, ...(root && { root }) };
    const started = this.resolve(
      agent,
      (this.records[agent.pubkey] ?? agent).config,
    );
    const carried = started.ok ? type.carry?.(started.config) : undefined;
    // A community session works in the agent's workspace, never a
    // conversation's folder.
    const folder =
      fresh || scope === "community"
        ? undefined
        : this.conversationFolder(agent.key, conversation);
    const canvas = reads?.canvas?.bind(reads);
    return {
      member: agent.key,
      plugins: this.turnInstructions(agent),
      conversation: noted
        ? this.turnConversationInstructions(agent, place.channelId, noteRoot)
        : undefined,
      instructions: carried?.instructions ?? "",
      team: this.teamSections(agent.key),
      teams: this.allTeams()
        .filter((team) => team.members.includes(agent.pubkey))
        .map(({ id, name }) => ({ id, name })),
      sections,
      facts: {
        scope,
        place: placeOf(
          whole ? place.channelId : `${place.channelId}/${root ?? "new"}`,
        ),
        // A conversation with its own folder starts there, and its base
        // names the agent's workspace, here as its settings spell it.
        ...(folder && carried?.workspace
          ? { ownFolder: carried.workspace }
          : {}),
      },
      solo,
      elsewhere: worksElsewhere(folder, sections),
      ...(solo && canvas
        ? { canvas: () => canvas(place.channelId, agent.owner) }
        : {}),
      // The copy its turns start from: the host's, read once when none is kept.
      memory: () => this.core(agent.key),
    };
  }
  /** Whether `place` has a root in a DM or Solo chat. Harnesses run each as
   * one conversation, so the root would name one that never runs. */
  private async rootInWhole(key: AgentKey, owner: string, place: SessionPlace) {
    if (!place.root) return false;
    const reads = this.readsOf(key);
    return !!(
      (await reads?.channel(place.channelId))?.dm ||
      (await reads?.soloChat(
        owner,
        place.channelId,
        new AbortController().signal,
      ))
    );
  }
  /** Where the owner's local agent keeps a conversation's folder: keyed as
   * its harness keys the conversation's session. */
  private folderPlace(
    key: AgentKey,
    place: SessionPlace,
    purpose: "folder" | "instructions" = "folder",
  ) {
    const agent = this.agent(key);
    const type = agent && this.types().find((kind) => kind.key === agent.type);
    if (!agent || !this.liveMember(key) || type?.remote)
      throw new Error("No such local agent on this device");
    const scope = this.readsOf(key)?.scope;
    if (!scope) throw new Error("The agent's community is not connected");
    const session = type?.sessionControls?.scope(agent);
    if (purpose === "folder" && session === "community")
      throw new Error(
        "A community session uses the agent workspace, not a conversation folder",
      );
    const channel = session === "channel";
    return {
      scope,
      agent,
      conversation: conversationKey(
        place.channelId,
        channel ? undefined : place.root,
      ),
    };
  }

  /** Whether the owner can stop a hosted agent's turn: its provider can. A
   * hosted agent's key is its pubkey. */
  interruptible(
    pubkey: AgentKey,
    conversation?: RelaySession["agentActivity"],
    channelLevel?: string,
  ) {
    if (channelLevel !== undefined) {
      const binding = this.remoteStop(pubkey, conversation);
      const channels = binding?.session.channels;
      const summary =
        channels?.list().channels.find((item) => item.id === channelLevel) ??
        channels?.get?.(channelLevel);
      return summary?.channelType === "dm";
    }
    const agent = this.state.agents.find(
      (entry) =>
        entry.pubkey === pubkey &&
        entry.place === "hosted" &&
        !entry.unfinished,
    );
    return (
      !!this.types().find((entry) => entry.key === agent?.type)?.remote
        ?.interrupt || !!this.remoteStop(pubkey, conversation)
    );
  }
  /** The live session through which the owner can ask the device running
   * `pubkey` to stop it: the conversation's own, when it sends control
   * frames and the agent is the owner's there, listed elsewhere in its
   * community or proven by its telemetry. Never for an agent here or hosted,
   * which stop their own way. */
  private remoteStop(
    pubkey: string,
    conversation: RelaySession["agentActivity"] | undefined,
  ) {
    if (!conversation) return undefined;
    const listed = this.state.agents.filter((entry) => entry.pubkey === pubkey);
    if (listed.some((entry) => entry.place !== "elsewhere")) return undefined;
    const viewer = this.communities.snapshot().viewer;
    const binding = [...this.bound.values()].find(
      (entry) => entry.binding?.session.agentActivity === conversation,
    )?.binding;
    if (!binding?.session.agentControl || binding.viewer !== viewer)
      return undefined;
    const owned = listed.some(
      (entry) =>
        entry.owner === viewer &&
        !entry.unfinished &&
        this.bindingOf(entry) === binding,
    );
    return owned || conversation.reports(pubkey) ? binding : undefined;
  }
  hostedInstructions(pubkey: AgentKey): HostedInstructions | undefined {
    const agent = this.state.agents.find(
      (entry) => entry.pubkey === pubkey && entry.place === "hosted",
    );
    const provider = this.types().find((entry) => entry.key === agent?.type)
      ?.remote?.instructions;
    if (!provider) return undefined;
    const call = (signal?: AbortSignal) => {
      const { agent, binding } = this.hosted(pubkey);
      return {
        pubkey,
        community: agent.relay,
        signal: signal
          ? AbortSignal.any([signal, binding.controller.signal])
          : binding.controller.signal,
      };
    };
    return {
      get: (signal) => provider.get(call(signal)),
      async set(instructions, base, signal) {
        // No provider offers compare-and-swap, so read again just before
        // replacing. An edit saved between this read and the write can still
        // be lost; one saved before the owner acted cannot.
        if ((await provider.get(call(signal))) !== base)
          throw new Error(HOSTED_INSTRUCTIONS_CHANGED);
        await provider.set({ ...call(signal), instructions });
      },
    };
  }
  hostedAttention(pubkey: AgentKey): HostedAttentionRead | undefined {
    const target = this.attentionTarget(pubkey);
    const session = target && attentionSession(target.provider);
    if (!target || session === undefined) return undefined;
    const { agent, provider, binding } = target;
    // Whether the agent, its provider and session, and its community's
    // connection are still the ones this handle was made for.
    const current = () => {
      const now = this.attentionTarget(pubkey);
      return (
        now?.provider === provider &&
        now.binding === binding &&
        now.agent.relay === agent.relay &&
        now.agent.type === agent.type &&
        attentionSession(provider) === session
      );
    };
    const stale = () =>
      new DOMException(
        "The agent's attention is no longer current",
        "AbortError",
      );
    return {
      key: JSON.stringify([session, agent.type, agent.key, agent.relay]),
      read: async (signal) => {
        if (!current()) throw stale();
        let read: HostedAttention;
        try {
          read = await provider.read({
            pubkey: agent.pubkey,
            community: agent.relay,
            signal: signal
              ? AbortSignal.any([signal, binding.controller.signal])
              : binding.controller.signal,
          });
        } catch (error) {
          throw current() ? error : stale();
        }
        if (!current()) throw stale();
        return read;
      },
    };
  }
  /** Stops the hosted agent's turn in `place`; false when none was running. */
  async interrupt(
    pubkey: AgentKey,
    place: Readonly<{ channelId: string; threadRootId: string | null }>,
    conversation?: RelaySession["agentActivity"],
  ) {
    const elsewhere = this.remoteStop(pubkey, conversation);
    if (elsewhere) return this.interruptElsewhere(pubkey, elsewhere, place);
    const { agent, remote, binding } = this.hosted(pubkey);
    const { channelId, threadRootId } = place;
    if (!remote.interrupt || threadRootId === null)
      throw new Error("This agent can't be stopped here");
    return remote.interrupt({
      pubkey,
      community: agent.relay,
      channelId,
      threadRootId,
      signal: binding.controller.signal,
    });
  }

  /** Asks the device running the owner's agent to stop its turn in `place`.
   * A DM is one conversation on every host, so it names no thread. Anywhere
   * else a stop with no thread would reach the agent's turns in every
   * thread, so a top-level turn there isn't stopped. A Solo
   * chat keeps its thread: a host may run its threads as separate sessions,
   * and maps the thread to its one conversation when it doesn't. */
  private async interruptElsewhere(
    pubkey: string,
    binding: Binding,
    place: Readonly<{ channelId: string; threadRootId: string | null }>,
  ) {
    const control = binding.session.agentControl;
    if (!control) throw new Error("This agent can't be stopped here");
    const { signal } = binding.controller;
    const relay = this.bound.get(binding.origin)?.relay;
    const { channelId, threadRootId: root } = place;
    const dm = !!(await ownerReads(relay, pubkey)?.channel(channelId))?.dm;
    if (root === null && !dm)
      throw new Error("This agent can't be stopped here");
    const name =
      this.state.agents.find((entry) => entry.pubkey === pubkey)?.name ??
      binding.session.profiles.snapshot().get(pubkey)?.name ??
      "The agent";
    let status: CancelTurnStatus;
    try {
      status = await control.cancelTurn(
        pubkey,
        root === null || dm ? { channelId } : { channelId, threadRootId: root },
        signal,
      );
    } catch (error) {
      if (error instanceof ControlUnanswered)
        throw new Error(
          `${name} didn't respond. Its device may be offline or need an update.`,
        );
      throw error;
    }
    if (status === "ambiguous_target")
      throw new Error(
        "Its device runs a version too old to stop one thread. Update it there.",
      );
    return status === "sent";
  }

  /** A hosted agent shown now, its provider, and its community's live session. */
  private hosted(pubkey: string) {
    const { agent, remote, origin, binding } = this.hostedListing(pubkey);
    if (agent.unfinished) throw new Error("Finish the agent's setup first");
    if (!remote) throw new Error("No such agent on this device");
    return { agent, remote, origin, binding };
  }
  /** A set-up hosted agent shown now, with its attention provider and community session. */
  private attentionTarget(pubkey: string) {
    const agent = this.state.agents.find(
      (entry) => entry.pubkey === pubkey && entry.place === "hosted",
    );
    const provider = this.types().find((entry) => entry.key === agent?.type)
      ?.remote?.attention;
    const binding = agent && this.bindingOf(agent);
    return agent && !agent.unfinished && provider && binding
      ? { agent, provider, binding }
      : undefined;
  }
  /** A hosted agent shown now, finished or not, and its provider when its
   * type is installed: an unfinished setup's may not be. */
  private hostedListing(pubkey: string) {
    const agent = this.state.agents.find(
      (entry) => entry.pubkey === pubkey && entry.place === "hosted",
    );
    const origin = agent && originOf(agent.relay);
    const binding = agent && this.bindingOf(agent);
    if (!agent || !origin || !binding)
      throw new Error("No such agent on this device");
    const remote = this.types().find(
      (entry) => entry.key === agent.type,
    )?.remote;
    return { agent, remote, origin, binding };
  }
  private strand(scope: string, pubkey: string, error?: string) {
    const stranded = this.stranded.get(scope) ?? new Map<string, string>();
    if (error) stranded.set(pubkey, error);
    else if (!stranded.delete(pubkey)) return;
    if (stranded.size) this.stranded.set(scope, stranded);
    else this.stranded.delete(scope);
    this.update();
  }

  async retype(
    key: AgentKey,
    type: string,
    change?: Readonly<{ config: unknown }>,
    base?: ConfigBase,
    onRevision?: (side: Side, revision: string) => void,
  ) {
    return this.changeType(
      key,
      type,
      ({ adopted }) => (change ? change.config : adopted),
      { reviewed: change, base, onRevision, interrupts: true },
    );
  }
  /** `retype`, with the new type's config from the plan made inside the
   * change; `configure` may throw to leave the type as it is. A reviewed
   * change saves against the `base` its editor opened. With `interrupts` it
   * stops the agent's working turns instead of waiting for them, once the
   * change holds the agent and its `base` is still current. */
  private async changeType(
    key: AgentKey,
    type: string,
    configure: (plan: RetypePlan) => unknown,
    {
      reviewed,
      base,
      onRevision,
      interrupts = false,
    }: Readonly<{
      reviewed?: Readonly<{ config: unknown }> | undefined;
      interrupts?: boolean;
      base?: ConfigBase | undefined;
      onRevision?: ((side: Side, revision: string) => void) | undefined;
    }> = {},
  ) {
    const identity = this.liveMember(key);
    if (!this.native || !identity)
      throw new Error("No such agent on this device");
    this.refuseUnfinishedRemoval(key);
    const kinds = new Map(this.types().map((kind) => [kind.key, kind]));
    const kind = kinds.get(type);
    if (!kind) throw new Error("That agent type is not available");
    if (kind.remote)
      throw new Error("A hosted provider cannot take over a local agent key");
    await this.checkExecutionType(identity.pubkey, type);
    if (type === identity.type) return [];
    this.refuseWhileMoving(identity);
    const destination = { ...identity, type };
    const draft =
      reviewed && base
        ? this.configAgent(destination, reviewed.config as object)
        : undefined;
    const retyped = async (retire: () => Promise<void>) => {
      // Its home can move its settings in while custody is claimed.
      if (interrupts) {
        if (base && "instructions" in base)
          this.refuseStaleInstructions(identity, base.instructions ?? null);
        this.typePublication(identity, type, base, draft);
      } else {
        await retire();
      }
      this.refuseWhileMoving(identity);
      const plan = this.retypePlan(identity, kinds.get(identity.type), kind);
      const config = configure(plan);
      if (base && reviewed && "instructions" in base)
        await this.saveSynced(
          identity,
          config as object,
          base,
          onRevision,
          "instructions",
        );
      // Its other devices take the type its synced settings name.
      const accepted = await this.publishType(
        identity,
        draft ?? this.configAgent(destination, config as object),
        base,
        onRevision,
        draft !== undefined,
      );
      if (interrupts) {
        runnersOf(this).stopTurns(key);
        await retire();
        if (accepted)
          this.typePublication(
            identity,
            type,
            { settings: accepted.id },
            draft,
          );
      }
      await this.applyType(identity, type, config);
      return plan.preview.dropped;
    };
    return runnersOf(this).retype(
      key,
      identity.name,
      () => this.typeChange(identity, retyped),
      interrupts,
    );
  }
  /** Runs a change of `identity`'s type once its home's attach in flight
   * settles, with no attach of it anywhere until the change ends. */
  private async typeChange<T>(
    identity: AgentIdentity,
    change: (retire: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    const { pubkey } = identity;
    if (this.retyping.has(pubkey))
      throw new Error(`${identity.name}'s provider is already changing`);
    this.retyping.add(pubkey);
    try {
      const home = this.communityConfigs.get(this.configHome(identity));
      const changeExclusively = async () => {
        const previous = this.types().find(
          (type) => type.key === identity.type,
        );
        if (identity.protection && !previous?.retire)
          throw new Error(
            "The protected runtime cannot safely change its type",
          );
        return change(async () => {
          for (const member of this.identities)
            if (member.pubkey === pubkey && !member.deleted)
              await previous?.retire?.(member.key);
        });
      };
      return await (home
        ? home.exclusive(pubkey, changeExclusively)
        : changeExclusively());
    } finally {
      this.retyping.delete(pubkey);
      // Attaches it with the type it has now.
      this.update();
    }
  }
  /** Refuses a change reviewed against the synced instructions `revision`
   * once they have a newer head here. */
  private refuseStaleInstructions(
    identity: AgentIdentity,
    revision: string | null,
  ) {
    const bound = this.configBinding(identity).instructions;
    if (!bound || !isSynced(this.configStore, bound)) return;
    if ((this.configStore.state(bound.subject).head?.id ?? null) !== revision)
      throw new Error(
        "The agent’s instructions changed while changing harnesses.",
      );
  }
  /** The synced settings head and, if it needs a write, the home community
   * that publishes it. A harness without synced settings returns neither. */
  private typePublication(
    identity: AgentIdentity,
    type: string,
    base?: ConfigBase,
    draft?: ConfigAgent,
  ) {
    const settings = this.configBinding(identity).settings;
    if (!settings || !isSynced(this.configStore, settings)) return undefined;
    const head = this.configStore.state(settings.subject).head;
    if (base && (head?.id ?? null) !== (base.settings ?? null))
      throw new Error("The agent’s settings changed while changing harnesses.");
    if (
      head &&
      settingsType(head) === type &&
      (!draft ||
        !changes("settings", draft, draft.config, head, identity.owner))
    )
      return { head };
    const live = this.communityConfigs.get(this.configHome(identity));
    if (!live) throw new Error("Connect to the community to change its type");
    return { head, live };
  }
  /** Publishes the destination settings when the type or reviewed draft changed. */
  private async publishType(
    identity: AgentIdentity,
    destination: ConfigAgent,
    base?: ConfigBase,
    onRevision?: (side: Side, revision: string) => void,
    reviewed = false,
  ) {
    await this.checkExecutionType(identity.pubkey, destination.type);
    const publication = this.typePublication(
      identity,
      destination.type,
      base,
      reviewed ? destination : undefined,
    );
    if (!publication) return;
    const { head, live } = publication;
    if (!live) return head;
    const saved = await live.save(destination, destination.config, {
      settings: head?.id ?? null,
    });
    const result = saved.settings;
    if (result?.status !== "saved")
      throw new Error(
        result
          ? saveProblem(result)
          : "This agent's config isn't synced here yet; try again",
      );
    onRevision?.("settings", result.head.id);
    return result.head;
  }
  /** Makes the agent `type` here with `config`, as its type's change saves. */
  private async applyType(
    identity: AgentIdentity,
    type: string,
    config: unknown,
  ) {
    await this.checkExecutionType(identity.pubkey, type);
    const native = this.native;
    if (!native) throw new Error("No such agent on this device");
    const { pubkey } = identity;
    await native.setType(pubkey, type);
    try {
      await this.change(
        pubkey,
        (saved) => ({ ...(saved ?? this.settingsOf(identity)), config }),
        // Shown with its new type, only once its config is saved.
        () => {
          this.identities = this.identities.map((saved) =>
            saved.pubkey === pubkey ? { ...saved, type } : saved,
          );
        },
      );
    } catch (error) {
      try {
        await native.setType(pubkey, identity.type);
      } catch (rollback) {
        throw new AggregateError(
          [error, rollback],
          `Could not save or restore ${identity.name}'s provider`,
        );
      }
      throw error;
    }
    await this.refresh();
  }
  /** Another device changed the agent's type: its synced settings name the
   * new one, which this device takes too when it has it. So does the device
   * that saved them when its own change failed after. Each head is tried
   * once, and once more after a run of the agent ends (`retakeType`); a type
   * this device doesn't have shows as its start's problem, and its settings
   * can't be saved here meanwhile. */
  private followType(identity: Member) {
    const settings = this.configBinding(identity).settings;
    if (settings?.mode !== "synced") return;
    const head = this.configStore.state(settings.subject).head;
    const type = head && settingsType(head);
    if (
      !head ||
      !type ||
      type === identity.type ||
      this.followedType.get(identity.pubkey) === head.id ||
      runnersOf(this).transitioning(identity.key) ||
      // The change running now calls `update` as it ends.
      this.retyping.has(identity.pubkey)
    )
      return;
    const kind = this.types().find((candidate) => candidate.key === type);
    if (!kind || kind.remote) return;
    this.followedType.set(identity.pubkey, head.id);
    const failed = (error: unknown) =>
      console.warn(`Agent ${identity.name} didn't take its new type`, error);
    let plan: ReturnType<AgentsService["retypePlan"]>;
    try {
      plan = this.retypePlan(
        identity,
        this.types().find((candidate) => candidate.key === identity.type),
        kind,
      );
    } catch (error) {
      failed(error);
      return;
    }
    const exclusive = () =>
      this.typeChange(identity, async (retire) => {
        await retire();
        await this.applyType(identity, type, plan.adopted);
      });
    // The copy that runs it holds its runners while its type changes.
    void (
      runnersOf(this).runs(identity.key)
        ? runnersOf(this).retype(identity.key, identity.name, exclusive)
        : exclusive()
    ).catch(failed);
  }

  /** A run of the agent ended: a type it couldn't take, as while it was
   * answering, is tried once more. */
  private retakeType(key: AgentKey) {
    // Its home membership follows its type for every community.
    const identity = this.liveMember(pubkeyOf(key));
    if (identity && this.followedType.delete(identity.pubkey))
      this.followType(identity);
    if (identity) this.followRecommendedHarness(identity);
  }

  /** An agent on Automatic that this copy runs moves, once per launch, to the
   * harness of the first recommended candidate ready on this computer, up or
   * down the list, by the same change as a harness picked in Identity, and
   * stays on Automatic; not while a check ahead of that one didn't answer. It
   * waits while it is answering or its settings or type are changing, and
   * stays put when the change would drop or reset a setting of its own. */
  private followRecommendedHarness(identity: Member) {
    const { key, pubkey } = identity;
    if (
      key !== pubkey ||
      identity.deleting ||
      this.harnessChecked.has(pubkey) ||
      // Only the copy that holds the agent changes it, so two never do.
      !runnersOf(this).runs(key) ||
      runnersOf(this).transitioning(key) ||
      runnersOf(this).answering(key) ||
      this.retyping.has(pubkey) ||
      // Every harness plugin is registered, and a bundled one has given
      // this launch's setup, before the pick.
      !(this.ctx.pluginStatus.settled?.() ?? true) ||
      !recommendationFinal()
    )
      return;
    const source = this.types().find((type) => type.key === identity.type);
    // Nothing to follow: a build that recommends nothing.
    if (!source?.recommends || source.remote || !recommendedCandidates().length)
      return;
    const saved = this.settingsOf(identity);
    const editor = this.editorConfig(identity, saved.config as object);
    // Wait for its synced settings, and for a type they name to be taken.
    if (editor?.problem) return;
    const binding = this.configBinding(identity).settings;
    const head =
      binding?.mode === "synced"
        ? this.configStore.state(binding.subject).head
        : undefined;
    const named = head && settingsType(head);
    if (named && named !== identity.type) return;
    // Nor while its settings move to the community or wait for it to connect,
    // which would fail the change after it stopped the agent's sessions.
    try {
      this.refuseWhileMoving(identity);
    } catch {
      return;
    }
    if (
      binding &&
      isSynced(this.configStore, binding) &&
      !this.communityConfigs.get(this.configHome(identity))
    )
      return;
    const members = this.identities.filter(
      (member) => member.pubkey === pubkey && !member.deleted,
    );
    // Turns the app left working at its last quit resume on its harness.
    if (
      members.some(
        (member) =>
          Object.keys(runnersOf(this).interruptedTurns(member.key)).length > 0,
      )
    )
      return;
    this.harnessChecked.add(pubkey);
    if (
      !onRecommended(editor?.config ?? saved.config) ||
      // A plugin execution target runs it elsewhere, not on this computer.
      members.some((member) => this.executions.read(member.key))
    )
      return;
    if (!this.harnessPick) {
      const pick = pickRecommendedSurely(this.types());
      this.harnessPick = pick;
      void pick.then(
        (found) => {
          if (this.harnessPick === pick) this.harnessPick = undefined;
          if (found !== "unsure" || this.harnessUnsureLogged) return;
          this.harnessUnsureLogged = true;
          console.info(
            "Agents on Automatic keep their harness this launch: a recommended harness's check didn't answer",
          );
        },
        () => {
          if (this.harnessPick === pick) this.harnessPick = undefined;
        },
      );
    }
    const from = identity.type;
    /** Why `kind` can't take the agent over as planned, if it can't. */
    const refusal = (
      kind: RegisteredAgentType,
      { record, adopted, preview }: RetypePlan,
    ) => {
      // Taken off Automatic, by an edit here or another device's, meanwhile.
      if (!onRecommended(record.config)) return "it left Automatic";
      // Nor once a plugin execution target is bound to it meanwhile.
      if (
        this.identities.some(
          (member) =>
            member.pubkey === pubkey &&
            !member.deleted &&
            this.executions.read(member.key),
        )
      )
        return "it runs on an execution target now";
      const agent = this.agent(key);
      if (!agent) return "it isn't loaded here";
      if (
        preview.dropped.length ||
        preview.settings.length ||
        source.sessionControls?.scope({ ...agent, config: record.config }) !==
          kind.sessionControls?.scope({
            ...agent,
            type: kind.key,
            config: adopted,
          })
      )
        return "moving would reset a setting of its own";
      return undefined;
    };
    void this.harnessPick
      .then(async (pick) => {
        const now = this.liveMember(key);
        // Unsure which candidate is first: next launch asks again.
        const kind = pick === "unsure" ? undefined : pick?.type;
        if (
          !now ||
          now.deleting ||
          !kind ||
          kind.key === now.type ||
          now.type !== from ||
          (now.protection && !kind.protection)
        )
          return;
        // Checked before the change, which retires its sessions first, and
        // again inside it.
        const reason = refusal(kind, this.retypePlan(now, source, kind));
        if (reason)
          return console.info(
            `An agent on Automatic kept its harness: ${reason}`,
          );
        await this.changeType(key, kind.key, (plan) => {
          const late = refusal(kind, plan);
          if (late) throw new Error(late);
          return withRecommended(plan.adopted as object);
        });
        console.info(
          `An agent on Automatic moved from ${from} to ${kind.key}, the recommended harness ready here`,
        );
      })
      .catch(() => {
        // One that started answering meanwhile is tried again when it's done.
        if (runnersOf(this).answering(key)) this.harnessChecked.delete(pubkey);
        // Its errors can name the agent; this line names nothing.
        console.warn("An agent on Automatic kept its harness this launch");
      });
  }

  previewRetype(key: AgentKey, type: string): RetypePreview {
    const identity = this.liveMember(key);
    if (!this.native || !identity)
      throw new Error("No such agent on this device");
    const kinds = new Map(this.types().map((kind) => [kind.key, kind]));
    const kind = kinds.get(type);
    if (!kind) throw new Error("That agent type is not available");
    if (kind.remote)
      throw new Error("A hosted provider cannot take over a local agent key");
    if (type === identity.type)
      return {
        config: this.settingsOf(identity).config,
        moved: [],
        dropped: [],
        settings: [],
      };
    return this.retypePlan(identity, kinds.get(identity.type), kind).preview;
  }

  async remove(key: AgentKey): Promise<void> {
    const pubkey = pubkeyOf(key);
    if (!this.identities.some((identity) => identity.pubkey === pubkey))
      return this.removeHosted(pubkey);
    const running = this.deleting.get(pubkey);
    if (running) return running;
    const work = this.removeLocal(pubkey).finally(() =>
      this.deleting.delete(pubkey),
    );
    this.deleting.set(pubkey, work);
    return work;
  }
  /** Keeps its key until each community it is in confirms it left every
   * channel and was archived, so nothing can import it back meanwhile, here
   * or in another copy of the app. The owner signs each step, except that
   * the agent leaves by itself a channel its owner isn't in. */
  private async removeLocal(pubkey: string) {
    const native = this.native;
    if (!native) throw new Error("Agents run only in the desktop app");
    const identity = this.liveRows(pubkey)[0];
    if (!identity) throw new Error("No such agent on this device");
    // A list that fails to show must not stop the removal.
    const refresh = () =>
      this.refresh().catch((error: unknown) =>
        console.warn(`Agents list was not refreshed`, error),
      );
    // A blocked home never connects, so the config Delete archives there
    // never could be: refused before anything is saved.
    if (
      relayBlocked(homeOf(identity)) &&
      Object.keys(this.configBinding(identity)).length
    )
      throw new Error(
        `${identity.name} can't be deleted here: its home community's relay is not allowed by this build's relay policy.`,
      );
    // Saved first, so neither a relaunch nor another copy runs it again.
    await native.beginDelete(pubkey);
    await refresh();
    // The community shown goes last, and only once the others are done, so
    // one that is not stays listed here with Forget.
    const shown = this.selectedOrigin();
    const rows = this.liveRows(pubkey);
    const roleBindings = [
      ...new Map(
        rows.flatMap((row) => {
          const binding = this.bindingOf(row);
          return binding ? [[binding.scope, binding] as const] : [];
        }),
      ).values(),
    ];
    const unfinished = (detail?: string) =>
      `Couldn't finish deleting ${identity.name}; it's stopped, but may still appear in some channels.${detail ? ` ${detail}` : ""} Try again.`;
    // Left its home, which keeps its config: that is archived first, so a
    // failure leaves it listed here to Delete again.
    if (!rows.some((row) => row.key === pubkey))
      await this.archiveHomeConfig(identity).catch((error: unknown) => {
        console.warn(`Agent ${identity.name} config was not archived`, error);
        throw new Error(unfinished("Its home community isn't connected."));
      });
    // Its config channel can't be archived until its home's coordinator is
    // up, so nothing is removed before then.
    else if (
      Object.keys(this.configBinding(identity)).length &&
      !this.communityConfigs.get(this.configHome(identity))
    )
      throw new Error(unfinished("Its home community isn't connected."));
    const here = rows.filter((member) => originOf(member.relay) === shown);
    const left: Member[] = [];
    const reasons: string[] = [];
    let offline = false;
    for (const member of [
      ...rows.filter((row) => !here.includes(row)),
      ...here,
    ]) {
      if (left.length && here.includes(member)) continue;
      const departed = await this.depart(member, true);
      if (departed === "done") continue;
      left.push(member);
      if (departed === "offline") offline = true;
      else if (departed.failed) reasons.push(sentence(departed.failed));
    }
    const why = [
      ...(offline ? ["Its community isn't connected."] : []),
      ...reasons,
    ].join(" ");
    if (left.length && rows.length === 1) throw new Error(unfinished(why));
    if (left.length) {
      // Shows it gone from the communities it did leave.
      await refresh();
      throw new Error(
        unfinished(
          [`It is still in ${left.map(hostOf).join(", ")}.`, why]
            .filter(Boolean)
            .join(" "),
        ),
      );
    }
    for (const origin of this.listings.keys()) this.unlist(origin, pubkey);
    // Drops its settings.
    await refresh();
    forgetDefaultAgent(pubkey);
    const failed: string[] = [];
    for (const binding of roleBindings)
      try {
        await clearDeletedDefaultAgent(binding.session, binding.scope, pubkey);
      } catch {
        failed.push(binding.origin);
      }
    if (failed.length)
      throw new Error(
        `${identity.name} was deleted, but Buzz couldn't clear it as your Bestie in ${failed.join(", ")}. Open Bestie to choose another.`,
      );
  }
  /** Archives the config channel in the agent's home community, which it is
   * no longer a member of. Nothing to do when its config never synced. */
  private async archiveHomeConfig(identity: AgentIdentity) {
    if (!Object.keys(this.configBinding(identity)).length) return;
    const home = this.configHome(identity);
    const binding = this.bound.get(home)?.binding;
    const config = this.communityConfigs.get(home);
    if (!binding || !config) throw new Error("Its home isn't connected");
    await config.remove(
      identity.pubkey,
      AbortSignal.any([
        binding.controller.signal,
        AbortSignal.timeout(CLEANUP_TIMEOUT_MS),
      ]),
    );
  }
  /** Takes the membership out of its community: it leaves every channel and
   * is archived there, and its record there is deleted, and only then its key
   * and row here. Nothing is deleted when its community is offline or the
   * cleanup fails. All of it runs under its removal held for this copy of the
   * app, so a cleanup from another copy can't undo its being added there
   * again afterwards. Its catalog share there goes too, as nothing there
   * lists it to unshare from after; Delete also archives its config channel
   * in its home, which keeps it. */
  private async depart(
    member: Member,
    deleting = false,
  ): Promise<"done" | "offline" | { failed: string }> {
    const native = this.native;
    const binding = this.bindingOf(member);
    if (!native || !binding) return "offline";
    const { pubkey } = member;
    // Refused while another copy of the app removes it, which says so.
    await native.holdRemoval(member);
    try {
      try {
        const signal = AbortSignal.any([
          binding.controller.signal,
          AbortSignal.timeout(CLEANUP_TIMEOUT_MS),
        ]);
        // Only an owner proves ownership with a proof issued now; its key,
        // still here, force-republishes its own profile naming that owner.
        await leaveCommunity(
          binding.session,
          pubkey,
          signal,
          // Its own leave, where its owner can't remove it.
          (id) =>
            native.publish(member, {
              kind: 9001,
              content: "",
              tags: [
                ["h", id],
                ["p", pubkey],
              ],
            }),
          member.owner === binding.viewer
            ? {
                issue: this.authorize,
                attest: () => native.publishProfile(member, true),
              }
            : undefined,
        );
        await unshare(binding.session, binding.viewer, pubkey, signal);
        await deleteAgentRecord(
          binding.session,
          binding.viewer,
          pubkey,
          signal,
        );
        await this.leaveAttention(binding, pubkey, signal);
        if (deleting && member.key === pubkey) {
          // Home can reconnect while another community's departure awaits,
          // before its new coordinator is up.
          const config = this.communityConfigs.get(binding.origin);
          if (config) await config.remove(pubkey, signal);
          else if (Object.keys(this.configBinding(member)).length)
            throw new Error("Its home's config coordinator isn't up");
        }
      } catch (error) {
        console.warn(
          `Agent ${member.name} did not leave ${member.relay}`,
          error,
        );
        return {
          failed: error instanceof Error ? error.message : String(error),
        };
      }
      await native.remove(member);
      this.setArchiveUnchecked(member.key, false);
      this.unlist(binding.origin, pubkey);
      await native.forget(member);
      // Left, its conversations stay here, and so do their instructions.
      if (deleting) {
        await forgetConversationInstructions(this.storage, member.key);
        await forgetConversationSections(this.storage, member.key);
      }
    } finally {
      await native.releaseRemoval(member);
    }
    // So the community's agent choices no longer offer it.
    await binding.session.agentChoices.refresh(true, { fresh: true });
    return "done";
  }

  /** Takes the agent out of its attention channel in this community, if
   * its owner here made one. The channel and its records stay its owner's;
   * the agent added again runs nothing from them until it is let back in. */
  private async leaveAttention(
    binding: Binding,
    pubkey: string,
    signal: AbortSignal,
  ) {
    const channels = attentionChannels(binding.session, binding.viewer);
    if (!channels || !binding.session.channels.findLabeled) return;
    // A relay without NIP-CL holds no system channel, so none to leave.
    if (binding.session.channels.channelIdentity?.() === false) return;
    const found = await channels.find(
      "agent-attention",
      agentSubject(pubkey),
      signal,
    );
    // An archived channel takes no member change, so leaving never waits
    // on one its owner archived.
    if (!found?.members?.includes(pubkey) || found.archived) return;
    const left = await channels.removeMember(found.id, pubkey);
    if (left.status === "confirmed") return;
    // A removal whose answer was lost may still have applied: the roster
    // decides.
    const after =
      left.status === "uncertain"
        ? await channels.find("agent-attention", agentSubject(pubkey), signal)
        : found;
    if (after?.members?.includes(pubkey))
      throw new Error(
        `It is still in its attention channel: ${left.error ?? "the change failed"}`,
      );
  }

  memberships(pubkey: string) {
    return this.liveRows(pubkey).map((member) => ({
      key: member.key,
      origin: originOf(member.relay) ?? member.relay,
      connected: !!this.bindingOf(member),
      ...(member.deleting && { deleting: true as const }),
    }));
  }
  async forget(key: AgentKey) {
    const native = this.native;
    const member = this.liveMember(key);
    if (!native || !member) throw new Error("No such agent on this device");
    if (!member.deleting)
      throw new Error("Only an agent whose Delete started can be forgotten");
    await native.holdRemoval(member);
    try {
      await native.remove(member);
      this.setArchiveUnchecked(key, false);
      this.unlist(originOf(member.relay) ?? "", member.pubkey);
      await native.forget(member);
      await forgetConversationInstructions(this.storage, member.key);
      await forgetConversationSections(this.storage, member.key);
    } finally {
      await native.releaseRemoval(member);
    }
    await this.refresh();
    if (!this.liveRows(member.pubkey).length) forgetDefaultAgent(member.pubkey);
    // So the community's agent choices no longer offer it.
    await this.bindingOf(member)?.session.agentChoices.refresh(true, {
      fresh: true,
    });
  }

  joinable() {
    const binding = this.bound.get(this.selectedOrigin() ?? "")?.binding;
    if (!binding) return [];
    const here = new Set(
      this.liveRows()
        .filter((member) => originOf(member.relay) === binding.origin)
        .map((member) => member.pubkey),
    );
    const shown = new Map<string, Agent>();
    for (const member of this.liveRows()) {
      if (!originOf(member.relay)) continue;
      const { pubkey } = member;
      if (here.has(pubkey) || member.deleting || !ownedBy(member, binding))
        continue;
      // By its home, where it has one; else the first community it is in.
      if (shown.has(pubkey) && member.key !== pubkey) continue;
      shown.set(pubkey, this.view(member, this.recordOf(member)));
    }
    return [...shown.values()];
  }
  async join(key: AgentKey): Promise<Ported> {
    const native = this.native;
    if (!native) throw new Error("Agents run only in the desktop app");
    const source = this.liveMember(key);
    if (!source) throw new Error("No such agent on this device");
    const { pubkey, name, picture } = source;
    if (source.deleting) throw new Error(`${name} is being deleted`);
    const binding = this.selectedBinding();
    const { origin } = binding;
    if (!ownedBy(source, binding))
      throw new Error(`${name} belongs to another account`);
    if (
      this.liveRows(pubkey).some((member) => originOf(member.relay) === origin)
    )
      throw new Error(`${name} is already here`);
    // Native gives the row it adds its home, the source's.
    const target = agentKey(pubkey, origin, homeOf(source));
    // A cleanup still running from its leaving here must not touch it now.
    await this.reclaim(target);
    try {
      // A picture in its community's media is fetched there and uploaded
      // here; any other is a URL both can show.
      const media =
        picture?.startsWith(`${relayOrigin(source.relay)}/media/`) && picture;
      // An animated avatar's `#buzz-anim=` fragment is display's, not the blob's.
      const image = media
        ? await native
            .media(source, media.split("#", 1)[0] ?? media)
            .catch((error: unknown) => {
              console.warn(`Agent ${name} picture was not fetched`, error);
              return undefined;
            })
        : undefined;
      const joined = await native.join(
        pubkey,
        source.relay,
        relayOrigin(origin),
        media ? undefined : picture,
      );
      const notes: string[] = [];
      if (media)
        try {
          if (!image?.data) throw new Error("Not an image an agent can show");
          const { url } = await native.upload(joined, image.data, image.type);
          await native.setPicture(joined, url);
        } catch (error) {
          console.warn(`Agent ${name} picture was not copied`, error);
          notes.push(
            `${name}'s picture didn't come over. Choose one in its settings.`,
          );
        }
      // Its listing here is written new, for this membership.
      this.unlist(origin, pubkey);
      await this.refresh();
      const agent = this.agent(target) ?? this.find(pubkey);
      if (!agent) throw new Error(`${name} was added but isn't shown yet`);
      await this.unarchiveHere(agent, binding, notes);
      return { agent, notes };
    } finally {
      this.reclaiming.delete(target);
    }
  }
  async ensure(pubkey: string): Promise<void> {
    const native = this.native;
    if (!native) throw new Error("Agents run only in the desktop app");
    const { origin } = this.selectedBinding();
    const member = this.liveRows(pubkey).find(
      (row) => originOf(row.relay) === origin,
    );
    if (!member) throw new Error("That agent is not in this community");
    await native.publishProfile(member);
  }
  leave(key: AgentKey): Promise<void> {
    const running = this.leaving.get(key);
    if (running) return running;
    const work = this.leaveHere(key).finally(() => this.leaving.delete(key));
    this.leaving.set(key, work);
    return work;
  }
  /** Takes it out of one community, as Delete does, and keeps its key and
   * settings for its others. Its conversations stay on this device, so they
   * come back if it is added again; what it paid attention to there does not. */
  private async leaveHere(key: AgentKey) {
    const native = this.native;
    if (!native) throw new Error("Agents run only in the desktop app");
    const member = this.liveMember(key);
    if (!member) throw new Error("No such agent on this device");
    const { pubkey, name } = member;
    if (
      !this.liveRows(pubkey).some(
        (other) => other.key !== key && !other.deleting,
      )
    )
      throw new Error(
        `This is ${name}'s last community. Delete it to remove it here.`,
      );
    // Saved first, so neither a relaunch nor another copy runs it there again.
    await native.beginLeave(member);
    await this.refresh();
    const departed = await this.depart(member);
    if (departed !== "done")
      throw new Error(
        `Couldn't finish removing ${name} from ${hostOf(member)}; it's stopped there, but may still appear in some channels.${departed === "offline" ? " That community isn't connected." : departed.failed ? ` ${sentence(departed.failed)}` : ""} Try again.`,
      );
    // Its home record keeps the agent's settings, but not what it paid
    // attention to there.
    if (key === pubkey)
      await this.change(key, (saved) => {
        if (!saved) return null;
        const {
          skipped: _,
          timers: __,
          attentionEnabled: ___,
          attentionStorage: ____,
          ...rest
        } = saved;
        return { ...rest, attention: {} };
      });
    await this.refresh();
  }

  async unarchive(key: AgentKey): Promise<string | undefined> {
    const identity = this.liveMember(key);
    const binding = identity && this.bindingOf(identity);
    if (!binding)
      throw new Error("Its community isn't connected. Try again once it is.");
    const done = await unarchive(binding.session.archives, identity.pubkey);
    this.setArchiveUnchecked(key, false);
    this.update();
    this.notify();
    return done ? undefined : stillArchived(identity.name);
  }

  /** Has a hosted agent's provider remove it, then takes it out of the
   * community as Delete does for one here. Its record goes last, so a failure
   * leaves it listed for Delete to be tried again. */
  private removeHosted(pubkey: string) {
    if (
      this.state.agents.some(
        (agent) => agent.pubkey === pubkey && agent.place === "elsewhere",
      )
    )
      throw new Error("Delete it on the device that runs it");
    return this.exclusive(pubkey, async () => {
      const { agent, remote, origin, binding } = this.hostedListing(pubkey);
      this.strand(binding.scope, pubkey);
      const { signal } = binding.controller;
      const owner = this.consent(agent, binding);
      // Archived before its provider removes it, which can't be undone, so
      // nothing offers it once it is gone. A retry finds it archived.
      let archive: "archived" | "skipped" | "unprofiled";
      try {
        // An unfinished setup's provider may never have published its profile.
        archive = await archiveAgent(
          binding.session,
          pubkey,
          signal,
          owner,
          !!agent.unfinished,
        );
      } catch (error) {
        console.warn(`Agent ${agent.name} was not archived`, error);
        throw new Error(
          error instanceof UnattestedProfile
            ? `Couldn't delete ${agent.name} because this community can't verify that you own it. Ask a community admin to remove it.`
            : `Couldn't delete ${agent.name} from this community. Try again.`,
        );
      }
      try {
        // Only an unfinished setup is listed here without its provider.
        if (!remote) throw new Error("its plugin isn't installed in this app");
        await remote.remove({ pubkey, community: agent.relay, signal });
      } catch (error) {
        console.warn(`Agent ${agent.name} was not removed`, error);
        const detail = message(error).replace(/\.$/, "");
        // A disconnect aborts it; that is no failure of its provider's.
        const strands =
          !signal.aborted && this.bound.get(origin)?.binding === binding;
        const next = strands
          ? "Try deleting it again, or remove it from Buzz anyway."
          : "Try deleting it again.";
        const running = agent.unfinished ? "" : " It may still be running.";
        const stranded =
          archive === "archived"
            ? `${agent.name} was hidden in this community, but couldn't be ${agent.unfinished ? "deleted remotely" : "shut down"}: ${detail}.${running} ${next}`
            : `Couldn't delete ${agent.name}: ${detail}.${running} ${next}`;
        if (strands) this.strand(binding.scope, pubkey, stranded);
        throw new Error(stranded);
      }
      await this.dropHosted(agent, origin, binding, owner);
      await this.handOnHosted(agent, binding);
    });
  }
  removeFromBuzz(key: AgentKey) {
    const pubkey = pubkeyOf(key);
    return this.exclusive(pubkey, async () => {
      const { agent, origin, binding } = this.hostedListing(pubkey);
      if (!this.stranded.get(binding.scope)?.has(pubkey))
        throw new Error(`Delete ${agent.name} first`);
      try {
        await this.dropHosted(
          agent,
          origin,
          binding,
          this.consent(agent, binding),
        );
      } catch (error) {
        console.warn(`Agent ${agent.name} was not removed from Buzz`, error);
        throw new Error(
          `${agent.name} wasn't removed from Buzz: ${message(error).replace(/\.$/, "")}. Try again.`,
        );
      }
      await this.handOnHosted(agent, binding);
    });
  }
  /** Only an owner proves ownership with a proof issued now. Its key is its
   * provider's, so a profile that lacks one can't be republished. */
  private consent(
    agent: Pick<Agent, "owner">,
    binding: Pick<Binding, "viewer">,
  ): OwnerConsent | undefined {
    return agent.owner === binding.viewer
      ? { issue: this.authorize }
      : undefined;
  }
  /** Takes a hosted agent its provider no longer holds out of its community
   * and this device. Its record goes last, so a failure leaves it listed for
   * Delete to be tried again. */
  private async dropHosted(
    agent: Agent,
    origin: string,
    binding: Binding,
    owner: OwnerConsent | undefined,
  ) {
    const { pubkey } = agent;
    const { signal } = binding.controller;
    // Before its record goes, so a failure leaves it listed to Delete again.
    await unshare(binding.session, binding.viewer, pubkey, signal);
    // An unfinished one may have published its profile before setup failed.
    await removeRelayAgent(
      binding.session,
      binding.viewer,
      pubkey,
      signal,
      owner,
      !!agent.unfinished,
    );
    this.unlist(origin, pubkey);
    await this.writeUnfinished(
      this.unfinished.filter((setup) => setup.pubkey !== pubkey),
    );
    this.strand(binding.scope, pubkey);
  }
  private async handOnHosted({ name, pubkey }: Agent, binding: Binding) {
    try {
      await handOnMainAgent(binding.session, pubkey);
    } catch {
      throw new Error(
        `${name} was deleted, but Buzz couldn't clear it as your Bestie. Open Bestie to choose another.`,
      );
    }
  }
  private async exclusive<T>(pubkey: string, step: () => Promise<T>) {
    if (this.busy.has(pubkey))
      throw new Error("Wait for the agent's last change to finish");
    this.busy.add(pubkey);
    try {
      return await step();
    } finally {
      this.busy.delete(pubkey);
    }
  }

  async saveTeam({
    id,
    name,
    instructions,
    members,
    opened,
    draft,
  }: TeamChange) {
    if (!this.native) throw new Error("Agents run only in the desktop app");
    if (!name.trim()) throw new Error("Name the team");
    const home = this.teamHome(id, draft);
    const teamId = id ?? draft;
    if (home && teamId) {
      if (draft) this.teamDrafts.set(draft, home);
      if (id && !opened?.revision)
        throw new Error("Close and reopen this team to change it");
      const team: Team = Object.freeze({
        id: teamId,
        name: name.trim(),
        instructions,
        members: freezeArray([...new Set(members)]),
      });
      await this.changeSyncedTeam(home, team, {
        ...(opened?.revision
          ? { base: { head: opened.revision, members: opened.members } }
          : {}),
      });
      if (draft) this.teamDrafts.delete(draft);
      return team;
    }
    if (id && this.moving.has(id)) throw new Error(MOVING);
    const unknown = members.find((pubkey) => !this.liveRows(pubkey).length);
    if (unknown) throw new Error("A member is not an agent on this device");
    if (id && !this.teamList.some((team) => team.id === id))
      throw new Error("No such team");
    const team: Team = Object.freeze({
      id: id ?? crypto.randomUUID(),
      name: name.trim(),
      instructions,
      members: freezeArray([...new Set(members)]),
    });
    await this.writeTeams(
      id
        ? this.teamList.map((saved) => (saved.id === id ? team : saved))
        : [...this.teamList, team],
    );
    return team;
  }

  teamHere(
    { id, draft }: Pick<TeamChange, "id" | "draft">,
    community?: string,
  ) {
    const origin =
      community === undefined ? this.selectedOrigin() : originOf(community);
    try {
      return !!origin && this.teamHome(id, draft) === origin;
    } catch {
      // Save refuses a new team while it can't tell where that syncs.
      return false;
    }
  }

  /** Where Save puts the team with `id`, or the new team `draft`: a synced
   * team's home, or where a new one syncs, staying in the community its
   * first Save chose. Undefined keeps the team on this device. */
  private teamHome(id: string | undefined, draft: string | undefined) {
    if (id)
      return this.synced().find((entry) => entry.team.id === id)?.community;
    return draft
      ? (this.teamDrafts.get(draft) ?? this.newTeamHome(this.selectedOrigin()))
      : undefined;
  }

  /** Where a new team made with `selected` selected syncs: nowhere only
   * when its relay is known to have no config channels. */
  private newTeamHome(selected: string | undefined) {
    if (!selected || this.communityConfigs.has(selected)) return selected;
    if (this.bound.get(selected)?.binding?.support === "unsupported") return;
    throw new Error(
      `Can't tell yet whether ${hostOf({ relay: selected })} syncs teams; try again shortly`,
    );
  }

  /** Puts `members` on an old Buzz team's copy `id`, made from `saved` or,
   * the first time, `team`. Its name and instructions here are never
   * replaced. */
  private async writeImportedTeam(
    team: OldTeam,
    id: string,
    saved: Team | undefined,
    members: readonly string[],
  ) {
    const joined: Team = Object.freeze({
      id,
      name: saved?.name ?? team.name,
      instructions: saved?.instructions ?? team.instructions,
      members: freezeArray([...new Set(members)]),
    });
    await this.writeTeams(
      saved
        ? this.teamList.map((entry) => (entry === saved ? joined : entry))
        : [...this.teamList, joined],
    );
    return joined;
  }

  async removeTeam(id: string) {
    const synced = this.synced().find((entry) => entry.team.id === id);
    if (synced) {
      const config = this.communityConfigs.get(synced.community);
      if (!config)
        throw new Error(
          `Connect to ${hostOf({ relay: synced.community })} to delete this team`,
        );
      return config.removeTeam(id);
    }
    if (this.moving.has(id)) throw new Error(MOVING);
    // Held as moving until Delete settles, so no retry starts meanwhile.
    this.moving.add(id);
    try {
      // A copy this device's move created goes too. Without that proof the
      // relay team may be another app's, so it stays.
      const move = this.teamMoves.get(id);
      if (move?.created) {
        const config = this.communityConfigs.get(move.community);
        const owner = this.bound.get(move.community)?.binding?.viewer;
        if (!config || !owner)
          throw new Error(
            `Connect to ${hostOf({ relay: move.community })} to delete this team`,
          );
        // Found on the relay by its fixed id, and its archive confirmed;
        // none there means the move made no copy.
        await config
          .removeTeam(await this.movedTeamId(id, move.community, owner))
          .catch((error: unknown) => {
            if (!(error instanceof NoTeamChannel)) throw error;
          });
      }
      await this.writeTeams(this.teamList.filter((team) => team.id !== id));
      this.conflicts.delete(id);
      if (move) await this.teamMoves.set(id, undefined);
    } finally {
      this.moving.delete(id);
      this.unheld.delete(id);
    }
  }

  /** The communities where `pubkey` is one of the owner's agents a team
   * there can have. */
  private homesOf(pubkey: string) {
    const homes = [...this.bound].flatMap(([origin, { binding }]) =>
      this.teamAgents(origin).some(
        (agent) =>
          agent.pubkey === pubkey &&
          (!("owner" in agent) || !binding || ownedBy(agent, binding)),
      )
        ? [origin]
        : [],
    );
    // A membership the relay policy blocks is never bound, but still keeps a
    // team spanning it local.
    const { viewer } = this.communities.snapshot();
    for (const identity of this.liveRows(pubkey)) {
      const origin =
        identity.owner === viewer &&
        relayBlocked(identity.relay) &&
        storedOrigin(identity.relay);
      if (origin && !homes.includes(origin)) homes.push(origin);
    }
    return homes;
  }

  /** Moves each local team whose members are all the owner's agents in
   * `origin` there, once its config channels are up and its agent records
   * read. A team that can't move yet stays local and is tried again on the
   * next connection. The move never writes over a relay team this device
   * didn't create: one that differs keeps the team local, as a conflict.
   * A `retry`, as on reconnecting, that finds the team's move still running
   * tries again once it ends. */
  private async moveTeams(origin: string, retry = false) {
    const config = this.communityConfigs.get(origin);
    const binding = this.bound.get(origin)?.binding;
    if (!config || !binding || !this.listings.has(origin)) return;
    for (const { id: localId } of this.teamList) {
      // Read again each time: an earlier move may have taken a while.
      const local = this.teamList.find((team) => team.id === localId);
      if (!local || this.held.has(localId)) continue;
      const move = this.teamMoves.get(localId);
      const where = moveHome(local.members, (p) => this.homesOf(p), move);
      if (!("home" in where) || where.home !== origin || "stay" in where)
        continue;
      if (this.moving.has(localId)) {
        if (retry) this.unheld.add(localId);
        continue;
      }
      this.moving.add(localId);
      let failed = false;
      // Whether the relay team is this device's own create, and whether a
      // try reached the save that may have made it.
      let own = !!move?.created;
      let attempted = move?.attempted;
      const journal = (failed?: true) =>
        this.teamMoves.set(localId, {
          community: origin,
          ...(failed && { failed }),
          ...(attempted && { attempted }),
          ...(own && { created: true }),
        });
      try {
        // Saved first, so a rerun moves it to the same team.
        if (!move) await this.teamMoves.set(localId, { community: origin });
        const id = await this.movedTeamId(localId, origin, binding.viewer);
        try {
          const done = await this.changeSyncedTeam(
            origin,
            { ...local, id },
            {
              adopt: true,
              ...(!own && {
                fresh: true,
                ...(attempted && { resume: attempted }),
                saving: async (sent) => {
                  if (attempted) return;
                  attempted = sent;
                  try {
                    await journal(move?.failed);
                  } catch (error) {
                    attempted = undefined;
                    throw error;
                  }
                },
                owned: async () => {
                  own = true;
                  await journal(move?.failed);
                },
              }),
            },
          );
          own ||= !!done.created;
        } catch (error) {
          const result = teamResultOf(error);
          own ||= !!result?.created;
          // A definitely refused first save made nothing to recover.
          if (result?.refused && !move?.attempted) attempted = undefined;
          if (result?.conflict && !own) throw new TeamConflict();
          throw error;
        }
        const copy = this.synced().find((entry) => entry.team.id === id)?.team;
        if (!copy?.revision) throw new Error("The moved team isn't confirmed");
        if (!sameTeam(copy, local)) {
          if (!own) throw new TeamConflict();
          // This device's earlier copy is adopted; its edits since win.
          await this.changeSyncedTeam(
            origin,
            { ...local, id },
            { base: { head: copy.revision, members: copy.members } },
          );
        }
        // A draft begun meanwhile keeps the team here; its release moves it.
        if (this.held.has(localId)) {
          await journal();
          continue;
        }
        channelTemplates.replaceTeam(localId, id);
        await this.writeTeams(this.teamList.filter((t) => t.id !== localId));
        await this.teamMoves.set(localId, undefined);
        this.conflicts.delete(localId);
      } catch (error) {
        if (error instanceof TeamConflict) {
          // Nothing was written; the next try decides the same way.
          this.conflicts.set(localId, origin);
          await this.teamMoves.set(localId, undefined).catch(() => {});
        } else {
          console.warn(`Team ${local.name} was not moved`, error);
          await journal(true).catch(() => {});
        }
        failed = true;
      } finally {
        this.moving.delete(localId);
        // Told once the move has ended, so a reaction to it isn't skipped.
        if (failed) this.notify();
        if (this.unheld.delete(localId)) void this.moveTeams(origin);
      }
    }
  }

  holdTeam = (id: string) => {
    this.held.set(id, (this.held.get(id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.held.get(id) ?? 1) - 1;
      if (left > 0) return void this.held.set(id, left);
      this.held.delete(id);
      if (this.moving.has(id)) this.unheld.add(id);
      for (const origin of this.communityConfigs.keys())
        void this.moveTeams(origin);
    };
  };
  private movedTeamId(localId: string, community: string, owner: string) {
    return syncedTeamId({
      owner,
      community,
      source: "local-team",
      sourceId: localId,
    });
  }

  teamSync = (id: string): SyncState => {
    const synced = this.synced().find((entry) => entry.team.id === id);
    if (synced) return { synced: synced.community };
    const conflict = this.conflicts.get(id);
    if (conflict) return { conflict };
    const local = this.teamList.find((team) => team.id === id);
    const move = this.teamMoves.get(id);
    const where =
      local && moveHome(local.members, (p) => this.homesOf(p), move);
    if (where && "stay" in where && where.stay === "communities")
      return { local: "communities" };
    const home = where && "home" in where ? where.home : move?.community;
    if (home && this.bound.get(home)?.binding?.support === "unsupported")
      return { local: "unsupported" };
    return { local: move?.failed ? "failed" : undefined };
  };

  agentSync = (key: AgentKey): SyncState | undefined => {
    const agent = this.liveMember(key);
    if (!agent) return undefined;
    const home = this.configHome(agent);
    if (this.bound.get(home)?.binding?.support === "unsupported")
      return { local: "unsupported" };
    const sides = Object.values(
      this.communityConfigs.get(home)?.binding(pubkeyOf(key)) ?? {},
    );
    if (sides.some((side) => side?.mode === "local"))
      return { local: "failed" };
    return sides.length && sides.every((side) => side?.mode === "synced")
      ? { synced: home }
      : undefined;
  };

  /** Synced teams with a confirmed copy, as members use them. */
  private synced() {
    const { viewer } = this.communities.snapshot();
    return this.syncedTeams.all().flatMap(({ owner, community, team }) => {
      if (owner !== viewer) return [];
      const subject = teamArtifact(owner, community, team);
      const head = !team.archived && this.configStore.state(subject).head;
      const body = head && teamBody(head.content);
      return body
        ? [
            {
              community,
              team: Object.freeze({
                id: team.id,
                ...body,
                members: team.members,
                revision: head.id,
              }) as Team,
            },
          ]
        : [];
    });
  }
  private allTeams(): readonly Team[] {
    return [...this.teamList, ...this.synced().map((entry) => entry.team)];
  }
  private teamsChanged() {
    this.teamsFor = this.communities.snapshot().viewer;
    const prior = this.state.teams;
    // Reuse each unchanged team, so config churn notifies nobody.
    const teams = this.allTeams().map(
      (team) =>
        prior.find(
          (old) =>
            old.id === team.id &&
            old.revision === team.revision &&
            old.name === team.name &&
            old.instructions === team.instructions &&
            old.members.length === team.members.length &&
            old.members.every(
              (member, index) => member === team.members[index],
            ),
        ) ?? team,
    );
    if (
      teams.length === prior.length &&
      teams.every((team, index) => team === prior[index])
    )
      return false;
    this.state = Object.freeze({ ...this.state, teams });
    this.notify();
    return true;
  }

  /** Makes `team` so in its home community, online: only its owner's agents
   * there may be members, and none is added to that community here. Rejects
   * with what was and wasn't done unless all of it was confirmed. */
  private async changeSyncedTeam(
    home: string,
    team: Team,
    extra: Readonly<{
      base?: Readonly<{ head: string; members: readonly string[] }>;
      adopt?: boolean;
      fresh?: boolean;
      resume?: TeamSent;
      saving?: (sent: TeamSent) => Promise<void>;
      owned?: () => Promise<void>;
    }>,
  ) {
    const host = hostOf({ relay: home });
    const opened = extra.base?.members ?? [];
    const labels = publicKeyLabels(new Set([...team.members, ...opened]));
    const name = (pubkey: string) =>
      this.liveRows(pubkey)[0]?.name || (labels.get(pubkey) ?? pubkey);
    // New members must be here or hosted in the home community. Ones the team
    // already has may run on another device; the roster proves them.
    const members = new Set(this.teamAgents(home).map((agent) => agent.pubkey));
    const outside = team.members.find(
      (pubkey) => !opened.includes(pubkey) && !members.has(pubkey),
    );
    // Until its agent records are read, a hosted one there isn't known.
    if (outside)
      throw new Error(
        this.listings.has(home)
          ? `Add ${name(outside)} to ${host} first`
          : `Can't tell yet whether ${name(outside)} is in ${host}; try again shortly`,
      );
    const config = this.communityConfigs.get(home);
    if (!config) throw new Error(`Connect to ${host} to change this team`);
    const result = await config.saveTeam({ ...team, ...extra });
    if (!result.ok)
      throw new Error(teamOutcome(result, name), { cause: result });
    return result;
  }

  /** Saves the teams; memory changes once storage has taken them, and the
   * promise settles once they are saved. When the save fails, memory goes
   * back to the teams storage still has. */
  private writeTeams(teams: readonly Team[]) {
    const saving = writeTeams(this.storage, teams);
    const shown = this.showTeams(teams);
    return saving.catch((error: unknown) => {
      if (this.teamList === shown) this.showTeams(readTeams(this.storage));
      throw error;
    });
  }
  private showTeams(teams: readonly Team[]) {
    this.teamList = freezeArray(teams);
    this.teamsChanged();
    return this.teamList;
  }

  /** Saves which imports need an archive check, then keeps it in memory. */
  private setArchiveUnchecked(pubkey: string, unchecked: boolean) {
    if (this.unarchiving.has(pubkey) === unchecked) return;
    const next = new Set(this.unarchiving);
    if (unchecked) next.add(pubkey);
    else next.delete(pubkey);
    // Unsaved, the next start offers no Retry until a check fails again.
    void writeArchiveUnchecked(this.storage, next).catch((error) =>
      console.warn("Agent archive checks were not saved", error),
    );
    this.unarchiving = next;
  }

  /** Saves the unfinished setups; memory changes once storage has taken them,
   * and the promise settles once they are saved. When the save fails, memory
   * goes back to the setups storage still has. */
  private writeUnfinished(unfinished: readonly Unfinished[]) {
    const saving = writeUnfinished(this.storage, unfinished);
    const shown = this.showUnfinished(unfinished);
    return saving.catch((error: unknown) => {
      if (this.unfinished === shown)
        this.showUnfinished(readUnfinished(this.storage));
      throw error;
    });
  }
  private showUnfinished(unfinished: readonly Unfinished[]) {
    this.unfinished = freezeArray(unfinished);
    this.update();
    return this.unfinished;
  }

  /** Reads the viewer's agent records in the community, then lists each of
   * its agents here that they lack. A sync asks again until one succeeds.
   * Without the desktop app there are no agents to show. Agents shows its
   * hosted agents from these records alone, so the read uses foreground
   * capacity: a slow background read must not run out its deadline. */
  private async readListings(origin: string, binding: Binding) {
    if (!this.native || this.reading.get(origin) === binding) return;
    this.reading.set(origin, binding);
    const { session, viewer, controller } = binding;
    try {
      const events = await session.read(
        [{ kinds: [30177], authors: [viewer], limit: 500 }],
        { signal: controller.signal, priority: "foreground", fresh: true },
      );
      if (this.bound.get(origin)?.binding !== binding) return;
      const edits = this.edits.get(origin);
      const read = listingsOf(events, viewer).filter(
        (row) => !edits?.has(row.pubkey),
      );
      const written = [...(edits?.values() ?? [])].filter((row) => !!row);
      this.listings.set(origin, freezeArray([...read, ...written]));
      this.edits.delete(origin);
      // Listings read, config up and reconnect each start a run; `moving`
      // makes their overlap safe, on purpose.
      void this.moveTeams(origin);
    } catch (error) {
      // Its edits stay for the next read, which a sync asks for.
      if (!controller.signal.aborted)
        console.warn("The agent list could not be read", error);
      return;
    } finally {
      if (this.reading.get(origin) === binding) this.reading.delete(origin);
    }
    this.update();
    this.list(origin, binding);
  }
  /** The community's listings: as read, or until the first read finishes,
   * those written since. */
  private rowsOf(origin: string): readonly Listing[] {
    return (
      this.listings.get(origin) ??
      [...(this.edits.get(origin)?.values() ?? [])].filter((row) => !!row)
    );
  }
  private rowOf(origin: string, pubkey: string) {
    return this.rowsOf(origin).find((row) => row.pubkey === pubkey);
  }
  /** Lists each agent here in the community whose record is missing or shows
   * another name, picture or type. Waits for the first read, so it never
   * replaces a record it has not seen. */
  private list(origin: string, binding: Binding) {
    if (!this.listings.has(origin)) return;
    for (const identity of this.identities) {
      if (
        identity.deleted ||
        identity.deleting ||
        identity.owner !== binding.viewer ||
        originOf(identity.relay) !== origin ||
        this.listing.has(identity.key)
      )
        continue;
      const picture = recordPicture(identity.picture);
      const row = this.rowOf(origin, identity.pubkey);
      if (
        row?.name === identity.name &&
        row.picture === picture &&
        row.runtime === identity.type
      )
        continue;
      const { key, pubkey } = identity;
      this.listing.add(key);
      this.writeListing(origin, binding, {
        pubkey,
        name: identity.name,
        ...(picture ? { picture } : {}),
        runtime: identity.type,
        prior: row?.prior,
      }).then(
        () => {
          this.listing.delete(key);
          // Lists a rename or new picture made while this write was under way.
          if (this.bound.get(origin)?.binding === binding)
            this.list(origin, binding);
        },
        (error) => {
          this.listing.delete(key);
          if (!binding.controller.signal.aborted)
            console.warn(`Agent ${identity.name} was not listed`, error);
        },
      );
    }
  }
  /** Writes the agent's record and lists it so, without reading it back.
   * Never relists an agent being deleted: its record may already be gone. */
  private async writeListing(
    origin: string,
    binding: Binding,
    entry: Listing & { runtime: string },
  ) {
    if (this.isDeleting(origin, entry.pubkey)) return;
    const prior = await publishAgentRecord(
      binding.session,
      entry,
      binding.controller.signal,
    );
    if (this.bound.get(origin)?.binding !== binding) return;
    this.setRow(origin, entry.pubkey, Object.freeze({ ...entry, prior }));
    this.update();
  }
  /** Whether its Delete, or its leaving the community at `origin`, started
   * there; in its other communities it is still listed. */
  private isDeleting(origin: string, pubkey: string) {
    return this.identities.some(
      (identity) =>
        identity.pubkey === pubkey &&
        originOf(identity.relay) === origin &&
        identity.deleting,
    );
  }
  private unlist(origin: string, pubkey: string) {
    this.setRow(origin, pubkey, null);
  }
  /** Replaces or removes the agent's listing, and keeps the change until the
   * community's records are first read. */
  private setRow(origin: string, pubkey: string, row: Listing | null) {
    const listings = this.listings.get(origin);
    if (!listings) {
      const edits = this.edits.get(origin) ?? new Map<string, Listing | null>();
      this.edits.set(origin, edits.set(pubkey, row));
      return;
    }
    const rest = listings.filter((entry) => entry.pubkey !== pubkey);
    if (row || rest.length !== listings.length)
      this.listings.set(origin, freezeArray(row ? [...rest, row] : rest));
  }
  /** The selected community's agents that are not here: hosted ones, set up
   * or not, and ones on the viewer's other devices. */
  private listedAgents(
    origin: string | undefined,
    here = new Set(this.identities.map((identity) => identity.pubkey)),
  ) {
    const binding = origin ? this.bound.get(origin)?.binding : undefined;
    if (!origin || !binding) return [];
    const listings = this.rowsOf(origin);
    const types = new Map(this.types().map((type) => [type.key, type]));
    const relay = wssOf(binding.origin);
    const shown: Agent[] = [];
    for (const row of listings)
      if (row.runtime && row.name && !here.has(row.pubkey))
        shown.push(
          this.show({
            pubkey: row.pubkey,
            name: row.name,
            ...(row.picture ? { picture: row.picture } : {}),
            type: row.runtime,
            owner: binding.viewer,
            relay,
            place: types.get(row.runtime)?.remote ? "hosted" : "elsewhere",
          }),
        );
    for (const setup of this.unfinished)
      if (
        originOf(setup.relay) === origin &&
        setup.owner === binding.viewer &&
        !here.has(setup.pubkey) &&
        !listings.some((row) => row.runtime && row.pubkey === setup.pubkey)
      )
        shown.push(
          this.show({
            pubkey: setup.pubkey,
            name: setup.name,
            ...(setup.picture ? { picture: setup.picture } : {}),
            type: setup.type,
            owner: setup.owner,
            relay: setup.relay,
            place: "hosted",
            unfinished: true,
          }),
        );
    return shown;
  }
  /** The agent as shown, the same object while nothing about it changed. */
  private show(
    fields: Pick<
      Agent,
      | "pubkey"
      | "name"
      | "picture"
      | "type"
      | "owner"
      | "relay"
      | "place"
      | "unfinished"
      | "protection"
      | "protectionRevision"
    >,
  ): Agent {
    const origin = originOf(fields.relay);
    const scope = origin && this.bound.get(origin)?.binding?.scope;
    const strandedError =
      fields.place === "hosted" && scope
        ? this.stranded.get(scope)?.get(fields.pubkey)
        : undefined;
    const prior = this.shown.get(fields.pubkey);
    if (
      prior &&
      prior.name === fields.name &&
      prior.picture === fields.picture &&
      prior.type === fields.type &&
      prior.owner === fields.owner &&
      prior.relay === fields.relay &&
      prior.place === fields.place &&
      prior.unfinished === fields.unfinished &&
      prior.protectionRevision === fields.protectionRevision &&
      prior.protection === fields.protection &&
      prior.strandedError === strandedError
    )
      return prior;
    const agent: Agent = Object.freeze({
      ...fields,
      ...(strandedError ? { strandedError } : {}),
      // One not run here is keyed by its pubkey alone.
      key: fields.pubkey,
      attention: EMPTY,
      skipped: EMPTY,
      timers: EMPTY,
      attentionEnabled: false,
      config: undefined,
    });
    this.shown.set(fields.pubkey, agent);
    return agent;
  }

  /** Changes one agent's record. This is the only way a record changes:
   * owner settings, the agent's attention tools, timer progress, a provider
   * change and removal all send a change here. One agent's changes run in
   * the order they are sent, each after the one before it is saved or has
   * failed, so each one applies to the newest saved record, never to a copy
   * another change replaces. `apply` gets that record (or undefined) and
   * returns the next one, or null to remove it; it may throw to change
   * nothing. The owner and the agent see a change once it is saved, and the
   * promise settles then. When the save fails, the promise rejects and they
   * keep the saved record, so a form keeps its unsaved changes. `saved`
   * runs as the change is shown, before anyone is told. `writer` signs an
   * attention change of an agent whose attention is on the relay: the change
   * applies to a fresh read of it, and is saved there before here. A
   * `checked` change, an explicit write, reads fresh even when it changes no
   * object, so its checks never pass against an old mirror; run state alone
   * saves here, even offline. */
  private change(
    key: AgentKey,
    apply: (
      record: AgentRecord | undefined,
    ) => AgentRecord | null | Promise<AgentRecord | null>,
    saved?: (record: AgentRecord | null) => void,
    writer?: "agent" | "owner",
    checked?: boolean,
    revision?: Revision,
  ): Promise<AgentRecord | null> {
    // An unreadable record is removed only at the revision shown when the
    // change was asked for, never at one that replaced it since, even while
    // an earlier change holds the queue (Writing attention).
    const shown = this.relayAttention.get(key)?.relay.current()?.heads;
    this.changing.set(key, (this.changing.get(key) ?? 0) + 1);
    return this.queued(key, async () => {
      try {
        let base = this.records[key];
        const onRelay = !!writer && base?.attentionStorage === "relay";
        const skipped = base?.skipped ?? {};
        /** Reads the set fresh (Writing attention, steps 1 and 2): what it
         * found shows, even when the change then fails. */
        const read = async (from: AgentRecord) => {
          const relay = this.relayWriter(key, writer as "agent" | "owner");
          const set = await relay.attention.read();
          const fresh = mirrored(from, set);
          if (fresh !== from) {
            await this.commit(key, from, fresh);
            this.update();
          }
          return { relay, set, fresh };
        };
        // An explicit write is checked against the fresh set, never the
        // mirror, so it runs once, on that set.
        let early: Awaited<ReturnType<typeof read>> | undefined;
        if (onRelay && checked && base) {
          early = await read(base);
          base = early.fresh;
        }
        let next = await apply(base);
        // Only a change to its objects goes to the relay; run state stays
        // here, so it saves even when the relay can't be reached.
        if (
          onRelay &&
          base &&
          next &&
          (checked || attentionChanges(base, next).length)
        ) {
          let fresh = early;
          if (!fresh) {
            fresh = await read(base);
            if (fresh.fresh !== base) {
              base = fresh.fresh;
              next = await apply(base);
            }
          }
          const { relay, set } = fresh;
          // Only one still there when read: a record deleted elsewhere
          // since is not this change's removal.
          const removed = Object.keys(skipped).filter(
            (slug) =>
              (base?.skipped?.[slug] || base?.attention[slug]) &&
              !next?.skipped?.[slug] &&
              !next?.attention[slug],
          );
          if (removed.some((slug) => set.heads[slug]?.id !== shown?.[slug]?.id))
            throw new Error(
              "This record changed in its community. Review it and try again.",
            );
          // A runtime removal applies only to the revision its run started
          // from. Another head is a new registration, even with the same
          // value: it keeps none of the old one's run state.
          const head = revision && set.heads[revision.slug]?.id;
          if (revision && head !== revision.head) {
            const object = base.attention[revision.slug];
            next =
              object && head && revision.head
                ? setAttention(base, revision.slug, object.value)
                : base;
          }
          const changes = next ? attentionChanges(base, next) : [];
          const replaced = await publishChanges(relay.io, set, changes);
          // Kept with earlier writes: the live view can be behind this read.
          if (replaced.size) {
            const at = Date.now();
            this.attentionWritten.set(
              key,
              addWritten(this.attentionWritten.get(key), replaced, at),
            );
            // With the channel idle no new set comes, so the current one is
            // applied again when the minute ends: a write another member
            // undid meanwhile stops showing and running here.
            const entry = relay.attention;
            setTimeout(() => {
              if (this.relayAttention.get(key)?.relay !== entry) return;
              const written = this.attentionWritten.get(key);
              // Its minute is over, even when the timer fires a little early;
              // a later write of a slug keeps its own minute.
              const left = new Map(written);
              for (const [slug, { at: when }] of left)
                if (when === at) left.delete(slug);
              if (!written || left.size === written.size) return;
              if (left.size) this.attentionWritten.set(key, left);
              else this.attentionWritten.delete(key);
              const current = entry.current();
              if (current)
                void this.applyRelaySet(key, current).catch((error) =>
                  console.warn(`Agent ${key} attention not applied`, error),
                );
            }, WRITTEN_MS);
          }
        }
        await this.commit(key, base, next);
        saved?.(next);
        this.update();
        return next;
      } finally {
        const left = (this.changing.get(key) ?? 1) - 1;
        if (left) this.changing.set(key, left);
        else {
          this.changing.delete(key);
          // Its timers waited for this change, saved or failed.
          runnersOf(this).wake(key);
        }
      }
    });
  }
  /** Records that timers ran or started counting, as a change to their run
   * state only. It applies to whatever the record is when its turn comes, so
   * it never undoes a change sent before it: when a timer was rearmed or
   * restarted meanwhile, its new deadline stays and only the occurrences it
   * used are added. Timers see it at once (`timersOf`), and memory keeps it
   * even when its save fails, so a timer does not run again at once. */
  private progress(key: AgentKey, ran: TimerProgress) {
    const pending = this.progressing.get(key) ?? [];
    this.progressing.set(key, [...pending, ran]);
    void this.queued(key, async () => {
      try {
        const base = this.records[key];
        const next = base && withProgress(base, ran);
        if (!base || !next) return;
        await this.commit(key, base, next).catch((error) => {
          console.warn(`Agent ${key} timer state was not saved`, error);
          this.records = { ...this.records, [key]: next };
        });
        this.update();
      } finally {
        const left = (this.progressing.get(key) ?? []).filter(
          (entry) => entry !== ran,
        );
        if (left.length) this.progressing.set(key, left);
        else this.progressing.delete(key);
      }
    });
  }
  /** Runs `step` after the agent's earlier changes have settled. */
  private queued<T>(key: AgentKey, step: () => Promise<T>) {
    const run = (this.changes.get(key) ?? Promise.resolve()).then(step);
    const tail = run.then(
      () => {},
      () => {},
    );
    this.changes.set(key, tail);
    void tail.then(() => {
      if (this.changes.get(key) === tail) this.changes.delete(key);
    });
    return run;
  }
  /** Saves `next` over `base` in the membership's own key, then keeps it.
   * Only this key: others may be another program's to change. A record
   * other than the agent's home record keeps no config, which is the
   * agent's, never one community's. */
  private async commit(
    key: AgentKey,
    base: AgentRecord | undefined,
    given: AgentRecord | null,
  ) {
    if (given === base) return;
    const next = given && key !== pubkeyOf(key) ? ownRecord(key, given) : given;
    if (next) await writeRecord(this.storage, next);
    else {
      if (this.storage.get(recordKey(key)) !== null)
        await removeRecord(this.storage, key);
      await removeSessionPrompts(this.storage, key);
      await removeStandaloneSessions(this.storage, key);
      await removeAttentionWakes(this.storage, key);
    }
    const { [key]: _, ...others } = this.records;
    this.records = next ? { ...others, [key]: next } : others;
  }
  /** The agent's timers' run state as its timers go by: saved, with the
   * progress still being saved. */
  private timersOf(key: AgentKey) {
    const record = this.records[key];
    const pending = this.progressing.get(key);
    if (!record || !pending) return record?.timers ?? EMPTY;
    return (
      pending.reduce((next, ran) => withProgress(next, ran) ?? next, record)
        .timers ?? EMPTY
    );
  }
  /** The agent's memberships, or every agent's, that were not deleted. */
  private liveRows(pubkey?: string) {
    return this.identities.filter(
      (identity) =>
        !identity.deleted &&
        (pubkey === undefined || identity.pubkey === pubkey),
    );
  }
  /** The agents a team in `origin` can have: its agents here, and its hosted
   * ones whose setup finished. */
  private teamAgents(origin: string) {
    return [
      ...this.liveRows().filter(
        (identity) => originOf(identity.relay) === origin,
      ),
      ...this.listedAgents(origin).filter(
        (agent) => agent.place === "hosted" && !agent.unfinished,
      ),
    ];
  }
  /** Who rosters in `origin` name: the agents a team there can have. Until
   * its agent records are read, which tell a hosted agent from one on another
   * device, a synced team homed there names its other members by npub. */
  private teammates(origin: string) {
    const agents = this.teamAgents(origin);
    if (this.listings.has(origin)) return agents;
    const known = new Set(
      [...this.identities, ...this.listedAgents(origin)].map(
        (agent) => agent.pubkey,
      ),
    );
    const unnamed = new Set(
      this.synced().flatMap(({ community, team }) =>
        community === origin
          ? team.members.filter((pubkey) => !known.has(pubkey))
          : [],
      ),
    );
    return [...agents, ...[...unnamed].map((pubkey) => ({ pubkey }))];
  }
  /** Whether its watches and timers wake it: while a plugin shows Attention,
   * and, for attention on the relay, once this session has its complete set. */
  private attentionRuns(key: AgentKey, record: AgentRecord) {
    return (
      this.attentionShown() &&
      (record.attentionStorage !== "relay" || this.attentionLive.has(key))
    );
  }
  /** Whether its watches and timers wait for this session to read its
   * attention on the relay; they run once it is read. */
  private attentionPending(key: AgentKey, record: AgentRecord) {
    return (
      this.attentionShown() &&
      record.attentionStorage === "relay" &&
      !this.attentionLive.has(key) &&
      // Without a channel it can use, nothing waits: nothing runs.
      !this.relayAttention.get(key)?.relay.lost()
    );
  }
  /** Why its attention on the relay is not current here, if it is not
   * (Reading attention, step 5): it is not read yet, can't be read, or may be stale. */
  private attentionProblem(key: AgentKey, record: AgentRecord) {
    if (record.attentionStorage !== "relay") return undefined;
    const relay = this.relayAttention.get(key)?.relay;
    if (!relay)
      return "This agent's attention is on its community; connect to read it";
    return (
      relay.problem() ??
      (this.attentionLive.has(key)
        ? undefined
        : "Reading this agent's attention from its community")
    );
  }
  /** Keeps one relay attention for each live agent whose attention is on the
   * relay, through the connection that hears it. */
  private reconcileAttention(identities: readonly Member[]) {
    const wanted = new Map<
      AgentKey,
      { identity: Member; binding: Binding | OwnConnection }
    >();
    for (const identity of identities) {
      const binding = this.hearerOf(identity);
      if (
        !identity.deleting &&
        binding &&
        this.alive(identity) &&
        this.recordOf(identity).attentionStorage === "relay"
      )
        wanted.set(identity.key, { identity, binding });
    }
    for (const [key, entry] of this.relayAttention)
      if (wanted.get(key)?.binding !== entry.binding) {
        entry.relay.dispose();
        this.relayAttention.delete(key);
        this.attentionLive.delete(key);
        this.attentionWritten.delete(key);
      }
    const native = this.native;
    for (const [key, { identity, binding }] of wanted) {
      const { session } = binding;
      // Its channel is its owner's, found from them on either connection.
      const channels = attentionChannels(session, identity.owner);
      if (this.relayAttention.has(key) || !native || !channels) continue;
      const relay = relayAttention({
        agent: identity.pubkey,
        find: (signal) =>
          channels.find(
            "agent-attention",
            agentSubject(identity.pubkey),
            signal,
          ),
        artifactSync: session.artifactSync,
        sync: (filter) => session.artifacts.sync(filter),
        follow: (channel, changed, revoked) =>
          session.artifacts.follow([channel], changed, () => revoked()),
        changed: (set) =>
          void this.applyRelaySet(key, set).then(
            () => {
              if (this.relayAttention.get(key)?.relay !== relay) return;
              // A set dropped while it was applied runs nothing: a resync or
              // lost access since then cleared it (Reading attention, step 5).
              if (relay.current() !== set) return;
              if (this.attentionLive.has(key)) return;
              this.attentionLive.add(key);
              this.update();
            },
            (error) =>
              console.warn(`Agent ${key} attention not applied`, error),
          ),
        reported: () => {
          // A dropped set runs nothing until a new one is applied.
          if (this.relayAttention.get(key)?.relay === relay && !relay.current())
            this.attentionLive.delete(key);
          this.update();
        },
        signal: binding.controller.signal,
      });
      this.relayAttention.set(key, { relay, binding });
    }
  }
  /** Mirrors `set` into the agent's record, still showing this device's
   * writes it does not show yet, until a minute after they were written. */
  private applyRelaySet(key: AgentKey, set: AttentionSet) {
    return this.change(key, (saved) => {
      // A record that moved off the relay, or is gone, stays as it is.
      if (saved?.attentionStorage !== "relay") return saved as AgentRecord;
      // Nor does a set dropped or replaced while this change waited its turn.
      if (this.relayAttention.get(key)?.relay.current() !== set) return saved;
      const now = Date.now();
      const written = new Map(
        [...(this.attentionWritten.get(key) ?? [])].filter(
          ([, { at }]) => now - at < WRITTEN_MS,
        ),
      );
      const shown = pendingSet(set, saved, written);
      for (const slug of shown.settled) written.delete(slug);
      if (written.size) this.attentionWritten.set(key, written);
      else this.attentionWritten.delete(key);
      return mirrored(saved, shown.set);
    });
  }
  /** The relay head of `slug` in the agent's attention, when it is on the
   * relay: this device's own write until the live set shows it. */
  private attentionRevision(key: AgentKey, slug: string) {
    if (this.records[key]?.attentionStorage !== "relay") return undefined;
    const head = this.relayAttention.get(key)?.relay.current()?.heads[slug]?.id;
    const own = this.attentionWritten.get(key)?.get(slug);
    return own?.heads.includes(head) ? own.head : head;
  }
  /** The relay attention an attention change of `key` saves to, and how
   * `writer` signs it there; throws when it can't be saved now. */
  private relayWriter(key: AgentKey, writer: "agent" | "owner") {
    const entry = this.relayAttention.get(key);
    const identity = this.liveMember(key);
    const native = this.native;
    if (!entry || !identity || !native)
      throw new Error(
        "This agent's attention is on its community; connect to change it",
      );
    // The owner signs only through the owner's own session, never through
    // an agent's connection.
    const owners = writer === "owner" ? this.bindingOf(identity) : undefined;
    if (writer === "owner" && owners?.viewer !== identity.owner)
      throw new Error(
        "Only the owner's session can save the owner's attention",
      );
    const { session, controller } = owners ?? entry.binding;
    const read = session.snapshotRead;
    const artifacts = session.configArtifactWriter;
    if (!read || (writer === "owner" && !artifacts))
      throw new Error("This community can't save attention");
    return {
      attention: entry.relay,
      io: {
        read,
        send:
          writer === "owner" && artifacts
            ? ownerSender(artifacts, controller.signal)
            : agentSender((event) => native.publish(identity, event)),
      },
    };
  }
  /** Stops its sessions, then saves a protection change for every membership. */
  private async changeProtection(
    pubkey: string,
    protecting: boolean,
    save: () => Promise<unknown>,
  ) {
    const members = this.identities.filter(
      (agent) => agent.pubkey === pubkey && !agent.deleted,
    );
    const agent = members[0];
    if (!agent) throw new Error("No such agent on this device");
    const type = this.types().find((type) => type.key === agent.type);
    if (!type?.retire)
      throw new Error(
        "This runtime cannot safely change protection while Buzz is open",
      );
    await runnersOf(this).retype(agent.key, agent.name, async () => {
      if (protecting)
        for (const member of members)
          if (await this.executions.inspect(member.key))
            throw new Error(
              "Plugin execution does not support protected agents",
            );
      for (const member of members) await type.retire?.(member.key);
      await save();
      await this.refresh();
    });
  }
  /** The owner's agents and defaults that plugin `provider` protects. Plugins
   * can change only their owner's, so a release covers no more. */
  private async protectedState(provider: string) {
    const owner = this.communities.snapshot().viewer;
    if (!owner) return { agents: [], defaults: undefined };
    const agents = new Map<string, AgentIdentity>();
    for (const agent of this.identities)
      if (
        !agent.deleted &&
        agent.owner === owner &&
        agent.protection?.provider === provider &&
        !agents.has(agent.pubkey)
      )
        agents.set(agent.pubkey, agent);
    const saved = await this.native?.protectionDefaults?.(owner);
    const defaults =
      saved?.defaults?.provider === provider
        ? { owner, revision: saved.revision }
        : undefined;
    return { agents: [...agents.values()], defaults };
  }
  async protectedBy(provider: string) {
    const { agents, defaults } = await this.protectedState(provider);
    const names = agents.map((agent) => agent.name);
    return defaults ? [...names, "new agents"] : names;
  }
  async releaseProtection(provider: string) {
    const { agents, defaults } = await this.protectedState(provider);
    if (!agents.length && !defaults) return;
    const native = this.native;
    const setProtection = native?.setProtection?.bind(native);
    const setDefaults = native?.setProtectionDefaults?.bind(native);
    if (!setProtection || !setDefaults)
      throw new Error("Native agent protection is unavailable");
    // Each agent's sessions stop before its binding clears, as any protection
    // change does; the first failure stops the release and the delete.
    for (const agent of agents)
      await this.changeProtection(agent.pubkey, false, () =>
        setProtection(
          agent.pubkey,
          agent.protectionRevision ?? 0,
          provider,
          null,
        ),
      );
    if (defaults)
      await setDefaults(defaults.owner, defaults.revision, provider, null);
  }
  /** The membership of this key, unless it was deleted. */
  private liveMember(key: AgentKey) {
    return this.identities.find(
      (identity) => identity.key === key && !identity.deleted,
    );
  }
  /** Each row as a membership, with its key. */
  private withKeys(rows: readonly AgentIdentity[]): readonly Member[] {
    return rows.map((row) =>
      Object.freeze({
        ...row,
        key: agentKey(
          row.pubkey,
          storedOrigin(row.relay) ?? row.relay,
          homeOf(row),
        ),
      }),
    );
  }
  /** The agent's home record, which keeps its config: as saved or, without
   * one, its type's defaults, kept in memory until a save stores them.
   * Without its type there are no defaults yet. */
  private settingsOf({ pubkey, type }: Pick<AgentIdentity, "pubkey" | "type">) {
    const kind = this.types().find((entry) => entry.key === type);
    if (!this.records[pubkey] && kind)
      try {
        this.records = { ...this.records, [pubkey]: defaults(pubkey, kind) };
      } catch (error) {
        console.warn(`Agent type ${type} has invalid defaults`, error);
      }
    return this.records[pubkey] ?? blank(pubkey);
  }
  /** The membership's settings as its owner and agent see them: its own
   * attention, starting with none, and the agent's config. */
  private recordOf(member: Member): AgentRecord {
    const settings = this.settingsOf(member);
    if (member.key === member.pubkey) return settings;
    const own = this.records[member.key] ?? blank(member.key);
    return { ...own, config: settings.config };
  }
  private retypePlan(
    identity: AgentIdentity,
    source: RegisteredAgentType | undefined,
    kind: RegisteredAgentType,
  ) {
    const saved = this.settingsOf(identity);
    // Its synced fields are its config's, not the local copy's.
    const record = {
      ...saved,
      config:
        this.editorConfig(identity, saved.config as object)?.config ??
        saved.config,
    };
    const carry = source?.carry?.(record.config) ?? {};
    const { config } = kind.defaults();
    const adopted = kind.adopt ? kind.adopt(carry, config) : config;
    const kept = kind.carry?.(adopted) ?? {};
    const keys = (Object.keys(carry) as (keyof Carry)[]).filter(
      (key) => carry[key] !== undefined,
    );
    const moved = keys.filter((key) => kept[key] === carry[key]);
    const dropped = keys.filter((key) => kept[key] !== carry[key]);
    const destinationSettings = new Map(
      kind.describeMigration?.(adopted).map((setting) => [setting.id, setting]),
    );
    const settings =
      source
        ?.describeMigration?.(record.config)
        .filter((setting) => setting.isOverride)
        .flatMap((setting) => {
          const next = destinationSettings.get(setting.id);
          if (
            next &&
            setting.unchangedKey !== undefined &&
            setting.unchangedKey === next.unchangedKey
          )
            return [];
          return [
            {
              id: setting.id,
              label: setting.label,
              outcome: next ? ("reset" as const) : ("dropped" as const),
            },
          ];
        }) ?? [];
    return {
      record,
      adopted,
      preview: {
        config: adopted,
        moved,
        dropped,
        settings,
      },
    };
  }
  private view(identity: Member, record: AgentRecord): Agent {
    const editor = this.editorConfig(identity, record.config as object);
    const executionBinding = this.executions.read(identity.key);
    const attentionProblem = this.attentionProblem(identity.key, record);
    return Object.freeze({
      key: identity.key,
      pubkey: identity.pubkey,
      name: identity.name,
      ...(identity.picture && { picture: identity.picture }),
      type: identity.type,
      owner: identity.owner,
      relay: identity.relay,
      place: "here",
      ...(identity.protection ? { protection: identity.protection } : {}),
      protectionRevision: identity.protectionRevision ?? 0,
      ...(executionBinding ? { executionBinding } : {}),
      attention: record.attention,
      skipped: record.skipped ?? EMPTY,
      timers: record.timers ?? EMPTY,
      ...(record.sourceRuns ? { sourceRuns: record.sourceRuns } : {}),
      attentionHistory: record.attentionHistory,
      attentionEnabled: this.attentionRuns(identity.key, record),
      ...(this.attentionPending(identity.key, record) && {
        attentionPending: true,
      }),
      ...(attentionProblem && { attentionProblem }),
      config: editor?.config ?? record.config,
      ...(editor && { configBase: editor.base }),
      ...(editor?.problem && { configProblem: editor.problem }),
      ...(this.archiveUnchecked(identity.key) && { archiveUnchecked: true }),
      ...(identity.deleting && { deleting: true }),
    });
  }
  /** What the agent starts with: its row, with each synced side's confirmed
   * copy over it. */
  /** The community whose config channel holds the agent's config: its home,
   * as every membership's row saved it, since that config applies in each
   * community it is in. Its other communities never discover, create or bind
   * one, so an Add can't split its config. */
  private configHome(agent: Pick<Agent, "pubkey" | "relay">) {
    const row = this.identities.find(
      (member) => member.pubkey === agent.pubkey,
    );
    return row ? homeOf(row) : (originOf(agent.relay) ?? "");
  }
  /** Whether the agent is still a member of its home community. */
  private homeRemains(pubkey: string) {
    return this.liveRows(pubkey).some((row) => row.key === pubkey);
  }
  /** Which config sides the agent has synced: its home community's binding. */
  private configBinding(
    agent: Pick<Agent, "pubkey" | "relay" | "owner">,
  ): ConfigBinding {
    const community = this.configHome(agent);
    const bound =
      this.bindingFor?.(agent as Agent) ??
      this.communityConfigs.get(community)?.binding(agent.pubkey) ??
      {};
    // A side once bound, or with a synced revision here, stays synced while
    // no channel is bound to it — after a restart, an archive, a channel
    // handover or with its home disconnected — so it starts from the copy
    // confirmed in its last channel, or blocks, never from the local row.
    const held = (side: Side) => {
      const unbound: Subject = {
        owner: agent.owner,
        community,
        subject: agent.pubkey,
        channel: "",
        type: SIDE_TYPE[side],
      };
      const channel = this.configStore.boundChannel(unbound);
      return channel !== undefined || this.configStore.hadVersion(unbound)
        ? {
            mode: "synced" as const,
            subject: { ...unbound, channel: channel ?? "" },
          }
        : undefined;
    };
    return Object.fromEntries(
      SIDES.flatMap((side) => {
        const entry = bound[side] ?? held(side);
        return entry ? [[side, entry]] : [];
      }),
    );
  }
  private resolve(
    agent: Pick<Agent, "pubkey" | "relay" | "type" | "owner">,
    local: unknown,
  ) {
    const binding = this.configBinding(agent);
    const { settings, instructions } = binding;
    // Its config syncs only through its home membership: without one, no
    // channel keeps the confirmed copy current.
    if (Object.keys(binding).length && !this.homeRemains(agent.pubkey))
      return {
        ok: false as const,
        state: "unavailable" as const,
        reason: "This agent left the community that keeps its config",
      };
    const type = this.types().find((type) => type.key === agent.type);
    let merge = type?.syncedSettings;
    if (settings && !merge && isSynced(this.configStore, settings)) {
      const { head } = this.configStore.state(settings.subject);
      if (!type || !head || settingsType(head) !== type.key)
        return {
          ok: false as const,
          state: "invalid" as const,
          reason: "This agent type has no synced settings",
        };
      // A harness change publishes its type even when its settings stay local.
      merge = { schema: {}, withSynced: (config) => config };
    }
    return resolveStart({
      store: this.configStore,
      local: local as object,
      agentType: agent.type,
      owner: agent.owner,
      ...(settings && merge
        ? {
            settings: {
              ...settings,
              schema: merge.schema,
              withSynced: merge.withSynced as (
                config: object,
                synced: Readonly<Record<string, string>>,
              ) => object,
            },
          }
        : {}),
      ...(instructions ? { instructions } : {}),
      teams: teamSources(this.syncedTeams, agent.owner, agent.pubkey),
    });
  }
  /** For an agent whose config syncs: its row with each synced side's
   * confirmed copy, as editors show it and running agents use it, and those
   * heads as the base a Save revises. Undefined while every side is local. */
  private editorConfig(identity: AgentIdentity, local: object) {
    const binding = this.configBinding(identity);
    const sides = SIDES.filter((side) =>
      isSynced(this.configStore, binding[side]),
    );
    if (!sides.length) return undefined;
    const base: ConfigBase = Object.fromEntries(
      sides.map((side) => {
        const subject = binding[side]?.subject;
        return [
          side,
          (subject && this.configStore.state(subject).head?.id) ?? null,
        ];
      }),
    );
    const resolved = this.resolve(identity, local);
    if (resolved.ok)
      return {
        config: resolved.config,
        base: Object.freeze(base),
        ...(resolved.synced && { synced: resolved.synced }),
      };
    // Without a usable confirmed copy, a synced side's local field is stale:
    // the editor shows the problem instead of it.
    const schema = this.configAgent(identity, local).schema ?? {};
    const stale = new Set(
      sides.flatMap((side) =>
        side === "instructions" ? ["instructions"] : Object.keys(schema),
      ),
    );
    return {
      config: Object.fromEntries(
        // Undefined while its type isn't registered here.
        Object.entries(local ?? {}).filter(([name]) => !stale.has(name)),
      ),
      base: Object.freeze(base),
      problem: resolved.reason,
    };
  }
  private configAgent(
    agent: Pick<Agent, "pubkey" | "name" | "type">,
    config: object,
  ): ConfigAgent {
    return {
      pubkey: agent.pubkey,
      name: agent.name,
      type: agent.type,
      config,
      schema: this.types().find((type) => type.key === agent.type)
        ?.syncedSettings?.schema,
    };
  }
  private archiveUnchecked(pubkey: string) {
    return this.unarchiving.has(pubkey) || undefined;
  }
  /** The live binding of the agent's community, if it has one now. */
  private bindingOf({ relay, owner }: Pick<AgentIdentity, "relay" | "owner">) {
    const origin = originOf(relay);
    const binding = origin ? this.bound.get(origin)?.binding : undefined;
    return binding?.scope === relayPartition(origin ?? "", owner)
      ? binding
      : undefined;
  }
  /** The connection an agent's own turns read, listen and publish through:
   * the one `connectAgent` made for it on a host that connects each agent as
   * itself, or else a view of its community's owner session, which every
   * agent of the community shares. Owner-side surfaces keep `bindingOf`. */
  private connectionOf(
    agent: Pick<Member, "key" | "relay" | "owner" | "pubkey">,
  ): AgentBinding | undefined {
    if (this.own) return this.own.get(agent.key)?.binding;
    const binding = this.bindingOf(agent);
    const relay = binding && this.bound.get(binding.origin)?.relay;
    if (!binding || !relay) return undefined;
    const views = this.views.get(binding) ?? new Map<string, AgentBinding>();
    this.views.set(binding, views);
    const view = views.get(agent.pubkey) ?? agentBinding(binding, relay, agent);
    views.set(agent.pubkey, view);
    return view;
  }
  private readonly views = new WeakMap<Binding, Map<string, AgentBinding>>();
  /** The agents connected as themselves, once one is: then every agent runs
   * only on its own connection. */
  private own?: Map<AgentKey, OwnConnection>;
  /** The relay the agent's turns read: its own, or its community's. */
  private relayOf(agent: Pick<Member, "key" | "relay">) {
    if (this.own) return this.own.get(agent.key)?.binding.relay;
    const origin = originOf(agent.relay);
    return origin ? this.bound.get(origin)?.relay : undefined;
  }
  /** Runs the agent on `live`, a session signed in as the agent itself,
   * rather than on its owner's; `memoryListing` lists its memory, which that
   * session cannot decrypt as the owner. Returns the disconnect. */
  #connectAgent(agent: OwnAgent, live: OwnLive) {
    const snapshot = live.relay.snapshot();
    if (
      pubkeyOf(agent.key) !== agent.pubkey ||
      snapshot.session !== live.session ||
      snapshot.viewer !== agent.pubkey ||
      snapshot.origin !== live.origin ||
      snapshot.scope !== live.scope ||
      (live.session.viewer !== undefined &&
        live.session.viewer !== agent.pubkey) ||
      agent.pubkey === agent.owner ||
      live.scope !== relayPartition(live.origin, agent.pubkey)
    )
      throw new Error("An agent's own connection must be signed in as it");
    if (!this.own) {
      const own = new Map();
      this.own = own;
      // The service's end closes every agent's own connection.
      this.ctx.effect(() => () => {
        for (const entry of own.values()) entry.close();
        own.clear();
      });
    }
    const own = this.own;
    // A replaced connection is swapped, not removed, so nothing sees the
    // agent stop and its turns carry on.
    const previous = own.get(agent.key);
    // Like an owner reload, a replacement listens from where the replaced
    // connection did, so replay and catch-up keep what was posted between.
    const start =
      previous?.scope === live.scope
        ? previous.start
        : Math.floor(Date.now() / 1000);
    const connection: Connection = { epoch: 0, start };
    const community = {
      origin: live.origin,
      scope: live.scope,
      viewer: agent.pubkey,
      session: live.session,
      controller: new AbortController(),
      connection,
    };
    const binding = agentBinding(
      community,
      live.relay,
      agent,
      live.memoryListing,
    );
    const stopLive = this.listen(
      binding,
      live.origin,
      connection,
      (heard) => heard.key === agent.key,
    );
    // Its relay disconnecting stops it, as `alive` reads; a relay that moves
    // to another session or identity ends this connection.
    const stopRelay = live.relay.subscribe(() => {
      const next = live.relay.snapshot();
      if (
        next.session !== live.session ||
        (next.status === "ready" &&
          (next.viewer !== agent.pubkey ||
            next.scope !== live.scope ||
            next.origin !== live.origin))
      )
        entry.stop();
      else this.update();
    });
    const close = () => {
      stopRelay();
      stopLive();
      entry.attending?.stop();
      entry.controlling?.stop();
      community.controller.abort();
    };
    const entry: OwnConnection = {
      binding,
      session: live.session,
      scope: live.scope,
      start,
      controller: community.controller,
      close,
      stop: () => {
        if (own.get(agent.key) !== entry) return;
        own.delete(agent.key);
        close();
        this.update();
      },
    };
    own.set(agent.key, entry);
    previous?.close();
    // Its row may be unchanged, but its relay is new.
    if (!this.update()) this.notify();
    // A watch held on the replaced session's roster may already be confirmed
    // here, and no roster change would come to release it.
    if (previous)
      runnersOf(this).releaseHeld((heard) => heard.key === agent.key);
    // Its listener starts connected, so no reconnect refreshes what a replaced
    // session may have missed.
    void this.coreMemory.refresh(agent.key);
    return entry.stop;
  }
  /** Tells gateway routing each local membership and the community ID its
   * live relay session's transport read. Hosted agents never route there. */
  private syncGateway(identities: readonly Member[]) {
    if (!gatewayRoutes.configured) return;
    const types = new Map(this.types().map((type) => [type.key, type]));
    const present = new Set<AgentKey>();
    for (const identity of identities) {
      const origin = originOf(identity.relay);
      if (identity.deleting || !origin || types.get(identity.type)?.remote)
        continue;
      const binding = this.bindingOf(identity);
      present.add(identity.key);
      gatewayRoutes.setMembership({
        key: identity.key,
        origin,
        owner: identity.owner,
        pubkey: identity.pubkey,
        community: binding && {
          id: binding.communityId,
          session: binding.session,
        },
      });
    }
    for (const key of this.gatewayKeys)
      if (!present.has(key)) gatewayRoutes.removeMembership(key);
    this.gatewayKeys = present;
  }
  /** Whether the agent stays running: it is the viewer's, and its community is
   * joined and not disconnected. A reconnect does not stop it. */
  private alive({ key, relay, owner }: Member) {
    if (this.own) {
      const status = this.own.get(key)?.binding.relay.snapshot().status;
      return !!status && status !== "disconnected";
    }
    const origin = originOf(relay);
    const entry = origin ? this.bound.get(origin) : undefined;
    return (
      owner === this.communities.snapshot().viewer &&
      !!entry &&
      entry.relay.snapshot().status !== "disconnected"
    );
  }
  /** A running agent, in any community. */
  private agent(key: AgentKey) {
    return this.state.running.find((agent) => agent.key === key);
  }
  /** Drops the reload markers that hold `session`, once it is replaced. */
  private forgetReload(session: RelaySession | undefined) {
    for (const [key, held] of this.reloaded)
      if (held === session) this.reloaded.delete(key);
  }
  /** Whether the running agent's community is reloading in place: still
   * connecting or retrying, not settled in a refusal or a final error. */
  private reloading(key: AgentKey) {
    const agent = this.agent(key);
    const snapshot = agent && this.relayOf(agent)?.snapshot();
    return (
      !!snapshot &&
      (!!this.own || agent.owner === this.communities.snapshot().viewer) &&
      !!snapshot.reloading &&
      (snapshot.status !== "error" || !!snapshot.retrying)
    );
  }
  /** Asks the agent's live socket to prove itself now, even if a probe
   * answered moments ago, and resolves once it is connected and answered, or
   * rejects when `signal` aborts. Across an in-place reload it follows the
   * replacement session, and waits until it knows the agent's membership of
   * `channel`; with no session, and no reload to bring one, it rejects. */
  private recheck(agent: Agent, channel: string, signal: AbortSignal) {
    const relay = this.relayOf(agent);
    return new Promise<void>((resolve, reject) => {
      let session: RelaySession | undefined;
      let stopLive: (() => void) | undefined;
      let stopChannels: (() => void) | undefined;
      let done = false;
      const end = (settle: () => void) => {
        if (done) return;
        done = true;
        stopLive?.();
        stopChannels?.();
        for (const stop of stops) stop?.();
        signal.removeEventListener("abort", aborted);
        settle();
      };
      const aborted = () => end(() => reject(signal.reason));
      const update = () => {
        const next = this.connectionOf(agent)?.session;
        if (!next) {
          if (!this.reloading(agent.key))
            end(() => reject(new Error("No live session to recheck")));
          return;
        }
        if (next !== session) {
          stopLive?.();
          stopChannels?.();
          session = next;
          // Subscribed first, so an answer that comes at once is not missed.
          stopLive = next.live.subscribe(update);
          stopChannels = next.channels.subscribeList(update, {
            traffic: false,
          });
          next.checkLive(true);
        }
        // An update can beat the wake tick: a sleep since the socket proved
        // itself sends it a fresh probe first.
        this.probeAfterSleep();
        const live = next.live.snapshot();
        if (
          live.status === "connected" &&
          !live.checking &&
          this.known(agent, channel)
        )
          end(resolve);
        // A socket that ended for good will not prove itself.
        else if (live.status === "error" || live.status === "unavailable")
          end(() => reject(new Error("The live connection is down")));
      };
      // Runs after the community's own listener rebinds it; an agent's own
      // connection is swapped through the service, not its old relay.
      const stops = [this.subscribe(update), relay?.subscribe(update)];
      if (signal.aborted) return aborted();
      signal.addEventListener("abort", aborted, { once: true });
      update();
    });
  }
  /** Whether the agent's membership of `channel` is settled: a reload's
   * channels are only cached until read again, and one absent from a list
   * still loading, or read only in part, may yet arrive. */
  private known(agent: Agent, channel: string) {
    const event = { tags: [["h", channel]] };
    if (this.member(agent, event) === undefined) return false;
    if (this.channelOf(agent, event)) return true;
    const list = this.connectionOf(agent)?.session.channels.list();
    return list?.status === "ready" && list.coverage !== "partial";
  }
  /** Sends each live socket a probe on the first call after a sleep. */
  private probeAfterSleep() {
    if (!this.woke()) return;
    // A sleep can be shorter than the focus check's freshness window.
    for (const { binding } of this.bound.values())
      binding?.session.checkLive(true);
    for (const { session } of this.own?.values() ?? []) session.checkLive(true);
  }
  /** The agent, while its community's session is live to run it in. */
  private ready(key: AgentKey) {
    const agent = this.agent(key);
    return agent && this.connectionOf(agent) ? agent : undefined;
  }

  /** Reads the agent list from native. Every change is made there first and
   * then read back here, so the list has one source; Retry reads it again. */
  async refresh() {
    if (!this.native) return;
    const turn = ++this.listed;
    await this.readList(this.native, turn);
    // A newer read replaced this one: wait until one at least as new lands.
    while (this.listSettled < turn)
      await new Promise<void>((resolve) => {
        this.listWaiters.push(resolve);
      });
  }

  private settleList(turn: number) {
    if (turn > this.listSettled) this.listSettled = turn;
    for (const wake of this.listWaiters.splice(0)) wake();
  }

  private async readList(native: AgentsNative, turn: number) {
    try {
      const rows = await native.list();
      // A newer list is on its way; this one may predate a change.
      if (turn !== this.listed) return;
      // One still joining, or a Join a crash cut short, is no membership.
      const identities = this.withKeys(rows.filter((row) => !row.joining));
      this.identities = identities;
      for (const identity of identities) {
        if (identity.deleted) continue;
        const draft = this.importDrafts.get(identity.pubkey);
        if (!draft || draft.type !== identity.type) continue;
        if (!this.records[identity.pubkey])
          this.records = { ...this.records, [identity.pubkey]: draft.record };
        this.importDrafts.delete(identity.pubkey);
      }
      // A read that succeeds ends the failure the last one reported.
      const { error: _, ...state } = this.state;
      this.state = Object.freeze({ ...state, status: "ready" });
      // Settings whose agent is gone, or that a community it left kept, do
      // nothing. Its home record keeps its config while it is anywhere.
      const live = new Set(
        identities
          .filter((saved) => !saved.deleted)
          .flatMap((saved) => [saved.key, saved.pubkey]),
      );
      const gone = Object.keys(this.records).filter(
        (key) => !live.has(key) && !this.reclaiming.has(key),
      );
      for (const key of gone)
        void this.change(key, () => null).catch((error) =>
          console.warn(`Agent ${key} settings were not removed`, error),
        );
      // Nor do change requests, which would hold review slots unseen.
      this.updates = this.updates.filter((request) => live.has(request.agent));
      // A deleted agent leaves its teams; the teams stay.
      if (
        this.teamList.some((team) =>
          team.members.some((pubkey) => !live.has(pubkey)),
        )
      )
        void this.writeTeams(
          this.teamList.map((team) => ({
            ...team,
            members: team.members.filter((pubkey) => live.has(pubkey)),
          })),
        ).catch((error) => console.warn("Agent teams were not saved", error));
    } catch (error) {
      if (turn !== this.listed) return;
      this.state = Object.freeze({
        ...this.state,
        status: "error",
        error: message(error),
      });
    }
    try {
      this.watch();
      this.update();
      this.notify();
      this.sync();
    } finally {
      this.settleList(turn);
    }
  }

  /** Brings the relay in line with the saved identities: publishes each name
   * its community lacks, and finishes Delete where connected. Each step
   * is safe to repeat; what fails is tried again on the next refresh or connect. */
  private sync() {
    for (const [origin, { binding }] of this.bound) {
      if (!binding) continue;
      if (this.listings.has(origin)) this.list(origin, binding);
      else void this.readListings(origin, binding);
    }
    const native = this.native;
    for (const identity of this.identities) {
      if (!originOf(identity.relay)) continue;
      if (!identity.deleted)
        native
          ?.publishProfile(identity)
          .catch((error) =>
            console.warn(
              `Agent ${identity.name} profile was not published`,
              error,
            ),
          );
      else {
        const binding = this.bindingOf(identity);
        if (binding) this.cleanup(identity, binding);
      }
    }
  }
  /** Starts the cleanup of a membership deleted under the old order, or
   * whose Delete or Remove stopped short of dropping it, unless one is
   * running or a re-import or add is taking it back. Its key there is gone,
   * so it can be imported or added again, and nothing tells whether someone
   * added it back to a channel since: it only drops the record and the row. */
  private cleanup(member: Member, binding: Binding) {
    const { key } = member;
    if (
      this.reclaiming.has(key) ||
      this.reclaiming.has(member.pubkey) ||
      this.cleaning.has(key)
    )
      return;
    const stop = new AbortController();
    const done = this.clean(member, binding, stop.signal).finally(() =>
      this.cleaning.delete(key),
    );
    this.cleaning.set(key, { stop, done });
  }
  /** Stops running cleanups before a re-import or add takes a membership
   * back, `target` naming it by key, or every one of an agent by its pubkey,
   * and keeps new ones from starting until the import or add ends. Resolves
   * once every write they started has settled; none starts after the stop. */
  private async reclaim(target: string) {
    this.reclaiming.add(target);
    const running = [...this.cleaning].filter(
      ([key]) => key === target || pubkeyOf(key) === target,
    );
    for (const [, cleanup] of running)
      cleanup.stop.abort(new Error("The agent was taken back"));
    await Promise.all(running.map(([, cleanup]) => cleanup.done));
  }
  /** Deletes a deleted membership's record, then drops its row. A re-import's
   * stop holds through signing, while a publish already started settles, so
   * the deletion never lands on the record of an agent taken back. */
  private async clean(member: Member, binding: Binding, stopped: AbortSignal) {
    const { pubkey, relay } = member;
    const signal = AbortSignal.any([
      binding.controller.signal,
      AbortSignal.timeout(CLEANUP_TIMEOUT_MS),
    ]);
    const fence = AbortSignal.any([signal, stopped]);
    const stillDeleted = async () => {
      const saved = (await this.native?.list())?.filter(
        (identity) => identity.pubkey === pubkey && identity.relay === relay,
      );
      fence.throwIfAborted();
      if (!saved?.length || saved.some((identity) => !identity.deleted))
        throw new Error("The agent was taken back");
    };
    try {
      await stillDeleted();
      await deleteAgentRecord(
        binding.session,
        binding.viewer,
        pubkey,
        signal,
        stopped,
      );
      this.unlist(originOf(relay) ?? "", pubkey);
      await this.native?.forget(member);
      await forgetConversationInstructions(this.storage, member.key);
      await forgetConversationSections(this.storage, member.key);
      await this.refresh();
      // So the community's agent choices no longer offer it.
      await binding.session.agentChoices.refresh(true, { fresh: true });
    } catch (error) {
      if (!fence.aborted) console.warn("Deleted agent cleanup stopped", error);
    }
  }

  /** Connects the selected community, where agents are made, and each one
   * the viewer has an agent in, deleted ones included so their cleanup can
   * finish; lets go of the rest. */
  private watch() {
    const { viewer, selected } = this.communities.snapshot();
    const origins = new Set<string>();
    const shown = viewer && originOf(selected ?? "");
    if (shown) origins.add(shown);
    for (const identity of this.identities) {
      const origin = identity.owner === viewer && originOf(identity.relay);
      if (!origin) continue;
      origins.add(origin);
      // Its home keeps its config, which its Delete archives even after it
      // left there.
      const home = originOf(homeOf(identity));
      if (home) origins.add(home);
    }
    // Left, or left and joined again with a new session.
    for (const [origin, entry] of this.bound)
      if (!origins.has(origin) || this.communities.open(origin) !== entry.relay)
        this.unbind(origin);
    for (const origin of origins) {
      if (this.bound.has(origin)) continue;
      const relay = this.communities.open(origin);
      if (!relay) continue;
      this.bound.set(origin, {
        relay,
        stop: relay.subscribe(() => this.bind(origin)),
      });
      this.bind(origin);
    }
  }
  /** Tries each unselected community whose connection failed again, since
   * nobody is there to press its Retry; its agents wait on it. Checks config
   * support again where its check failed. */
  private reconnect() {
    const selected = originOf(this.communities.snapshot().selected ?? "");
    const now = Date.now();
    for (const [origin, entry] of this.bound)
      if (
        origin !== selected &&
        entry.relay.snapshot().status === "error" &&
        now - (entry.retried ?? 0) >= RETRY_MS
      ) {
        entry.retried = now;
        entry.relay.retry();
      }
    for (const [origin, { binding }] of this.bound)
      if (
        typeof binding?.support === "object" &&
        now - binding.support.failed >= RETRY_MS
      )
        void this.startConfig(origin, binding);
  }
  private unbind(origin: string) {
    const entry = this.bound.get(origin);
    this.forgetReload(entry?.binding?.session);
    if (entry?.binding) this.stranded.delete(entry.binding.scope);
    this.bound.delete(origin);
    this.mentionListeners.forget(origin);
    this.listings.delete(origin);
    this.edits.delete(origin);
    entry?.stop();
    entry?.binding?.stopLive();
    entry?.binding?.attending?.stop();
    entry?.binding?.controlling?.stop();
    entry?.binding?.controller.abort();
    this.communityConfigs.get(origin)?.dispose();
    this.communityConfigs.delete(origin);
  }
  private bind(origin: string) {
    const entry = this.bound.get(origin);
    if (!entry) return;
    const snapshot = entry.relay.snapshot();
    const live =
      snapshot.status === "ready" &&
      !snapshot.cached &&
      snapshot.scope &&
      snapshot.origin &&
      snapshot.viewer
        ? {
            scope: snapshot.scope,
            origin: snapshot.origin,
            viewer: snapshot.viewer,
            session: snapshot.session,
            communityId: snapshot.communityId,
            controller: new AbortController(),
          }
        : undefined;
    const changed =
      entry.binding?.session !== live?.session ||
      entry.binding?.scope !== live?.scope;
    if (changed) {
      this.forgetReload(entry.binding?.session);
      if (entry.binding) this.stranded.delete(entry.binding.scope);
      entry.binding?.stopLive();
      entry.binding?.attending?.stop();
      entry.binding?.controlling?.stop();
      entry.binding?.controller.abort();
      this.listings.delete(origin);
      this.edits.delete(origin);
      this.communityConfigs.get(origin)?.dispose();
      this.communityConfigs.delete(origin);
      // A reload for the same viewer listens from where its last session
      // did, so replay and catch-up keep what was posted in between.
      const { listened } = entry;
      const resumed =
        entry.reloading &&
        listened &&
        listened.viewer === live?.viewer &&
        listened.scope === live?.scope
          ? listened
          : undefined;
      const start = resumed?.start ?? Math.floor(Date.now() / 1000);
      const mentionStart =
        resumed?.mentionStart ??
        (live &&
          this.mentionListeners.recover(
            origin,
            live.viewer,
            live.scope,
            start,
          ));
      if (live) {
        entry.listened = {
          viewer: live.viewer,
          scope: live.scope,
          start,
          ...(mentionStart !== undefined && { mentionStart }),
        };
        this.mentionListeners.remember(origin, {
          viewer: live.viewer,
          scope: live.scope,
          start: mentionStart ?? start,
        });
      }
      const connection: Connection = {
        epoch: 0,
        start,
        ...(mentionStart !== undefined && { mentionStart }),
      };
      entry.binding = live && {
        ...live,
        connection,
        stopLive: this.listen(liveOf(live.session), origin, connection),
      };
      if (live) {
        replyInvocationIntents.set(
          live.session,
          this.sessionAdmissions.invocationIntent,
        );
        live.controller.signal.addEventListener(
          "abort",
          () => replyInvocationIntents.delete(live.session),
          { once: true },
        );
        if (this.native) this.bindFolderFallback(live);
      }
    }
    // Disconnecting stops its agents even when no binding changed.
    this.update();
    // Its sync reads the community's agent records too.
    if (changed && entry.binding) {
      this.sync();
      this.refreshCore(
        (agent) =>
          originOf(agent.relay) === origin && !this.own?.has(agent.key),
      );
      void this.startConfig(origin, entry.binding);
    }
  }

  private bindFolderFallback(live: {
    viewer: string;
    scope: string;
    session: RelaySession;
    controller: AbortController;
  }) {
    const { signal } = live.controller;
    folderFallbackAdmissions.set(
      live.session,
      (event, target: MissingFolderFallback) => {
        const agent = this.agent(target.agent);
        const type = this.types().find((kind) => kind.key === agent?.type);
        if (
          signal.aborted ||
          !agent ||
          !this.liveMember(target.agent) ||
          agent.owner !== live.viewer ||
          event.pubkey !== live.viewer ||
          this.relay(target.agent)?.snapshot().session !== live.session ||
          !type?.turnFolderFallback ||
          type.remote ||
          this.executionBinding(target.agent) ||
          !addressesFallbackAgent(event, target)
        )
          throw new Error("The agent's local folder fallback is unavailable");
        return () =>
          saveFolderFallback(
            executionStorage(this.storage),
            live.scope,
            event,
            target,
          ).catch(() => {
            throw new TurnFolderError("fallback-session-unavailable");
          });
      },
    );
    signal.addEventListener(
      "abort",
      () => folderFallbackAdmissions.delete(live.session),
      { once: true },
    );
  }

  /** Brings up the community's config channels when config sync is on and
   * its relay passes the support check; a replaced binding drops it. */
  private async startConfig(origin: string, binding: Binding) {
    binding.support = "checking";
    const config = await communityConfig(
      {
        session: binding.session,
        owner: binding.viewer,
        community: origin,
        store: this.configStore,
        teams: this.syncedTeams,
        info: (signal) => nativeRelayInfo(origin, signal),
        changed: () => {
          // A sync mode can change with no row changing: status lines read
          // it, so this notifies once even then.
          const teams = this.teamsChanged();
          if (!this.update() && !teams) this.notify();
        },
        // A new snapshot, so open History lists read their version again.
        historyChanged: () => {
          this.state = Object.freeze({ ...this.state });
          this.notify();
        },
      },
      binding.controller.signal,
    ).catch(() => undefined);
    if (this.bound.get(origin)?.binding !== binding) return config?.dispose();
    if (!config) {
      binding.support =
        config === null ? "unsupported" : { failed: Date.now() };
      this.notify();
      return;
    }
    delete binding.support;
    this.communityConfigs.set(origin, config);
    this.update();
    void this.moveTeams(origin);
  }

  /** Delivers the session's live events, and retries what failed whenever its
   * connection recovers, which happens within the same session. A subscription
   * that comes back, after a reconnect or a failed route, first sends its
   * recent history again: what in it is new since this listener started was
   * missed while it was down, and is delivered now (`seen` drops the rest).
   * Older history is catch-up's, not replay's. */
  private listen(
    live: Pick<AgentBinding, "session" | "subscribeLive" | "subscribeRoster">,
    origin: string,
    connection: Connection,
    // A community session never runs an agent connected as itself.
    heard = (agent: Agent) =>
      originOf(agent.relay) === origin && !this.own?.has(agent.key),
  ) {
    const { session } = live;
    let connected = session.live.snapshot().status === "connected";
    let proven = connected && !session.live.snapshot().checking;
    const since = connection.start;
    if (connected) Object.assign(connection, { epoch: 1, since });
    const stopEvents = live.subscribeLive(
      (batch) => runnersOf(this).dispatch(batch, heard, since),
      { replay: true },
    );
    const stopStatus = session.live.subscribe(() => {
      const now = session.live.snapshot().status === "connected";
      if (now !== connected) {
        // Catch-up reads what this connect may have missed, up to now.
        connection.epoch += now ? 1 : 0;
        connection.since = now ? Math.floor(Date.now() / 1000) : undefined;
      }
      if (now && !connected) {
        this.sync();
        this.refreshCore(heard);
        void this.moveTeams(origin, true);
      }
      connected = now;
      // Timers held while the socket was unproven start now, not next tick.
      const wasProven = proven;
      proven = now && !session.live.snapshot().checking;
      if (proven && !wasProven) runnersOf(this).tick();
      runnersOf(this).catchUp(false);
    });
    // A roster the relay confirms decides the events held for it.
    const stopRosters = live.subscribeRoster(() =>
      runnersOf(this).releaseHeld(heard),
    );
    return () => {
      stopEvents();
      stopStatus();
      stopRosters();
    };
  }

  /** Refreshes the cached `core` memory of each running agent a connection
   * hears, which may have changed elsewhere while it was not connected. */
  private refreshCore(heard: (agent: Agent) => boolean) {
    for (const agent of this.state.running)
      if (heard(agent)) void this.coreMemory.refresh(agent.key);
  }

  // Joins identities, records and the connections into the running and visible
  // agents, and keeps one runner per saved agent. Runners outlive edits and
  // reconnects; one is retired only when its agent is deleted or its Remove
  // starts, and its run is aborted when the agent's type is replaced.
  /** Rebuilds the snapshot's rows; true when it notified. */
  private update(interruptedChanged = false) {
    let notified = false;
    const identities = this.identities.filter((identity) => !identity.deleted);
    // First, so the views show each relay attention's state.
    this.reconcileAttention(identities);
    const alive: Agent[] = [];
    for (const identity of identities) {
      if (!this.alive(identity)) continue;
      const record = this.recordOf(identity);
      // Reuse the frozen agent while nothing visible changed, so subscribers see
      // a stable snapshot.
      const prior =
        this.agent(identity.key) ??
        this.state.agents.find(
          (agent) => agent.key === identity.key && agent.deleting,
        );
      const editor = this.editorConfig(identity, record.config as object);
      if (identity.key === identity.pubkey) {
        this.followType(identity);
        this.followRecommendedHarness(identity);
      }
      alive.push(
        prior &&
          prior.name === identity.name &&
          prior.picture === identity.picture &&
          prior.type === identity.type &&
          prior.protectionRevision === (identity.protectionRevision ?? 0) &&
          JSON.stringify(prior.executionBinding) ===
            JSON.stringify(this.executions.read(identity.key)) &&
          prior.attention === record.attention &&
          prior.skipped === (record.skipped ?? EMPTY) &&
          prior.timers === (record.timers ?? EMPTY) &&
          prior.sourceRuns === record.sourceRuns &&
          prior.attentionHistory === record.attentionHistory &&
          prior.attentionEnabled === this.attentionRuns(identity.key, record) &&
          !!prior.attentionPending ===
            this.attentionPending(identity.key, record) &&
          prior.attentionProblem ===
            this.attentionProblem(identity.key, record) &&
          sameConfig(prior, editor?.config ?? record.config, editor?.base) &&
          prior.configProblem === editor?.problem &&
          prior.archiveUnchecked === this.archiveUnchecked(identity.key) &&
          prior.deleting === identity.deleting
          ? prior
          : this.view(identity, record),
      );
    }
    // An unfinished Delete or Remove stays listed, but nothing runs it: its
    // types' plugins stop what they keep for it.
    const running = alive.filter((agent) => !agent.deleting);
    const selected = originOf(this.communities.snapshot().selected ?? "");
    const agents = [
      ...alive.filter(
        (agent) => originOf(agent.relay) === selected && this.bindingOf(agent),
      ),
      ...this.listedAgents(selected),
    ];
    runnersOf(this).reconcile(
      identities
        .filter((identity) => !identity.deleting)
        .map(({ key, pubkey, relay, type, owner, protectionRevision }) => ({
          key,
          pubkey,
          relay,
          type,
          protectionRevision,
          scope: relayPartition(originOf(relay) ?? relay, owner),
        })),
      new Map(this.types().map((type) => [type.key, type])),
    );
    this.syncGateway(identities);
    const left = runnersOf(this).interrupted();
    // Only the copy that holds an agent may resume or forget its turns.
    const held = running.filter(
      (agent) => left.has(agent.key) && runnersOf(this).runs(agent.key),
    );
    this.autoResume(held);
    const interrupted = held.filter((agent) => !this.autoSaving.has(agent.key));
    const same = (next: readonly Agent[], prior: readonly Agent[]) =>
      next.length === prior.length &&
      next.every((agent, index) => agent === prior[index]);
    const syncsTeams = !!selected && this.communityConfigs.has(selected);
    if (
      !same(agents, this.state.agents) ||
      !same(running, this.state.running) ||
      interruptedChanged ||
      !same(interrupted, this.state.interrupted) ||
      syncsTeams !== !!this.state.syncsTeams
    ) {
      this.state = Object.freeze({
        ...this.state,
        agents: freezeArray(agents),
        running: freezeArray(running),
        interrupted: freezeArray(interrupted),
        syncsTeams,
      });
      this.notify();
      notified = true;
    }
    // A reload's agents wait for its session's gateway check once it is ready.
    for (const [origin, bound] of this.bound) {
      const { reloading, status, session } = bound.relay.snapshot();
      if (reloading) bound.reloading = true;
      else if (bound.reloading) {
        delete bound.reloading;
        for (const agent of running)
          if (originOf(agent.relay) === origin && status === "ready" && session)
            this.reloaded.set(agent.key, session);
      }
    }
    // A community reloading in place keeps its agents held meanwhile.
    runnersOf(this).resume(
      new Set(
        running
          .filter(
            (agent) => this.connectionOf(agent) || this.reloading(agent.key),
          )
          .map((a) => a.key),
      ),
    );
    this.announce();
    runnersOf(this).catchUp(false);
    this.attend(running);
    this.control(running);
    for (const [origin, config] of this.communityConfigs)
      void config.attach(
        running
          .filter(
            (agent) =>
              agent.key === agent.pubkey &&
              this.configHome(agent) === origin &&
              !this.retyping.has(agent.pubkey),
          )
          .map((agent) =>
            this.configAgent(
              agent,
              (this.records[agent.pubkey] ?? agent).config as object,
            ),
          ),
      );

    return notified;
  }

  /** Keeps live, in each community, the channels that the enabled watches
   * of the agents this copy runs name, so a watch also hears a public channel
   * the owner has not joined. A watch of "all" hears what the session already
   * listens to. A copy that does not hold an agent leaves its channels out. */
  private attend(running: readonly Agent[]) {
    const wanted = new Map<Binding | OwnConnection, Set<string>>();
    for (const target of this.hearing()) wanted.set(target, new Set());
    for (const agent of running) {
      const channels = this.hearerOf(agent);
      const ids = channels && wanted.get(channels);
      if (!ids || !agent.attentionEnabled || !runnersOf(this).runs(agent.key))
        continue;
      for (const { value } of Object.values(agent.attention))
        if (value.type === "event" && value.enabled && value.channels !== "all")
          for (const id of value.channels) ids.add(id);
    }
    for (const [binding, ids] of wanted) {
      const key = JSON.stringify([...ids].sort());
      if (binding.attending?.key === key) continue;
      // The new set goes in before the old one goes out, so a channel in
      // both keeps its live route.
      const previous = binding.attending;
      if (ids.size)
        binding.attending = { key, stop: binding.session.attend([...ids]) };
      else delete binding.attending;
      previous?.stop();
    }
  }

  /** Each connection that hears agents' watched channels and control frames:
   * the community sessions, and every agent's own connection. */
  private hearing() {
    const targets: (Binding | OwnConnection)[] = [];
    for (const { binding } of this.bound.values())
      if (binding) targets.push(binding);
    for (const entry of this.own?.values() ?? []) targets.push(entry);
    return targets;
  }
  /** The connection that hears `agent`'s watches and Stop: its own, on a
   * host that connects it as itself, or else its community's. */
  private hearerOf(agent: Pick<Member, "key" | "relay" | "owner">) {
    return this.own ? this.own.get(agent.key) : this.bindingOf(agent);
  }

  /** Hears, in each community, the owner's control frames to the agents this
   * copy runs there, so Stop on the owner's other devices reaches their turns.
   * A copy that does not hold an agent leaves it out, and stays silent. */
  private control(running: readonly Agent[]) {
    const native = this.native;
    const wanted = new Map<Binding | OwnConnection, Map<string, Agent>>();
    for (const target of this.hearing()) wanted.set(target, new Map());
    for (const agent of running) {
      const binding = this.hearerOf(agent);
      const agents = binding && wanted.get(binding);
      if (agents && runnersOf(this).runs(agent.key))
        agents.set(agent.pubkey, agent);
    }
    for (const [binding, agents] of wanted) {
      const key = JSON.stringify([...agents.keys()].sort());
      if (binding.controlling?.key === key) continue;
      const previous = binding.controlling;
      const listen = binding.session.controlAgents;
      const { decodeControl: decode, answerControl: answer } = native ?? {};
      const { work, interrupt } = this.localActivity.reader;
      if (agents.size && listen && decode && answer && interrupt)
        binding.controlling = {
          key,
          stop: listen([...agents.keys()], (event) => {
            const to = event.tags.find(([name]) => name === "p")?.[1];
            const member = to === undefined ? undefined : agents.get(to);
            if (!member) return;
            remoteStop(event, binding.scope, {
              decode: (frame) => decode(member, frame),
              work,
              interrupt,
              answer: (result) => answer(member, result),
            }).catch((error: unknown) =>
              console.warn("Stop from another device was not answered", error),
            );
          }),
        };
      else delete binding.controlling;
      previous?.stop();
    }
  }

  /** Tells each community which agents this copy runs there: online every
   * minute while it does, and offline once it stops, unless another copy took
   * over. Offline is best effort; the relay lets a lapsed online expire. */
  private announce() {
    const online = new Map<string, Set<string>>();
    for (const agent of this.state.running) {
      const origin = originOf(agent.relay);
      if (origin && this.bindingOf(agent) && runnersOf(this).runs(agent.key))
        online.set(origin, (online.get(origin) ?? new Set()).add(agent.pubkey));
    }
    for (const origin of this.presence.keys())
      if (!this.bound.has(origin)) this.presence.delete(origin);
    // Hosted agents send no presence; each community shows them by type.
    const remote = this.types().flatMap((type) =>
      type.remote ? [type.key] : [],
    );
    for (const { binding } of this.bound.values())
      binding?.session.presence?.remoteRuntimes?.(remote);
    const now = Date.now();
    for (const [origin, entry] of this.bound) {
      const binding = entry.binding;
      if (!binding || this.announcing.has(origin)) continue;
      const next = online.get(origin) ?? new Set<string>();
      const prior = this.presence.get(origin);
      const same = prior?.session === binding.session;
      if (same && prior.unable) continue;
      // Another copy that took an agent over says it is online; offline from
      // this one could arrive after that, so forget it was online here.
      // Each pubkey said online here is one membership's, the one here.
      const keyOf = (pubkey: string) =>
        this.identities.find(
          (identity) =>
            identity.pubkey === pubkey &&
            !identity.deleted &&
            originOf(identity.relay) === origin,
        )?.key;
      const was = new Set(
        [...(prior?.online ?? [])].filter((pubkey) => {
          const key = keyOf(pubkey);
          return next.has(pubkey) || !key || !runnersOf(this).yielded(key);
        }),
      );
      if (prior && was.size < prior.online.size)
        this.presence.set(origin, { ...prior, online: was });
      const gone = [...was].filter((pubkey) => !next.has(pubkey));
      const due = !same || now - prior.at >= PRESENCE_MS;
      const changed =
        gone.length > 0 || [...next].some((pubkey) => !was.has(pubkey));
      if (!changed && (!due || !next.size)) continue;
      this.announcing.add(origin);
      const sent = { session: binding.session, online: next, at: now };
      this.presence.set(origin, sent);
      void (async () => {
        for (const [status, agents] of [
          ["offline", gone],
          ["online", [...next]],
        ] as const)
          for (let at = 0; at < agents.length; at += PRESENCE_BATCH)
            if (
              !(await binding.session.publishAgentPresence(
                status,
                agents.slice(at, at + PRESENCE_BATCH),
                binding.controller.signal,
              ))
            )
              return false;
        return true;
      })()
        .then((ok) => {
          if (ok || this.presence.get(origin) !== sent) return;
          console.warn("Agent presence cannot be sent on this connection");
          this.presence.set(origin, { ...sent, unable: true });
        })
        .catch((error) => {
          if (binding.controller.signal.aborted) return;
          console.warn("Agent presence was not sent", error);
          // Try again sooner than the minute, but not every tick.
          if (this.presence.get(origin) === sent)
            this.presence.set(origin, {
              ...sent,
              at: Date.now() - PRESENCE_MS + RETRY_MS,
            });
        })
        .finally(() => this.announcing.delete(origin));
    }
  }
  private notify() {
    const failures = this.state.running.flatMap((agent) =>
      runnersOf(this).watchReadFailures(agent),
    );
    const prior = this.state.watchReadFailures;
    if (
      failures.length !== prior?.length ||
      failures.some((failure, index) => failure !== prior[index])
    )
      this.state = Object.freeze({
        ...this.state,
        watchReadFailures: freezeArray(failures),
      });
    for (const listener of this.listeners) listener();
  }
  /** The event's channel as the agent's community knows it, if at all. */
  private channelOf(agent: Agent, event: Pick<RelayEvent, "tags">) {
    const channel = event.tags.find((tag) => tag[0] === "h")?.[1];
    const channels = this.connectionOf(agent)?.session.channels;
    if (!channel || !channels) return undefined;
    return (
      channels.list().channels.find((item) => item.id === channel) ??
      channels.get?.(channel) ??
      this.inbox(agent.key)?.channel(channel)
    );
  }
  private contextForMention(agent: Agent, channel: string, event: RelayEvent) {
    if (
      !this.mentionContexts.snapshot().length ||
      event.kind !== 9 ||
      event.pubkey !== agent.owner ||
      !hasEventProof(event) ||
      threadReference(event)
    )
      return;
    const channels = event.tags.filter(([tag]) => tag === "h");
    if (channels.length !== 1 || channels[0]?.[1] !== channel) return;
    const summary = this.channelOf(agent, event);
    if (
      !summary ||
      summary.id !== channel ||
      summary.cached ||
      (summary.channelType !== "stream" && summary.channelType !== "forum") ||
      !hasMember(summary.members, agent.pubkey) ||
      !hasMember(summary.members, agent.owner)
    )
      return;
    return mentionContext(
      this.mentionContexts.snapshot,
      Object.freeze({
        agent: agent.key,
        communityOrigin: communityDestination(agent.relay).url,
        channel,
        event,
      }),
    );
  }
  /** Whether the agent is in the event's channel, by its relay-signed roster.
   * An event with no channel, or whose roster is unknown, is in none. A
   * roster only loaded from disk decides nothing (undefined): the agent may
   * have been removed or added since it was saved, so the event waits until
   * the relay confirms it. */
  private member(
    agent: Agent,
    event: Pick<RelayEvent, "tags">,
  ): boolean | undefined {
    const summary = this.channelOf(agent, event);
    if (summary?.cached) return undefined;
    return hasMember(summary?.members, agent.pubkey);
  }
  /** Whether the agent may read the event's channel: it is in it, or the
   * channel is public, as its relay-signed metadata says, and neither hidden
   * nor a DM, so the relay lets anyone read it. The stream is the owner's,
   * so a watch, even of "all", hears only what the agent itself could read.
   * For an agent not in the channel, metadata not yet read, or only loaded
   * from disk, decides nothing (undefined): the channel may have turned
   * public or private since. */
  private reads(
    agent: Agent,
    event: Pick<RelayEvent, "tags">,
  ): boolean | undefined {
    const member = this.member(agent, event);
    if (member !== false) return member;
    const summary = this.channelOf(agent, event);
    if (summary?.metadataCached || summary?.metadataPending) return undefined;
    return (
      summary?.visibility === "public" &&
      !summary.hidden &&
      summary.channelType !== "dm"
    );
  }
  /** Whether the event's channel is a DM of exactly the agent and one other,
   * by the same roster. A group DM, or one whose roster is unknown, is not. */
  private dm(agent: Agent, event: RelayEvent) {
    const summary = this.channelOf(agent, event);
    return (
      summary?.channelType === "dm" &&
      summary.members?.length === 2 &&
      summary.members.includes(agent.pubkey)
    );
  }
}

/** An old Buzz team's copy for one owner in one community (`scope`), the same
 * from every import. */
async function importedTeamId(team: OldTeam, scope: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${team.id}\n${scope}`),
  );
  return `beta-${bytesToHex(new Uint8Array(digest))}`;
}

/** As harness Delete does: leaves every channel, then archives the identity so
 * it drops out of member lists and mention suggestions. Rejects unless each is
 * confirmed. */
async function leaveCommunity(
  session: RelaySession,
  pubkey: string,
  signal: AbortSignal,
  leave: (channelId: string) => Promise<unknown>,
  owner?: OwnerConsent,
) {
  await removeAgentFromChannels(session, pubkey, signal, leave);
  await archiveAgent(session, pubkey, signal, owner);
}
/** `text` ending as a sentence, to go inside a longer message. */
function sentence(text: string) {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
/** After a finished Delete, rereads the shared agent choices, superseding any
 * read begun before it, so their inventory no longer offers it; then forgets
 * it as the main agent so the next available one is saved in its place. */
async function handOnMainAgent(session: RelaySession, pubkey: string) {
  await session.agentChoices.refresh(true, { fresh: true });
  forgetDefaultAgent(pubkey);
  await clearDeletedDefaultAgent(session, session.scope, pubkey);
}
/** Settles once the session's channel list is discovered; rejects when its
 * discovery fails or `signal` aborts. */
function listed(channels: RelaySession["channels"], signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let off = () => {};
    const check = () => {
      const { status } = channels.list();
      if (!signal.aborted && (status === "idle" || status === "loading"))
        return;
      off();
      signal.removeEventListener("abort", check);
      if (signal.aborted) reject(signal.reason);
      else if (status === "ready") resolve();
      else reject(new Error("Channels are not discovered yet."));
    };
    signal.addEventListener("abort", check, { once: true });
    off = channels.subscribeList(check);
    check();
  });
}

/** The membership's community, as its owner knows it. */
/** The origin of the agent's home community, as native saved it on the row:
 * the community it was first in, where its membership's key is its pubkey. */
function homeOf(row: Pick<AgentIdentity, "relay" | "home">) {
  const relay = row.home ?? row.relay;
  return storedOrigin(relay) ?? relay;
}
/** A synced team change that stopped, as its owner reads it. */
function teamOutcome(result: TeamResult, name: (pubkey: string) => string) {
  const list = (pubkeys: readonly string[]) => pubkeys.map(name).join(", ");
  return [
    result.error,
    result.added.length && `Added ${list(result.added)}.`,
    result.removed.length && `Removed ${list(result.removed)}.`,
    result.failed && `Stopped at ${name(result.failed)}.`,
    result.skipped.length && `Not tried: ${list(result.skipped)}.`,
    result.uncertain
      ? "The last change had no answer and may still take effect; reopen the team to see where it stands."
      : (result.added.length || result.removed.length) &&
        "Reopen the team to continue.",
  ]
    .filter(Boolean)
    .join(" ");
}
const MOVING = "This team is moving to its community; try again shortly";
/** A move found a different copy of the team already in its community. */
class TeamConflict extends Error {}
function hostOf({ relay }: Pick<AgentIdentity, "relay">) {
  return originOf(relay) ? new URL(relay).host : relay;
}
function stillArchived(name: string) {
  return `${name} is still archived in this community, so it stays out of member lists and mentions there.`;
}
/** Unarchives an identity the owner may, as re-import does for one a Delete's
 * cleanup archived. False when it stays archived. */
async function unarchive(
  archives: RelaySession["archives"],
  pubkey: string,
): Promise<boolean> {
  // The archive cache is not live; this needs a read started now.
  await archives.ensure();
  await archives.refresh();
  // A community without archives cannot have archived it. A session closed
  // meanwhile reads as "unknown" below, never as nothing to unarchive.
  if (!archives.supported) return true;
  const state = archives.state(pubkey);
  if (state === "not-archived") return true;
  // An unfinished read says nothing, least of all "not archived".
  if (state === "unknown") throw new Error("Archive state is unknown");
  const signal = AbortSignal.timeout(20_000);
  if (!archives.writable) return false;
  if (!(await archives.consent(pubkey, signal))) {
    // A session closed during the check also refuses; that settles nothing.
    if (archives.state(pubkey) === "unknown")
      throw new Error("Archive check was interrupted");
    return false;
  }
  await archives.request("unarchive", pubkey, signal);
  return true;
}

/** What History says of a revert's save. */
function revertOutcome(result: Saved): RevertOutcome {
  switch (result.status) {
    case "saved":
    case "accepted-unavailable":
      return { status: "accepted" };
    case "unknown":
      return { status: "uncertain", message: result.message };
    default:
      return { status: "refused", message: saveProblem(result) };
  }
}
/** What a synced side's Save that didn't save tells the editor. */
function saveProblem(result: Saved) {
  switch (result.status) {
    case "conflict":
    case "superseded":
      return "This config changed elsewhere; your edit is kept. Reopen to see the current version.";
    case "accepted-unavailable":
      return "Saved, but the current version couldn't be read back.";
    case "unknown":
      return `It may or may not have saved: ${result.message}`;
    case "refused":
      return result.message;
    default:
      return "";
  }
}

/** The agent type a synced settings head is for. */
function settingsType(head: RelayEvent) {
  const { agentType } = headFields(head);
  return typeof agentType === "string" ? agentType : undefined;
}
/** Whether a running agent's view still shows `config` and `base`: a fresh
 * synced copy equal to the shown one keeps the view. */
const sameConfig = (prior: Agent, config: unknown, base?: ConfigBase) =>
  (prior.config === config ||
    JSON.stringify(prior.config) === JSON.stringify(config)) &&
  JSON.stringify(prior.configBase) === JSON.stringify(base);

/** Whether a synced copy has a local team's name, instructions and members. */
function sameTeam(copy: Team, local: Team) {
  return (
    copy.name === local.name &&
    copy.instructions === local.instructions &&
    copy.members.length === local.members.length &&
    local.members.every((pubkey) => copy.members.includes(pubkey))
  );
}

/** The NIP-AP channels `owner` made, read through `session`: an agent's
 * attention channel is found from its owner, the one who made it (Find). */
function attentionChannels(session: RelaySession, owner: string) {
  if (!session.relayAuthor) return undefined;
  return createConfigChannels(session, owner, {
    read:
      session.snapshotRead ??
      (() => Promise.reject(new Error("Relay reads are unavailable"))),
    relayAuthor: session.relayAuthor,
  });
}
