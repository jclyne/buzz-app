import type { ArtifactSummaryReader } from "../relay/artifact-summaries";
import type { VerifiedProfileAuthority } from "../relay/verified-profile";
import type { PublishOptions } from "../../buzz-mcp/client";
import type { AgentMessageDelivery } from "./message-delivery";
import type { MemoryDelete, MemoryWrite } from "../../buzz-mcp/memory-write";
import type {
  AgentModelSettings,
  AgentModelSettingsContext,
  AgentModelSettingsReadout,
} from "./model-settings";
import type {
  AgentSessionAssociation,
  AgentSessionRouter,
  AgentSessionSource,
  RoutedInvocation,
} from "./session-admission";
import type { MentionPlacement, MentionPlacer } from "./mention-placement";
import type { MentionContextSource } from "./mention-context";
import type {
  AgentExecution,
  AgentExecutionBinding,
  AgentExecutionProvider,
  AgentExecutionSession,
} from "./execution";
import type { JsonValue } from "../navigation/targets";
import type { ExternalScope } from "./external-connection";
import type { HarnessKit } from "../agent-harness/kit";
import type { HostMcpServer, NipOaAuthorization } from "../host/service";
import type {
  AgentProtection,
  ProtectionBinding,
} from "../agent-protection/service";
import type { StepOrigin } from "./local-activity";
import type { SettingsSchema, Subject } from "./agent-config";
import type { Mode } from "./agent-start";
import type { ConfigBase, Side } from "./community-config";
import type { Expected, SnapshotRead } from "./agent-config-artifacts";
import type { revertTemplate, SettingsCheck } from "./agent-config-history";
import type { RevertOutcome } from "./AgentConfigHistory";
import type { PanelSubview } from "../panels/PanelSubview";
import type { AgentSaveButton } from "./AgentSaveButton";
import type { useOpenTranscript } from "./OpenedConversation";
import type { TranscriptPanel } from "./TranscriptPanel";
import type { PluginNote } from "./plugin-notes";
import type { RecommendedCandidate } from "./recommended";
import type {
  AgentSettingsProposal,
  AgentSettingsProposalSupport,
} from "./settings-proposal";
import type { WorkspaceInventory, WorkspaceSummary } from "./workspace-lookup";
import type {
  AgentHook,
  AgentHookContext,
  AgentHookDispatchOptions,
} from "./hooks";
import type { AgentReads } from "./reads";
import type { AgentToolProvider } from "./tool-operation";
import type { SectionChoices } from "../agent-harness/sections/choices";
import type { ComponentType, ReactNode } from "react";
import type { DefinedIcon } from "../../shared/design-system/icons";
import type { Contribution } from "../../plugins/contributions";
import type { SyncState } from "./team-migration";
import type { Communities } from "../communities/service";
import type { ChannelSummary, SessionBranch } from "../relay/contracts";
import type { RelayEvent } from "../relay/events";
import type { RelaySession } from "../relay/session";
import type { ModelRouter, TurnPick } from "./model-routes";
import type { channelTabs } from "../../bundled/channels/useChannelTabState";
import type { RelayData } from "../relay/service";
import type {
  AttentionObject,
  AttentionValue,
  EventWatch,
  Interest,
  TimerState,
  TimerWatch,
} from "./attention";
import type { AttentionSpend } from "./attention-spend";
import type {
  ClassifierAvailability,
  Shown,
  WakeFilter,
  WakeList,
  WakeSummary,
  WatchFilter,
  WatchSummary,
  WriteOptions,
} from "./attention-objects";
import type { ClassifierOutcome } from "./classifier";
import type {
  McpInherited,
  McpList,
  McpStatus,
  McpTransport,
} from "./mcp-servers";
import type {
  AgentEventTemplate,
  AgentMedia,
  AgentUpload,
  Carry,
  GitAuth,
  PortableAgents,
  PortSource,
} from "./native";
import type { MentionRefusal } from "./owner-attestation";
import type { AgentKey } from "./membership";
import type { AgentStore } from "./state";
import type { AgentRecord, SkippedObject, Team } from "./store";
import type { AddedTool } from "../../buzz-mcp/session-tools";
import type { DefaultAgentControl } from "../solo/default-agent";
import type { AgentPlugins } from "../../plugins/requests";
import type { DeviceSettings } from "../../shared/device-settings";
import type { TurnContext } from "./gateway/contract";
import type { BlockedReason, EligibleRoute } from "./gateway/route";
import type { ImportedAttention } from "./snapshot-attention";

/** Where an agent runs: `here`, with its key on this device; `hosted`, by its
 * type's provider; or `elsewhere`, on another of the owner's devices. Only an
 * agent here has attention, timers and config; the others never run here. */
export type AgentPlace = "here" | "hosted" | "elsewhere";
/** One of the viewer's agents, in the community at `relay`. An agent may be
 * in several communities, each with an `Agent` of its own. */
export type Agent<Config = unknown> = Readonly<{
  /** Its membership in this community, which names it in every call here
   * and keys whatever is kept for it, such as its sessions. */
  key: AgentKey;
  /** Its identity, the same in each of its communities. */
  pubkey: string;
  name: string;
  /** Its picture in this community. */
  picture?: string;
  /** The agent type's key, `pluginId/typeId`. */
  type: string;
  owner: string;
  relay: string;
  place: AgentPlace;
  /** A hosted agent its provider made whose setup has not finished; `finish`
   * continues it. */
  unfinished?: true;
  /** Why its last Delete stopped after it was archived (or its community
   * archives nothing) and its provider couldn't remove it; `removeFromBuzz`
   * then takes it out of Buzz without its provider. */
  strandedError?: string;
  /** Imported, but whether it is still archived in its community could not
   * be checked; `unarchive` tries again. */
  archiveUnchecked?: true;
  /** Its Delete, or its Remove from this community, did not finish: it is
   * stopped here until that runs again. */
  deleting?: true;
  protection?: ProtectionBinding;
  protectionRevision?: number;
  /** Saved execution selection for this membership on this device. */
  executionBinding?: AgentExecutionBinding;
  attention: Readonly<Record<string, AttentionObject>>;
  /** Stored attention objects that are invalid or over a limit, by slug. */
  skipped: Readonly<Record<string, SkippedObject>>;
  /** Run state of its timers, by slug; written only by the runtime. */
  timers: Readonly<Record<string, TimerState>>;
  sourceRuns?: Readonly<Record<string, string>>;
  attentionHistory?: AgentRecord["attentionHistory"];
  /** Whether its watches and timers wake it: true while a plugin shows
   * Attention. Off keeps every object. */
  attentionEnabled: boolean;
  /** Attention is shown, but its attention is on the relay and this session
   * has not read its complete set yet: its watches and timers wait, and each
   * watch keeps its checkpoint, so it catches up from there once the set is
   * read. Attention off would move each checkpoint to now instead. */
  attentionPending?: true;
  /** Why the attention shown may not be its current attention: on the relay,
   * while this device is still reading it or can't. */
  attentionProblem?: string;
  /** Its type's settings, the same in each of its communities. */
  config: Config;
  /** The synced head each synced side's editor opens; Save revises it. */
  configBase?: ConfigBase;
  /** Why a synced side can't be read here; its field is then not shown. */
  configProblem?: string;
}>;
export type AgentChange<Config = unknown> = Readonly<{
  name?: string;
  /** An HTTPS image URL; `null` or empty removes the picture. */
  picture?: string | null;
  config?: Config;
  /** @deprecated A no-op: Attention runs for every agent while a plugin
   * shows it. Still stored, but nothing reads it. */
  attentionEnabled?: boolean;
  /** Slug to new value; `null` deletes the object. */
  attention?: Readonly<Record<string, AttentionValue | null>>;
  /** Rejects an Attention edit if any displayed object changed before saving. */
  attentionExpected?: Readonly<Record<string, AttentionObject>>;
  /** Sets only a watch's enabled state, if the displayed object is still current. */
  watchEnabled?: Readonly<
    Record<string, Readonly<{ enabled: boolean; expected: AttentionObject }>>
  >;
  /** Timers in `attention` to start over: a new schedule from their
   * `armed_at`, with no occurrences used. */
  restart?: readonly string[];
  /** The `configBase` of the agent the editor opened: Save revises it. */
  base?: ConfigBase;
}>;
/** What a type's read-only peek receives. */
export type AgentPeekProps<Config = unknown> = { agent: Agent<Config> };
export type AgentSettingsHost = Readonly<{
  /** A labelled Type control supplied only by the Agents build view.
   * An optional provider action sits beside the harness choice. */
  typeControl?: (dirty: boolean, action?: ReactNode) => ReactNode;
  /** Host-owned type change committed with the target type's settings draft. */
  pendingSave?: (config?: unknown) => Promise<void>;
  /** Validate the final model and thinking pair in an owner review. */
  proposedModelOrEffort?: boolean;
  /** This owner review was seeded with an agent-proposed Huddle voice. */
  proposedVoice?: boolean;
}>;
/** What each of a type's settings tabs receives. A type writes only its own
 * config; the app owns the name and attention. */
/** The message's conversation a profile was opened from: its channel, and its
 * thread root when the message had one. Which session that is stays the type's
 * own rule. */
export type AgentConversation = Readonly<{
  channelId: string;
  rootId?: string;
  /** A routed invocation has its own session even for a shared-scope agent. */
  invocation?: true;
}>;
/** A panel's ask for a conversation's transcript. `opening` identifies it: a
 * new number is a new opening, even of the conversation already shown. */
export type TranscriptRequest = Readonly<{ opening: number; done(): void }>;
export type AgentViewProps<Config = unknown> = {
  agent: Agent<Config>;
  /** Where the agent was opened from, when it was opened from a conversation. */
  conversation?: AgentConversation;
  /** Present while the panel asks to show that conversation's transcript
   * first: an Activity tab does so if it knows it then, or once its lookup
   * finds it unless the reader acts first, and calls `done` once it has
   * decided, so the panel asks only once. */
  initialTranscript?: TranscriptRequest;
  /** Closes the panel showing the tab. */
  close?: () => void;
  /** Opens a channel, or a thread by its root, in the agent's community;
   * absent where the host can't open one. */
  openConversation?: (channelId: string, threadRootId?: string) => void;
  /** Replaces the type's whole config. Spread `agent.config` to change one
   * field, or tabs that each save a part will erase each other's fields. A
   * hosted type's tabs save to its provider instead; for them this rejects.
   * A tab that reconciles incoming config can supply its matching configBase;
   * otherwise the host retains the last revision it opened or saved. */
  save(config: Config, options?: { base: ConfigBase }): Promise<void>;
  /** Host identity/retype framing for a Settings tab. Other surfaces omit it. */
  settingsHost?: AgentSettingsHost;
  /** Optional presentation split for providers that declare splitSettings. */
  settingsSection?: "identity" | "runtime";
};
/** What a type's part of the New agent dialog receives: the new agent's
 * starting config, from `defaults`, to fill in. The app owns its key, name and
 * picture around it. */
export type AgentCreateProps<Config = unknown> = {
  /** Existing agent when editing saved config or rendering a library card. */
  agent?: Agent<Config>;
  openSettings?: () => void;
  /** Model fields may use the compact card treatment in the library. */
  modelAppearance?: "glass-ghost" | "inverted";
  /** Reports whether the displayed provider/model selection is usable, including defaults. */
  onReadyChange?: (ready: boolean) => void;
  /** Hide effort editing in streamlined connection setup. */
  showEffort?: boolean;
  config: Config;
  /** `suggested` fills choices the person has not made yet, such as a
   * provider's recommended model, without counting as a started draft.
   * The creation dialog honors it for CreateConfiguration. */
  onChange(config: Config, options?: { suggested?: boolean }): void;
  disabled: boolean;
};
export type AgentTab<Config = unknown> = Readonly<{
  id: string;
  title: string;
  /** Lets the Agents build view place host-owned Type controls in this tab. */
  role?: "settings" | "activity";
  /** Supports separate identity and runtime settings presentations. */
  splitSettings?: boolean;
  /** Reconciles incoming config and supplies its matching save base. Keeps
   * this editor mounted through config unavailability to preserve drafts. */
  reconcilesConfig?: boolean;
  component: ComponentType<AgentViewProps<Config>>;
}>;
/** A tab a plugin adds to the settings of every agent shown on this device,
 * whatever its type or place, or only those `when` accepts: a tab for local
 * agents only says so in its `when`. It reads the agent and saves through the
 * plugin's own `agents`. */
export type AgentAddedTab = Readonly<{
  id: string;
  title: string;
  component: ComponentType<{
    agent: Agent;
    /** Opens a link, such as a profile, where the tab is shown; false when it
     * can't there. Absent where the tab can open nothing. */
    open?: ((target: string) => boolean) | undefined;
    /** Whether `open` can open this link, so the tab shows it as text if not. */
    canOpen?: ((target: string) => boolean) | undefined;
  }>;
  /** Whether the tab shows for this agent; absent, it shows for each. */
  when?: (agent: Agent) => boolean;
  /** Calls `listener` when `when` may answer differently. */
  subscribe?: (listener: () => void) => () => void;
}>;
export type RegisteredAgentAddedTab = Contribution<AgentAddedTab>;
/** A tab a plugin adds to the agent avatar picker, after its own tabs. The
 * source paints the strip under the picker's preview and picks a seed with
 * `choose`. The host calls `image` once for that pick, shows the result,
 * uploads that same result on Save and stores the uploaded URL, so a saved
 * avatar stays an ordinary image without the plugin. */
export type AgentAvatarSource = Readonly<{
  id: string;
  /** The tab's accessible name and tooltip. */
  title: string;
  /** The tab's icon. */
  icon: ReactNode;
  /** The picture for a seed `choose` gave: a PNG, JPEG, GIF or WebP as a
   * Blob or `data:` URL, under 380 KiB. One seed always gives one picture.
   * If it rejects or takes too long, Save refuses with its error until the
   * user picks again. */
  image(seed: string): Promise<Blob | string>;
  component: ComponentType<{
    /** The agent's name as typed so far. */
    name: string;
    /** This picker's pick from this source, if any: the seed last given to
     * `choose`, from the moment it was given. */
    seed: string | undefined;
    disabled: boolean;
    /** Picks the avatar for `seed`, of 1 to 256 characters. The newest pick
     * wins; the same seed again keeps its picture. Ignored once the tab is
     * gone. */
    choose(seed: string): void;
  }>;
}>;
export type RegisteredAgentAvatarSource = Contribution<AgentAvatarSource>;
/** Standing instructions a plugin gives every turn of every agent this copy
 * of the app runs, or of those `when` accepts, while the plugin is on. */
export type AgentInstructions = Readonly<{
  id: string;
  /** Sent with every turn, so keep it short: at most 4 KB (UTF-8). */
  text: string;
  /** Whether the agent's turns get them; absent, every agent's do. Asked as
   * each turn's prompt is built. A `when` that throws leaves out only these. */
  when?: (agent: Agent) => boolean;
}>;
/** Instructions for one turn, with the plugin that gave them. */
export type TurnInstructions = Readonly<{ plugin: string; text: string }>;
/** One instruction block an agent's next turn carries. `text` is what the
 * owner wrote or a plugin gave; `section` is that text framed as the turn
 * carries it. */
export type AgentInstructionBlock = Readonly<
  { text: string; section: string } & (
    | {
        /** The Solo chat's Canvas. An agent-written one ranks below the base
         * instructions. */
        kind: "canvas";
        writer: "owner" | "agent";
      }
    /** The agent's own instructions, from its settings. */
    | { kind: "agent" }
    /** The `<team>` sections for the teams it is on. */
    | {
        kind: "team";
        teams: readonly Readonly<{ id: string; name: string }>[];
      }
    /** Its `core` memory, which it keeps itself. */
    | { kind: "memory" }
    /** Standing instructions an active plugin gives every turn
     * (`addInstructions`), or those a plugin gave this conversation. */
    | {
        kind: "plugin" | "conversation";
        plugin: Readonly<{ id: string; name: string }>;
      }
  )
>;
/** A base instructions section that is not its default text here. */
export type AgentInstructionSection = Readonly<{ id: string; title: string }>;
/** The instruction blocks the owner's agent's next turn in one conversation
 * carries. `elsewhere`: it builds its turns where it runs, so this device
 * cannot show them. */
export type AgentInstructionBlocks =
  | Readonly<{ place: "elsewhere" }>
  | Readonly<{
      place: "here";
      /** The populated blocks, in the order its prompt carries them. */
      blocks: readonly AgentInstructionBlock[];
      /** A Solo chat: its turns carry its Canvas when it has one. */
      solo: boolean;
      /** Whether the Canvas could be read: false when a Solo chat's Canvas
       * did not load in the time a turn waits for it. */
      canvasKnown: boolean;
      /** Its `core` memory: null for none (its turns then carry a prompt to
       * start one, not a block), undefined when it could not be read. */
      memory: string | null | undefined;
      /** Its base Buzz instructions here. */
      base: Readonly<{
        /** The sections the owner changed (`off: false`) or turned off. */
        owner: readonly (AgentInstructionSection & { off: boolean })[];
        /** The sections the plugin that manages this conversation replaced. */
        plugin?: Readonly<{
          id: string;
          name: string;
          sections: readonly AgentInstructionSection[];
        }>;
        /** The full base instructions as its turns here carry them. */
        text: string;
      }>;
    }>;
/** A plugin's text for one section of the base prompt in a conversation it
 * manages, and whether a prompt built now uses it. */
export type ConversationSection = Readonly<{
  text: string;
  applied: boolean;
  reason?: "owner" | "protected" | "target" | "community";
}>;
/** One of an agent's conversation sessions on this device. Without `root` it
 * is the channel's one session: a channel-scoped agent's, a DM's or a Solo
 * chat's; with it, the thread's. `at` is when it last took in a message
 * or ended a turn, in milliseconds. `status` is the type's latest
 * observation of it while running here, such as "Working", "Idle" or a
 * failed turn's outcome; absent means unobserved, not idle. */
export type AgentSession = Readonly<{
  channelId: string;
  root?: string;
  community?: true;
  at?: number;
  status?: string;
}>;
/** Read-only: reading never starts, stops or changes a session. */
export type AgentSessions = Readonly<{
  list(agent: AgentKey): readonly AgentSession[];
  /** For a harness whose `list` can be behind its sessions, because it reads
   * them in the background or one is starting: resolves once `list` names
   * the conversation's session, if it has one or one is starting, and
   * rejects when they cannot be read. */
  ready?(agent: AgentKey, conversation: string): Promise<void>;
  /** For a harness whose `list` forgets old sessions: whether the harness
   * itself holds history for the conversation, in the agent's workspace.
   * Rejects when it cannot be read. */
  history?(agent: Agent, conversation: string): Promise<boolean>;
  subscribe(listener: () => void): () => void;
}>;
/** Token counts as the harness reported them. An absent count is unknown, not
 * zero. `input` excludes the cache counts; together they are the prompt. */
export type TokenCounts = Readonly<{
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  /** Of `cacheWrite`, those cached for an hour rather than five minutes. */
  cacheWrite1h?: number;
}>;
/** One model request of a session, as the harness recorded it. */
export type UsageObservation = Readonly<{
  /** The harness's id for the request, when it records one; unique within
   * the session. */
  requestId?: string;
  /** When the harness recorded the request, in milliseconds. */
  at: number;
  model: string;
  tokens: TokenCounts;
  /** USD the harness itself recorded, and how it says it got it, e.g.
   * goose's `estimated`; absent when it records none. */
  cost?: Readonly<{ usd: number; source: string }>;
}>;
/**
 * A snapshot of one harness session an agent ran on this device: all its
 * usage, its descendants' (subagents') included, so a consumer never adds a
 * child session again. `channelId` and `root` say where in Buzz it started,
 * when the session records it.
 *
 * A snapshot without `gaps` is complete: it replaces whatever a consumer kept
 * for the session. An incomplete one should leave the consumer's previous
 * snapshot in place and report the gap. A session missing from a later read
 * is not deleted: its source may be gone, not its usage.
 */
export type SessionUsage = Readonly<{
  /** The harness's own session id, opaque to others. */
  id: string;
  /** The gateway/launcher session id saved beside this harness session, when present. */
  launcherSessionId?: string;
  /** Equal for two reads that saw the same usage. Opaque and unordered: it
   * says whether a snapshot changed, not which is newer. */
  revision: string;
  /** What the read could not see, e.g. a subagent's vanished file. */
  gaps: readonly string[];
  channelId?: string;
  root?: string;
  title?: string;
  /** The key of the standalone turn that started it (`timer/ID`, `watch/ID`,
   * `catch-up/ID` or `source/ID`), as `runOnce` was given it. Left out when
   * it did not start from one, or the harness does not say. */
  wake?: string;
  startedAt: number;
  lastAt: number;
  observations: readonly UsageObservation[];
}>;
/** A conversation to wake an agent in, and what to tell it there. `root` is
 * the thread's root event id; leave it out for a Solo chat. `topLevel` wakes
 * it at the top level of a channel that is not a Solo chat, as a watch on the
 * whole channel does; without it, such a wake has no conversation. */
export type AgentWake = Readonly<{
  channel: string;
  root?: string;
  topLevel?: true;
  text: string;
}>;
/** The conversation a self-handoff came from: no channel for a watch's or
 * timer's standalone turn. `external` for an external app acting as the
 * agent, which has no conversation of its own. */
export type HandoffSource = Readonly<
  { channel?: string; root?: string } | { external: true }
>;
/** A wake the agent sends itself, `from` another of its conversations. */
export type AgentHandoff = AgentWake & Readonly<{ from: HandoffSource }>;
/** Filing a conversation in one of the owner's workspaces. */
export type WorkspacePlacement = Readonly<{
  status: "filed" | "not-filed" | "unconfirmed";
  error?: string;
}>;
/** Who will be in a conversation the agent is about to create. */
export type WorkspaceAudience = Readonly<{
  members: readonly string[];
  open: boolean;
}>;
/** A new conversation's kind: a Solo chat with the members it names, or a
 * team channel. */
export type WorkspaceChat = Readonly<
  { solo: true; members: readonly string[] } | { solo: false }
>;
/** A workspace's defaults for a new conversation in it. */
export type WorkspaceDefaults = Readonly<{
  canvas: string;
  agents: readonly string[];
  /** Default agents not available here, left out of the create. */
  skipped: readonly string[];
}>;
/** Run-only access to the owner's sidebar workspaces, for conversations the
 * owner can see. */
export type Workspaces = Readonly<{
  list(
    signal: AbortSignal,
  ): Promise<readonly Readonly<{ id: string; name: string }>[]>;
  conversations(
    workspace: string,
    includeArchived: boolean,
    signal: AbortSignal,
  ): Promise<WorkspaceInventory>;
  locate(
    channel: string,
    signal: AbortSignal,
  ): Promise<WorkspaceSummary | null>;
  /** As New chat for a Solo chat with `members`, or New channel. */
  defaults(
    workspace: string,
    chat: WorkspaceChat,
    signal: AbortSignal,
  ): Promise<WorkspaceDefaults>;
  prepare(
    workspace: string,
    audience: WorkspaceAudience,
    signal: AbortSignal,
  ): Promise<(created: RelayEvent) => Promise<WorkspacePlacement>>;
  /** Files `id` in `workspace`, or unfiles it without one. */
  move(
    id: string,
    workspace: string | undefined,
    signal: AbortSignal,
  ): Promise<WorkspacePlacement>;
  /** Creates an empty workspace, as New workspace does; resolves its ID. */
  create(name: string, signal: AbortSignal): Promise<string>;
  rename(workspace: string, name: string, signal: AbortSignal): Promise<void>;
  /** Removes `workspace`; its conversations return to their own sections. */
  remove(workspace: string, signal: AbortSignal): Promise<void>;
  /** The sidebar's section order. With `keys`, first puts those sections
   * first, in that order, as dragging them would; the rest keep theirs. */
  order(
    keys: readonly string[] | undefined,
    signal: AbortSignal,
  ): Promise<readonly WorkspaceOrderEntry[]>;
}>;
/** A section in the owner's sidebar order: a workspace as `group:<id>`, or a
 * built-in section by its key, such as `dms`. */
export type WorkspaceOrderEntry = Readonly<{ key: string; name: string }>;
/** The agent as `run` holds it. A run's handle works for as long as the
 * agent exists; one from `Agents.handle` fails each call while `handle`
 * would not return it, and for good once the agent's type or its plugin is
 * replaced, so ask for a new one then. */
export type AgentHandle = Readonly<{
  key: AgentKey;
  protection?: AgentProtection | undefined;
  pubkey: string;
  /** Its community, as the `wss://` origin its native row names. */
  relay: string;
  name: string;
  owner: string;
  /** Waits while its community reloads in place, until ready again; at once
   * otherwise. Resolves when the reload fails too, so the call fails as on
   * any reconnect. With `gateway`, for a gateway turn, it then waits for
   * the gateway access check a reload started. Says whether it waited. */
  settle?(signal: AbortSignal, gateway?: boolean): Promise<boolean>;
  /** Its community's verified-profile authority now, undefined while the
   * community advertises none or is not connected. */
  verifiedProfileAuthority?(): VerifiedProfileAuthority | undefined;
  /** Installed local types and owner-reviewed creation requests. */
  agentTypes?(): readonly Readonly<{ key: string; title: string }>[];
  createAgent?(
    input: AgentCreationInput,
  ): Promise<Readonly<{ requestId: string; saved: false }>>;
  /** Owner-reviewed changes to one of the owner's agents here. */
  updateAgent?(
    input: AgentUpdateInput,
  ): Promise<Readonly<{ requestId: string; saved: false }>>;
  /** The owner's agents here, or the one with this pubkey or name. */
  readAgents?(agent?: string): Promise<AgentReadout | readonly AgentReadout[]>;
  /** The owner's teams the Agents page shows here, or the one with this id
   * or name. */
  readTeams?(team?: string): Promise<TeamReadout | readonly TeamReadout[]>;
  /** Owner-reviewed name and instructions changes to one of those teams. */
  updateTeam?(
    input: TeamUpdateInput,
  ): Promise<Readonly<{ requestId: string; saved: false }>>;
  /** This device's plugins, as the agent may read and change them. */
  plugins?: AgentPlugins | undefined;
  /** On a run's handle only: wakes this agent in another of its
   * conversations, as `Agents.wake` would, telling it the wake is its own. */
  handoff?(handoff: AgentHandoff): void;
  /** On a run's handle only: whether this agent's threads in `channel` have
   * sessions of their own, apart from its channel-level conversation there,
   * so a handoff from that conversation into a thread reaches another;
   * undefined while the channel is not known here yet. */
  threadsApart?(channel: string): boolean | undefined;
  /** Whether `root` in `channel` is a saved routed-subthread anchor for this agent. */
  isRoutedSubthread?(channel: string, root: string): boolean;
  /** @deprecated Use `isRoutedSubthread`; kept for plugins written against older hosts. */
  isTaskThread?(channel: string, root: string): boolean;
  /** On a run's handle only: as `BuzzClient.quietOwnerMentions`. */
  quietOwnerMentions?(
    channel: string,
    root?: string,
  ): Readonly<{ hint?: string }> | undefined;
  /** Rechecks an operation lifetime after channel startup, before signing. */
  publish(
    event: AgentEventTemplate,
    check?: () => void,
    options?: PublishOptions,
  ): Promise<RelayEvent>;
  /** Reads the community as the agent, seeing only what it may see. */
  artifactSummaries?: ArtifactSummaryReader;
  query(filters: readonly object[]): Promise<RelayEvent[]>;
  effectiveEdit(id: string, channel: string): Promise<RelayEvent>;
  /** Finds profiles by `name` or `display_name`, as the agent, best match
   * first. `undefined` when its community has no profile name search. */
  searchProfiles(
    query: string,
    limit: number,
  ): Promise<RelayEvent[] | undefined>;
  /** Uploads base64 `data`, a file of any type its community accepts, as
   * the agent. `mime` is a hint; the community decides the type. */
  upload(data: string, mime: string): Promise<AgentUpload>;
  /** Saves one of its community's media blobs, of any type, by URL or
   * `sha256[.ext]`, to a local file for the agent. */
  media(url: string): Promise<AgentMedia>;
  /** Repository `repo` of `owner` in its community: its URL, and the Git
   * header that authorizes it there as the agent for a minute. */
  gitAuth(owner: string, repo: string): Promise<GitAuth>;
  /** Writes memory entry `slug`, newer than the entry it replaces (`after`,
   * that entry's `createdAt`, or 0); a `null` body deletes it. The owner
   * reads it back. */
  remember(
    slug: string,
    body: string | null,
    after: number,
  ): Promise<RelayEvent>;
  /** The owner's channel templates on this device, each with the agents it
   * adds that are the owner's agents in this agent's community. */
  templates(): readonly Readonly<{
    name: string;
    canvas: string;
    agents: readonly string[];
  }>[];
  /** The owner's thread tabs on this device in the agent's community;
   * undefined while it is not connected. */
  tabs(): ReturnType<typeof channelTabs> | undefined;
  /** On a run's handle only: the owner's sidebar workspaces. */
  workspaces?: Readonly<{
    list(
      signal?: AbortSignal,
    ): Promise<readonly Readonly<{ id: string; name: string }>[]>;
    conversations(
      workspace: string,
      includeArchived: boolean,
      signal?: AbortSignal,
    ): Promise<WorkspaceInventory>;
    locate(
      channel: string,
      signal?: AbortSignal,
    ): Promise<WorkspaceSummary | null>;
    defaults(
      workspace: string,
      chat: WorkspaceChat,
      signal?: AbortSignal,
    ): Promise<WorkspaceDefaults>;
    prepare(
      workspace: string,
      audience: WorkspaceAudience,
      channelId: string,
      signal?: AbortSignal,
    ): Promise<(id: string) => Promise<WorkspacePlacement>>;
    move(
      id: string,
      workspace: string | undefined,
      signal?: AbortSignal,
    ): Promise<WorkspacePlacement>;
    create(name: string, signal?: AbortSignal): Promise<string>;
    rename(
      workspace: string,
      name: string,
      signal?: AbortSignal,
    ): Promise<void>;
    remove(workspace: string, signal?: AbortSignal): Promise<void>;
    order(
      keys: readonly string[] | undefined,
      signal?: AbortSignal,
    ): Promise<readonly WorkspaceOrderEntry[]>;
  }>;
  /** On a run's handle only: Buzz settings on this device. */
  settings?: DeviceSettings;
  /** On a run's handle only: the owner's Bestie in its community; undefined
   * while it is not connected. */
  bestie?(): DefaultAgentControl | undefined;
  /** Takes notes for this conversation, oldest first. A thread session passes
   * its root; a channel session omits it and takes all notes in the channel. */
  notes?(channelId: string, root?: string): readonly string[];
  /** The instructions plugins give the agent's turns now, in a stable order. */
  instructions?(): readonly TurnInstructions[];
  /** The instructions a plugin gave the agent's turns in one conversation,
   * keyed as its session is: a thread session passes its root, a channel
   * session omits it. Empty text means they were cleared. */
  conversationInstructions?(
    channelId: string,
    root?: string,
  ): TurnInstructions | undefined;
  /** The choices for the sections of the agent's base prompt, read when a
   * prompt is built: the owner's and, for the conversation the session is
   * keyed by, those of the plugin that manages it. A harness passes them to
   * the builder and reads no storage itself. */
  promptSections?(channelId?: string, root?: string): SectionChoices;
  /** Puts back notes taken for a turn that never began, ahead of any left
   * since, targeting the same conversation that took them. */
  restoreNotes?(
    channelId: string,
    notes: readonly string[],
    root?: string,
  ): void;
  /** The agent's own attention, one object at a time. */
  attention: AgentAttention;
}>;
/** What an agent reads and writes of its attention. Every read is current,
 * so a long run sees Attention turn off and the classifier's state change. */
export type AgentAttention = Readonly<{
  /** False while no plugin shows Attention: none of its objects wakes the
   * agent. The handle still reads and writes them; the attention tools refuse
   * every call while it is off. */
  enabled(): boolean;
  /** Whether a watch's classifier can run now. Classifiers can be saved
   * either way; one that cannot run lets every event pass. */
  classifier(): ClassifierAvailability;
  /** One object and its expected-state token. `interest` scopes the read:
   * an object of another Interest is `wrong-scope`. */
  show(slug: string, interest?: string): Promise<Shown>;
  interests(search?: string): readonly string[];
  watches(filter?: WatchFilter): readonly WatchSummary[];
  /** The wakes its watches and timers have running, queued or held now:
   * running first, then queued oldest first, then held. One its watch's
   * change, removal or pause voided is left out. They live in memory, in this
   * copy of the app. */
  wakes(filter?: WakeFilter): WakeList;
  /** Drops one queued or held event wake, or skips a due timer occurrence,
   * which counts as used. Returns the wake as it was; throws an
   * AttentionError when refused. */
  cancelWake(id: string, interest?: string): WakeSummary;
  /** Replaces, or with `null` removes, one object; returns it as shown after
   * the write, and whether an object was at `slug` in the record the write
   * was applied to. Throws an AttentionError when refused. */
  write(
    slug: string,
    value: AttentionValue | null,
    options: WriteOptions,
    /** Rechecked when the queued mutation is applied, including after token calculation. */
    check?: () => void,
  ): Promise<Shown & Readonly<{ existed: boolean }>>;
  /** What each watch spent over the last week on this device: its wakes, and
   * the cost of those it ran on its own when Usage kept which watch ran
   * them. Rejects only when the run ends. */
  spend?(): Promise<AttentionSpend>;
}>;
export type { ClassifierOutcome } from "./classifier";
export type {
  MentionPlacement,
  MentionPlacer,
  MentionPlacerAnswer,
} from "./mention-placement";
export type CaughtUp = Readonly<{
  event: RelayEvent;
  classifier?: ClassifierOutcome;
}>;
/** A local wake delivered in a conversation, never a signed message: a
 * plugin's (`Agents.wake`), the agent's own `from` another of its
 * conversations (the `self_handoff` tool), or Attention's. */
export type ConversationWake = Readonly<
  {
    channel: string;
    root?: string;
    /** Explicit channel-level delivery when no thread is saved. */
    topLevel?: true;
    text: string;
    id: string;
    at: number;
  } & (
    | { type: "plugin"; plugin: string }
    | { type: "plugin"; from: HandoffSource }
    | { type: "attention" }
  )
>;
export type Trigger =
  /** Directly addressed: a chat message that mentions the agent. `resumed`
   * when its turn was working as the app closed or reloaded, which stopped it
   * partway, and the owner chose to resume it (see `AgentType.resumes`). */
  | Readonly<{ type: "mention"; event: RelayEvent; resumed?: true }>
  | ConversationWake
  /** One matching watch; an event that matches several runs once for each. */
  | Readonly<{
      type: "watch";
      event: RelayEvent;
      slug: string;
      watch: EventWatch;
      /** Absent when the watch names an Interest that does not exist. */
      interest?: Interest;
      /** Set when the watch has a classifier: its answers, or why it did
       * not run or failed. An event the classifier cannot check passes
       * rather than lose a match, and the agent is told why. */
      classifier?: ClassifierOutcome;
    }>
  /** Events one watch missed while the agent was offline, delivered together
   * once it is back: oldest first, from one channel unless it watches "all". */
  | Readonly<{
      type: "catch-up";
      slug: string;
      watch: EventWatch;
      /** Absent when the watch names an Interest that does not exist. */
      interest?: Interest;
      /** Each with its classifier outcome when the watch has a classifier;
       * only the events it passed are here. */
      events: readonly CaughtUp[];
      /** Older missed events were skipped: catch-up reads a bounded window. */
      skipped?: boolean;
    }>
  | Readonly<{
      type: "source";
      interest?: Interest;
      slug: string;
      watch: import("./attention").SourceWatch;
      plugin: string;
      text: string;
      classifier?: ClassifierOutcome;
    }>
  | Readonly<{
      type: "timer";
      slug: string;
      timer: TimerWatch;
      /** Absent when the timer names an Interest that does not exist. */
      interest?: Interest;
      /** This is its last allowed occurrence. */
      spent: boolean;
    }>;
/** An unaddressed wake with no default posting destination. A harness can
 * retain it in the agent's community session. */
export type StandaloneTurn<Config = unknown> = Readonly<{
  /** The watch's or timer's delivery. */
  delivery: Delivery<Config>;
  /** Names the turn, for status views. */
  key: string;
  /** Aborts when the agent is removed, its type is replaced, or
   * STANDALONE_DEADLINE_MS after the turn starts (agent-harness/standalone).
   * Unlike the delivery's signal, it does not count time spent waiting in
   * the lane. A harness waits for readiness under it and stops its turn when
   * it aborts. */
  signal: AbortSignal;
  /** The turn's whole prompt, asked once the harness is ready to start it.
   * Undefined means it is no longer wanted, so no turn starts. */
  prompt(): Promise<string | undefined>;
}>;
/** How a standalone turn ended. */
export type TurnResult = Readonly<{ ok: boolean; error?: string }>;
/** Where a turn lives: its channel, at the top level or in the thread of
 * the message `root`. */
export type TurnPlace = Readonly<
  { channel: string } & ({ topLevel: true } | { root: string })
>;

export type Delivery<Config = unknown> = Readonly<{
  trigger: Trigger;
  session?: AgentSessionAssociation;
  sessionContext?: string;
  /** Where this turn lives, decided once by the host for mentions, placed
   * mentions and wakes alike: its channel, at the top level or in a
   * message's thread. A harness takes its session, its prompt's context and
   * the default `send` target from it (`turnOf`), and needs no rules of its
   * own. Absent when the host could not tell, or the turn has no
   * conversation; `turnOf` then works it out the same way. */
  place?: TurnPlace;
  /** What a plugin's placement hook answered for this mention, which
   * `place` already follows. For hosts and tests that send no `place`. */
  placement?: MentionPlacement;
  /** Resolve an opt-in routed subthread after authority and chat-scope checks. */
  routeConversation?(
    placement: Readonly<{
      source: AgentSessionSource;
      conversation: AgentSessionSource;
    }>,
    signal?: AbortSignal,
  ): Promise<RoutedInvocation | undefined>;
  /** The native adapter calls this after authority and conversation checks. */
  prepareSession?(
    placement: Readonly<{
      source: AgentSessionSource;
      conversation: AgentSessionSource;
    }>,
    deferred?: boolean,
  ): Promise<
    Readonly<{ session: AgentSessionAssociation; context?: string }> | undefined
  >;
  /** The live route's channel; absent when the wire scope was ambiguous. */
  channelId?: string;
  agent: AgentHandle;
  /** The agent's config when this run started. */
  config: Config;
  /** The synced config revisions this run started from; empty when local. */
  revisions?: readonly string[];
  /** The synced settings in `config`. A launch shows an error instead of
   * replacing one its runtime doesn't offer with a default (NIP-AP). */
  synced?: Readonly<Record<string, string>>;
  /** The model the owner asked for in the triggering message: one of the
   * type's `models`. Absent means the agent's own model. */
  model?: string;
  /** The effort level the owner asked for in the triggering message: one of
   * that model's `efforts`. Absent means the agent's own default. */
  effort?: string;
  /** Set when the agent runs on a model route, which chooses the model and
   * effort of a turn this delivery starts; `model` and `effort` are then
   * absent. Call it where the delivery starts a turn, including one put off
   * while the session compacts, never where it steers a running turn, which
   * keeps its own picks. It answers once, the same on every call; undefined
   * means the owner stopped the request while it chose, so nothing runs.
   * Without a call the turn runs on the agent's own default. */
  route?: () => Promise<TurnPick | undefined>;
  /** A section for each team the agent is on, with the team's name, roster and
   * instructions, to follow the agent's own instructions. Absent without one. */
  team?: string;
  /** Aborts on the run's deadline, or when the agent is removed or its type is
   * replaced. Advisory: the handle keeps working, so finishing up is harmless. */
  signal: AbortSignal;
  /** Keeps the run counted as working after `run` returns, until `done`
   * settles, for a type that hands its work off and returns early. `done`
   * resolving `{ ok: false, error }` fails the request, and with
   * `signedOut: true` says it failed because the harness was signed out
   * (`AgentType.credentialsRenewed`); `{ ok: true, stopped: true }` says the
   * owner's Stop ended its turn. */
  workingUntil(done: PromiseLike<unknown>): void;
  /** Optional presentation evidence supplied by the harness, not inferred by the UI. */
  /** `origin` is "buzz" only for a call the harness knows is a Buzz tool. */
  step?(tool: string, target?: string, origin?: StepOrigin): void;
  /** An identified real harness action on this request, not a replay or heartbeat.
   * Keep the same opaque ID on replay; do not include arguments or results.
   * A buffered action may retain its host-observed time, never a provider time. */
  action?(eventId: string, observedAt?: number): void;
  /** The plugin declined this request; no work or successful outcome is implied.
   * A `refusal` shows its owner, on this device, why the agent didn't act. */
  ignored?(refusal?: MentionRefusal): void;
  /** The harness acknowledged this exact request. Not proof of model consumption. */
  acknowledged?(input?: Readonly<{ steering?: true }>): void;
  /** Final guarded handoff to the prompt/steer transport. Call after the last
   * current/signal check, with no asynchronous work before submission. This
   * is separate from UI acknowledgement and does not imply model consumption. */
  accepted?(): void;
  /** A newer acknowledged request owns this turn's activity; hide this message's
   * bubble without claiming success or changing the execution outcome. */
  superseded?(): void;
  /** Offers the owner Stop on this request's activity: `stop` stops the turn
   * the request is in, and resolves once the harness has asked it to. The
   * turn still settles what it handed to `workingUntil`. */
  interruptible?(stop: () => Promise<void>): void;
  /** The harness's own title for this mention's conversation. The host may
   * name a Solo chat with it once; the type need not know whether it did. */
  named?(title: string): void;
  /** Rebuilds an addressed subscription prompt after harness readiness or a queue wait. */
  wakeText?(): Promise<string | undefined>;
  /** This membership routes inference through the agent gateway: its
   * eligible route, this turn's context and the upstream base this build
   * configures for the type's harness, all frozen at dispatch. Absent when it
   * doesn't: an external community, gateway routing off in this build, a
   * type that names no harness, one this build gives no upstream or one the
   * gateway doesn't enable, or a blocked route (see `gatewayFallback`). */
  gateway?: Readonly<{
    route: EligibleRoute;
    turn: TurnContext;
    upstream: Readonly<{ base: string }>;
  }>;
  /** A blocked route sent this turn to the type's own configuration, decided
   * before dispatch; never with `gateway`. For a `forwarding` type, after
   * waiting up to `TURN_READINESS_WAIT_MS` for an access check in flight,
   * every blocked reason falls back this way except a 401 or 403 (`auth`)
   * and a route still pending after the wait, which fail the turn before
   * dispatch instead. For an `attribution` type, nothing waits and every
   * blocked reason, those two included, leaves the turn unattributed this
   * way. The host owns the decision and `notice`; a type shows `notice` in
   * this turn's visible activity where the host can't (any turn but a
   * mention, whose request it already notes). */
  gatewayFallback?: Readonly<{ reason: BlockedReason; notice: string }>;
  /** Whether the trigger should still run, asked again now. False once the
   * agent is removed or its type replaced; for a watch or timer, also once
   * attention was turned off or its object disabled or removed; and for a
   * watch, once it was changed or its event no longer matches. A type that queues a
   * watch's or timer's work asks before it starts that work. */
  current(): boolean;
}>;
export type Effort = Readonly<{ id: string; label: string }>;
/** An immediate session action: `compact` summarizes its history to free
 * context, and `new` starts a new session. */
export type SessionAction = "compact" | "new";
/** Immediate controls for an existing conversation; separate from run picks. */
export type SessionControlAction = SessionAction | "interrupt";
export type SessionPlace = Readonly<{
  /** Nearest agent request, or null when the reply ancestry is incomplete. */
  replyBranch?: SessionBranch | null | undefined;
  sheetAnchor?: string | undefined;
  channelId: string;
  root?: string;
  community?: true;
  /** Host-resolved routed subthread for this invocation, independent of the agent's default scope. */
  isolated?: true;
}>;
export type SessionState = "idle" | "active" | "compacting" | "unavailable";
export type AgentMigrationSetting = Readonly<{
  id: string;
  label: string;
  isOverride: boolean;
  /** Matching keys mean this override has the same effect after migration. */
  unchangedKey?: string;
}>;
/** A model with its effort levels, lowest first. */
export type Model = Readonly<{
  id: string;
  label: string;
  efforts: readonly Effort[];
  /** The effort a run on it uses without a pick, when known. */
  effort?: string;
  /** The concrete provider model ID when `id` is an alias (e.g. `opus`). */
  resolvedModel?: string;
}>;
/** The models an owner can pick from, and the id of the one used without a pick. */
export type Models = Readonly<{
  current: string;
  models: readonly Model[];
  /** Send displayed defaults as per-turn picks even when untouched. Opt in only
   * when explicit defaults preserve this provider's running-turn semantics. */
  sendDefaults?: boolean;
}>;
export type AgentProviderSnapshot = Readonly<{
  readiness: "checking" | "ready" | "attention";
  /** Action copy; null keeps Harness defaults status-only, undefined uses setup copy. */
  attentionLabel?: string | null;
  /** Supporting status text, separate from the attention action. */
  attentionDescription?: string;
  /** Installation and sign-in work must be cancelled before its dialog closes. */
  blocking?: boolean;
}>;
export type AgentProvider = Readonly<{
  snapshot(): AgentProviderSnapshot;
  subscribe(listener: () => void): () => void;
  /** Refreshes device-wide readiness without changing installation or auth. */
  check(): void | Promise<void>;
  /** Handles the current attention state directly; absent opens DialogBody. */
  attentionAction?: (() => void) | undefined;
  /** Provider-owned recovery/progress controls and optional saved defaults. */
  DialogBody: ComponentType<{ onClose(): void }>;
  /** Compact device default picker; persistence remains provider-owned. */
  DefaultControl?: ComponentType<{ onConfigure(): void }>;
}>;
/** The artifact types an agent's config channel binding has made synced. */
export type ConfigBinding = Readonly<{
  settings?: Readonly<{ mode: Mode; subject: Subject }>;
  instructions?: Readonly<{ mode: Mode; subject: Subject }>;
}>;

/** A room audio pipe, not authorization to run tools. The harness obtains its
 * own AgentHandle and applies its ordinary per-turn authorization. */
export type AgentVoiceSeat<Config = unknown> = Readonly<
  {
    agent: Agent<Config>;
    /** Always channel-scoped, regardless of the harness setting; never invent a root. */
    conversation: Readonly<{ channelId: string }>;
    signal: AbortSignal;
    /** Final lines only: h-tag-only agent posts; own events never trigger this agent. */
    transcript(speaker: "owner" | "agent", text: string): Promise<void>;
    /** 48 kHz mono; native accepts exactly 960 finite samples with |s| <= 1,
     * dropping frames when its capacity-5 queue is full. */
    output(samples: number[]): Promise<void>;
    /** Idempotent disconnect notification, ignored after signal aborts. */
    ended(error?: Error): void;
    /** Presentation only; never authorizes work. */
    thinking?(active: boolean): void;
  } & Pick<Delivery<Config>, "config" | "revisions" | "synced" | "team">
>;

/** Host pipe before the agents service resolves launch settings and transcript policy. */
export type AgentVoicePipe = Omit<
  AgentVoiceSeat,
  "config" | "revisions" | "synced" | "team" | "transcript"
>;
export type HostedAgentType = Omit<AgentType, "voice"> & {
  voice?(seat: AgentVoicePipe): Promise<AgentVoiceConnection>;
};
export type AgentVoiceConnection = Readonly<{
  /** Owner-only 48 kHz mono frames of up to 5760 samples (native plays out 10 ms frames). Borrowed for this call. */
  input(samples: number[]): void;
  /** Host aborts signal, then awaits close to finish teardown. Idempotent. */
  close(): void | Promise<void>;
}>;

export type AgentType<Config = unknown> = {
  /** Checks Delivery.current() and signal after waits, immediately before each
   * prompt/steer handoff, then calls Delivery.accepted() at that handoff. */
  readonly supportsGuardedWake?: true;
  /** Adds the current Attention review when building a conversation turn. */
  conversationAddsAttention?: true;
  /** Carries Delivery.session into tool context and sessionContext into the prompt. */
  sessionAdmission?: true;
  /** Resolves Delivery.routeConversation before selecting the provider session. */
  invocationRouting?: true;
  /** Huddles supplies a running agent owned by the current viewer.
   * Full-duplex voice on the existing room conversation; abort closes the pipe. */
  voice?(seat: AgentVoiceSeat<Config>): Promise<AgentVoiceConnection>;
  /** Whether `voice` can start on this device now; without it, always. A
   * Huddle invites only an agent whose voice is ready. */
  voiceReady?(): boolean;
  /** Whether saved local conversations may restart when base instructions are customized. */
  mayRestartForBaseInstructions?(
    agent: Pick<Agent, "key" | "owner" | "relay">,
  ): boolean;
  /** Native callback events this harness exposes to plugins. */
  hooks?: Readonly<{ events: readonly string[] }>;
  id: string;
  title: string;
  description?: string;
  /** Decorative design-system mark shown with this type in host-owned choices. */
  icon?: DefinedIcon;
  /** A new agent's starting config and attention objects. */
  defaults(): Readonly<{
    config: Config;
    attention?: Readonly<Record<string, AttentionValue>>;
  }>;
  /** A brought-over agent's config: `config` from `defaults` with whatever of
   * `carry` the type has a place for. Without it, all of `carry` stays behind. */
  adopt?(carry: Carry, config: Config): Config;
  /** Recognize a published catalog runtime and seed this type's import draft.
   * Return undefined when its runtime/provider cannot be preserved by this type. */
  importShared?(source: {
    runtime?: string;
    provider?: string;
    model: string;
  }): Config | undefined;
  /** The inverse of `importShared`: the catalog runtime, provider and model a
   * share or export of `config` records. Without it, its agents are not shared. */
  exportShared?(config: Config): Readonly<{
    runtime: string;
    provider?: string;
    model: string;
  }>;
  /** What of `config` another type may adopt when the agent changes type.
   * Without it, all of its settings stay behind. */
  carry?(config: Config): Carry;
  /** Safe model selections for agent_read. No discovery, I/O or
   * active-session claims. Without it these settings are unavailable. */
  readModelSettings?(
    config: Config,
    context?: AgentModelSettingsContext,
  ): AgentModelSettings;
  /** The Settings tab reviews these drafts and writes only via its Save.
   * Model, effort, scope and workspace use the standard config keys. */
  settingsProposal?: AgentSettingsProposalSupport;
  /** Describes harness settings for a type-change preview. Rendered labels
   * never determine migration behavior. */
  describeMigration?(config: Config): readonly AgentMigrationSetting[];
  /** Brief runtime consequence of leaving this type. */
  migrationWarning?: string;
  /** One short line under the agent's name, e.g. its model; defaults to the title. */
  summary?(agent: Agent<Config>): string;
  /** A read-only glance shown when the agent is selected in the grid. */
  Peek?: ComponentType<AgentPeekProps<Config>>;
  /** The type's choices in the New agent dialog, such as model and
   * instructions; the new agent starts with the config it settles on. */
  Create?: ComponentType<AgentCreateProps<Config>>;
  /** Optional creation configuration group. The type places the host's Harness
   * row alongside its own controls and keeps discovery/recovery with them.
   * Takes precedence over CreateModel in the creation dialog. Report readiness
   * of the displayed choices through onReadyChange, independently of edits;
   * the dialog waits for true before allowing creation. With `rowsOnly`, the
   * host already supplies the group (under AI setup's Custom): return the
   * same rows without one. */
  CreateConfiguration?: ComponentType<
    AgentCreateProps<Config> & {
      harnessControl: ReactNode;
      rowsOnly?: boolean;
      onReadyChange?: (ready: boolean) => void;
    }
  >;
  /** Compact provider-owned action beside Harness. Readiness belongs to
   * CreateConfiguration; this slot only presents the provider's action. */
  CreateAction?: ComponentType<{
    /** The agent being edited, as CreateConfiguration has it. */
    agent?: AgentCreateProps<Config>["agent"];
    disabled: boolean;
  }>;
  /** Recovery action beside a failed creation or unfinished setup. The host
   * keeps the error message visible and passes the original failure. A host
   * that would cover where the action navigates, such as a dialog, passes
   * `close`: call it before navigating away. */
  SetupErrorAction?: ComponentType<{ error: unknown; close?(): void }>;
  /** Provider-owned account notice, pinned outside the agent's tab content.
   * Return null when no account notice is needed. The active settings view may
   * replace this slot through the AgentSaveFooter context's setPanelNotice(content),
   * including when the type does not supply a PanelFooter.
   * clearing it with null on cleanup; the host retains outgoing content through exit.
   * By default a notice dims identity artwork and closes name/avatar editors.
   * Ordinary load/save notices must set data-agent-access-required="false" on
   * their outer DOM element to opt out of those access effects. Both kinds share
   * host-owned placement and measured scroll space. */
  PanelFooter?: ComponentType;
  /** Provider-owned gate for name/avatar editing, independent of messaging.
   * Report unavailable access so the host can retire open profile editors. */
  ProfileActions?: ComponentType<{
    children: ReactNode;
    onUnavailable?: () => void;
  }>;
  /** Compact model field for creation and library cards; the type owns discovery and configuration. */
  CreateModel?: ComponentType<AgentCreateProps<Config>>;
  /** CreateModel reports onReadyChange; opt in to inline connection setup.
   * Omit for older controls: users must choose another harness for that flow. */
  createModelReportsReadiness?: boolean;
  /** Compact Thinking control for creation; the type owns its values and default representation. */
  CreateThinking?: ComponentType<AgentCreateProps<Config>>;
  /** Device-wide readiness and management. Agents supplies the menu row,
   * provider identity, modal framing and focus behavior. */
  provider?: AgentProvider;
  /** Device-wide behavior controls rendered in Settings → Agent setup →
   * Agent behavior while this type is registered. */
  Behavior?: ComponentType<{ active: boolean }>;
  /** The type's settings tabs, in order. */
  tabs?: readonly AgentTab<Config>[];
  /** Each agent's sessions, for views across agents. */
  sessions?: AgentSessions;
  /** Models and effort levels the owner can pick for the next run while
   * mentioning the agent. Discovery may be async but must not start a turn.
   * The picks reach that run as `Delivery.model` and `Delivery.effort`. */
  models?(agent: Agent<Config>): Models | Promise<Models>;
  /** Offers immediate controls for the agent's session scope: under `channel`
   * a channel's top-level message joins the channel's one session, and under
   * `thread` it starts a thread of its own, with no session to act on. A DM or
   * Solo chat is one session either way. */
  sessionControls?: {
    scope(agent: Agent<Config>): "thread" | "channel" | "community";
    state(agent: Agent<Config>, place: SessionPlace): SessionState;
    run(
      agent: Agent<Config>,
      place: SessionPlace,
      action: SessionControlAction,
      reset?: (change: () => Promise<void>) => Promise<void>,
    ): Promise<void>;
    subscribe(listener: () => void): () => void;
  };
  /** Read-only: snapshots of the sessions the agent ran from Buzz on this
   * device with activity since `since` (milliseconds). `since` only bounds
   * activity time; it is no checkpoint, and a session last active before it
   * that the harness later corrected is not read again. Reading never starts,
   * stops or changes a session; rejects when `signal` aborts. */
  usage?(
    agent: Agent<Config>,
    options: Readonly<{ since: number; signal: AbortSignal }>,
  ): Promise<readonly SessionUsage[]>;
  /** How many days back, today included, `usage` can still read: the
   * harness deletes older sessions. Absent, it keeps them all. */
  usageDays?: number;
  /** Runs the owner's list of MCP servers for each agent, by these
   * transports; `inherited` names the servers its own config has, which
   * the owner can turn on but not edit. Without it, the type has none. */
  mcpServers?: Readonly<{
    transports: readonly McpTransport[];
    /** The harness's name, as its config changes are described. */
    label: string;
    /** How the harness picks up changes to its own config, when no restart
     * is needed for them. */
    note?: string;
    /** `changed` when one of the agent's running processes started with
     * other servers of the harness's own than its config has now; `taken`,
     * more names its config holds that the agent's servers can't use. */
    inherited?(agent: Agent): Promise<
      Readonly<{
        servers: readonly McpInherited[];
        changed?: boolean;
        taken?: readonly string[];
      }>
    >;
    /** Names the harness keeps for its own built-in tools. */
    reserved?: readonly string[];
  }>;
  /** The settings that sync across devices and how they merge into this
   * device's config. Without it, the type's settings never sync. */
  syncedSettings?: Readonly<{
    schema: SettingsSchema;
    withSynced(
      config: Config,
      settings: Readonly<Record<string, string>>,
    ): Config;
  }>;
  /** Whether `candidate`, a recommended setting for this type, can run on
   * this computer now: installed, signed in and set up. A type with it
   * follows Recommended (`recommended.ts`): an agent whose config is on it
   * runs on the current candidate for its type. */
  recommends?(candidate: RecommendedCandidate): Promise<boolean>;
  /** Whether a new agent of this type may be created now. `check` answers
   * why not, or undefined when it may; a rejection is an unknown answer, which
   * holds creation too. `subscribe` says when to ask again. */
  admitsCreation?: Readonly<{
    check(): Promise<string | undefined>;
    subscribe(listener: () => void): () => void;
  }>;
  /** Runtime routes its supported security boundaries through AgentHandle.protection. */
  protection?: true;
  /** Uses the agent's saved execution target for native process and file I/O. */
  execution?: true;
  /** Starts a conversation that `Agents.assignConversationFolder` gave a
   * folder in that folder, and refuses its turns while the folder is
   * missing. `sessions` lists each conversation that has a session, which
   * then gets no folder. Without it, its agents' conversations get none. */
  conversationFolders?: true;
  /** Supports the device-local outbox option for a missing assigned folder. */
  turnFolderFallback?: true;
  /** Builds each conversation session's base prompt with
   * `AgentHandle.promptSections` for that conversation, so
   * `Agents.setConversationSections` applies to its agents. Without it, the
   * call rejects. */
  conversationSections?: true;
  /** Advertises that a conversation's next turn gets the notes `Agents.note`
   * left for it. Without it, support is unadvertised: a harness that builds
   * its turns with `turnPrompt` still shows them, and another one never does. */
  notes?: true;
  /** Up to 8 folders, each absolute, `~/…` or starting with `$CODEX_HOME`,
   * whose `<name>/SKILL.md` skills the composer's `/` offers for its local
   * agents. */
  skillFolders?: readonly string[];
  /** Why protected runs must stop when this runtime cannot enforce the contract. */
  protectionUnavailable?: string;
  /** Fully retires native sessions for this membership key before policy changes. */
  retire?(key: string): Promise<void>;
  run?(delivery: Delivery<Config>): void | Promise<void>;
  /** Runs a standalone turn and settles when it ends, stopping it when
   * `turn.signal` aborts. With it, the host runs watches and timers as
   * standalone turns in their Interest's lane, and `run` gets only mentions. */
  runOnce?(turn: StandaloneTurn<Config>): Promise<TurnResult>;
  /** Reads a file for an unprotected agent outside its turns, as its tools
   * read one they send: relative to its saved workspace, where it runs.
   * Rejects where only a conversation's session has a place to read it, as
   * on an execution target. Without it, its agents read none there. */
  readFile?(
    agent: Agent<Config>,
    path: string,
    signal: AbortSignal,
  ): Promise<Uint8Array>;
  /** Per-run deadline in milliseconds, up to 30 minutes; defaults to 60 seconds. */
  timeoutMs?: number;
  /** Its turns run in this page, so closing or reloading the app stops them.
   * With this, a mention turn still working then is kept, and given to `run`
   * again marked `resumed` if the owner chooses to resume it, to carry on in
   * the conversation's saved session, or in a new one shown the conversation. */
  resumes?: boolean;
  /** Calls `listener` when the harness can sign in again, such as after a
   * sign-in finishes (never when credentials go), with which agents that
   * covers when not all of its agents; returns a function that stops. The
   * host listens only while turns wait for it: with `resumes`, a mention
   * turn whose `workingUntil` result says `signedOut` is kept until then, or
   * until a later turn of the same agent works, and is then offered to the
   * owner like one closing the app stopped. */
  credentialsRenewed?(
    listener: (covers?: (agent: AgentKey) => boolean) => void,
  ): () => void;
  /** The type can route inference through the agent gateway with
   * `Delivery.gateway`, under this stable harness name (e.g. "pi"). It does
   * only when this build configures an upstream for the harness and the
   * membership's gateway enables it; otherwise, and for types without it,
   * turns keep their existing behavior. `mode` is `forwarding` by default:
   * the turn's inference depends on the route, so a gateway refusal or an
   * access check still pending after a short wait fails the turn before
   * dispatch. An `attribution` type only adds the gateway's headers where
   * its own checks allow, so its turns never wait on or fail for the route;
   * they run unattributed instead (see `gatewayFallback`). */
  gateway?: Readonly<{
    harness: string;
    mode?: "forwarding" | "attribution";
  }>;
  /** Makes the type hosted: its provider runs each agent, so it has no `run`,
   * `models` or `timeoutMs`, and its agents have no attention. */
  remote?: RemoteAgentType;
};
/** A hosted type's provider: it holds each agent's key and runs it. The app
 * calls these in order to create one (`provision`, then `activate`) and owns
 * the owner's agent list; every step is asked again after a failure, so each
 * must be safe to repeat. `community` is the agent's `wss://` community. */
export type RemoteAgentType = Readonly<{
  /** Makes the agent and resolves with its pubkey and the picture it was
   * made with, which a retried creation keeps. Not yet its owner's. */
  provision(
    input: Readonly<{
      name: string;
      /** An HTTPS image URL. */
      picture?: string;
      community: string;
      config?: unknown;
      signal: AbortSignal;
    }>,
  ): Promise<Readonly<{ pubkey: string; picture?: string }>>;
  /** Hands over the owner's attestation (NIP-OA), which the agent attaches to
   * what it signs. The provider publishes its profile with the name and
   * picture it was made with, and starts it. */
  activate(
    input: Readonly<{
      pubkey: string;
      name: string;
      community: string;
      auth: NipOaAuthorization;
      config?: unknown;
      signal: AbortSignal;
    }>,
  ): Promise<void>;
  /** Publishes its profile with this name and picture (an HTTPS image URL). */
  profile(
    input: Readonly<{
      pubkey: string;
      community: string;
      name: string;
      picture?: string;
      signal: AbortSignal;
    }>,
  ): Promise<void>;
  /** Stops the turn it is running in one conversation, named by its channel
   * and thread root (a top-level message's own id). False when nothing there
   * was running. Without it, its turns offer no Stop. */
  interrupt?(
    input: Readonly<{
      pubkey: string;
      community: string;
      channelId: string;
      threadRootId: string;
      signal: AbortSignal;
    }>,
  ): Promise<boolean>;
  /** Reads and replaces the instructions its provider holds for the agent,
   * so a plugin can edit them as a local agent's are. `set` rejects what the
   * provider refuses, such as instructions too long. Without it, its
   * instructions can only be edited in the provider's own settings. */
  instructions?: Readonly<{
    get(
      input: Readonly<{
        pubkey: string;
        community: string;
        signal: AbortSignal;
      }>,
    ): Promise<string>;
    set(
      input: Readonly<{
        pubkey: string;
        community: string;
        instructions: string;
        signal: AbortSignal;
      }>,
    ): Promise<void>;
  }>;
  /** Shows its owner the agent's attention as its provider holds and runs it.
   * Without it, its agents show no attention. */
  attention?: Readonly<{
    read(
      input: Readonly<{
        pubkey: string;
        community: string;
        signal: AbortSignal;
      }>,
    ): Promise<HostedAttention>;
    /** Names the account and sign-in `read` answers for, or undefined while
     * there is none, when nothing is read. An answer holds only for the name
     * it was read under. Absent, the provider has one session. */
    session?(): string | undefined;
    /** Calls `listener` when `session()` may answer differently. */
    subscribe?(listener: () => void): () => void;
  }>;
  /** Stops it and deletes its key. An agent already gone counts as removed. */
  remove(
    input: Readonly<{ pubkey: string; community: string; signal: AbortSignal }>,
  ): Promise<void>;
}>;
/** A hosted agent's attention as its provider shows it to the owner:
 * `shown` false when the provider shows none to this owner, as when it denies
 * the read. Otherwise its Interests and watches by slug, as an agent here
 * holds them, the ones it could not read, and its timers' run state by slug. */
export type HostedAttention =
  | Readonly<{ shown: false }>
  | Readonly<{
      shown: true;
      attention: Readonly<Record<string, AttentionObject>>;
      skipped?: Readonly<Record<string, SkippedObject>>;
      timers: Readonly<Record<string, TimerState>>;
    }>;
/** A read of a hosted agent's attention, good only for its `key`: the
 * provider's session, and the agent's type and membership in its community.
 * Once any of them changes, `read` rejects with an AbortError. */
export type HostedAttentionRead = Readonly<{
  key: string;
  read(signal?: AbortSignal): Promise<HostedAttention>;
}>;
/** A hosted agent's instructions, read and replaced through its provider. */
export type HostedInstructions = Readonly<{
  get(signal?: AbortSignal): Promise<string>;
  /** Replaces them only while the provider still holds `base`, the copy the
   * caller last read; otherwise it rejects and replaces nothing, so an edit
   * saved elsewhere is never overwritten from an older copy. */
  set(instructions: string, base: string, signal?: AbortSignal): Promise<void>;
}>;
export type RegisteredAgentType = Contribution<HostedAgentType>;
export type RetypePreview = Readonly<{
  /** Destination settings after applying the target type's migration policy. */
  config: unknown;
  moved: readonly (keyof Carry)[];
  dropped: readonly (keyof Carry)[];
  settings: readonly Readonly<{
    id: string;
    label: string;
    outcome: "reset" | "dropped";
  }>[];
}>;
/** A proposal's picture: uploads it once the proposal is valid, giving its
 * HTTPS image URL. */
export type ProposedPicture = () => Promise<string>;
type AgentCreation = Readonly<{
  type: string;
  name: string;
  instructions?: string;
}>;
/** A requested agent. */
export type AgentCreationInput = AgentCreation &
  Readonly<{ picture?: ProposedPicture }>;
/** An unsaved creation request; `picture` is an HTTPS image URL. Only the
 * owner-facing review may approve it. */
export type AgentCreationRequest = AgentCreation &
  Readonly<{
    picture?: string;
    id: string;
    requester: string;
    requesterName: string;
    owner: string;
    community: string;
  }>;
/** Proposed changes; absent fields stay as they are. `picture` is an HTTPS
 * image URL. */
export type AgentUpdate = Readonly<{
  name?: string;
  type?: string;
  instructions?: string;
  picture?: string;
  settings?: AgentSettingsProposal;
}>;
/** `agent` is a pubkey or the exact name of one of the owner's agents here. */
export type AgentUpdateInput = Omit<AgentUpdate, "picture"> &
  Readonly<{ agent: string; picture?: ProposedPicture }>;
/** An unsaved change request. Only the owner-facing review may approve it. */
export type AgentUpdateRequest = AgentUpdate &
  Readonly<{
    id: string;
    requester: string;
    requesterName: string;
    owner: string;
    community: string;
    agent: string;
    agentName: string;
    /** Its type when requested, shown as what the review changes from. */
    agentType: string;
  }>;
/** What `agent_read` shows of one of the owner's agents. Instructions are
 * null for a type that has none. An agent hosted or on another device shows
 * its synced instructions when the owner can read them here, and otherwise
 * has `unavailable` instead, saying why. */
export type AgentReadout = Readonly<
  {
    pubkey: string;
    name: string;
    type: string;
    modelSettings: AgentModelSettingsReadout;
  } & (
    | { instructions: string | null; synced: boolean; revision?: string }
    | { unavailable: string }
  )
>;
/** What `team_read` shows of one of the owner's teams. */
export type TeamReadout = Readonly<{
  id: string;
  name: string;
  instructions: string;
  members: readonly Readonly<{ pubkey: string; name: string }>[];
  synced: boolean;
  revision?: string;
}>;
/** `team` is the id or exact name of one of the owner's teams here. Members
 * never change by request. */
export type TeamUpdateInput = Readonly<{
  team: string;
  name?: string;
  instructions?: string;
}>;
/** An unsaved team change request. Only the owner-facing review may approve
 * it, and only while the team is as it was when requested. */
export type TeamUpdateRequest = Readonly<{
  id: string;
  requester: string;
  requesterName: string;
  owner: string;
  community: string;
  team: string;
  /** The team as it was requested over. */
  base: Pick<Team, "name" | "instructions" | "revision">;
  name?: string;
  instructions?: string;
}>;
/** A mention an interrupted agent was working on. */
export type InterruptedTurn = Readonly<{
  id: string;
  /** Its channel, or "" without one. */
  channelId: string;
  channel?: ChannelSummary | undefined;
}>;
/** A failing event-watch history stream on this device. */
export type WatchReadFailure = Readonly<{
  agentKey: AgentKey;
  watchSlug: string;
  /** The channel the watch reads, or null for its all-channels stream. */
  channelId: string | null;
  /** Host-authored text. Raw relay errors are private to host diagnostics. */
  summary: string;
  consecutiveFailures: number;
  /** Unix milliseconds of the most recent failure. */
  failedAt: number;
  /** Earliest retry in Unix milliseconds. A tick, connection or pass can delay it. */
  retryAt: number;
}>;
export type AgentsSnapshot = Readonly<{
  status: "unavailable" | "loading" | "ready" | "error";
  /** The selected community's agents, while it is connected. */
  agents: readonly Agent[];
  /** Every agent kept running here, whichever community is selected: the
   * viewer's agents in each joined community not disconnected, but none
   * whose Delete or Remove there is unfinished. */
  running: readonly Agent[];
  /** Running agents that were working when the app last closed or reloaded,
   * or whose turns failed signed out once their harness can sign in again,
   * until the owner resumes or forgets those turns. */
  interrupted: readonly Agent[];
  /** Interrupted agents this page resumed without asking, as the owner chose
   * in Settings, until the owner dismisses the notice that says so. */
  resumedAutomatically?: readonly Agent[];
  /** Local event-watch history failures for the viewer's running agents.
   * Absent on older hosts. Runtime only, cleared on app restart. */
  watchReadFailures?: readonly WatchReadFailure[];
  /** The owner's teams on this device, which every community shares, and
   * each synced team with a confirmed copy. */
  teams: readonly Team[];
  /** Whether the selected community's config channels are up, so a new team
   * made there syncs. What `teamHere` says of a new team changes with it. */
  syncsTeams?: boolean;
  error?: string;
}>;
export type { Carry, Team };
export type TeamChange = Omit<Team, "id" | "revision"> &
  Readonly<{
    id?: string;
    /** The team as its editor opened it, the base a synced Save revises. */
    opened?: Team;
    /** A new team's id, made once by its editor so every retry is the same
     * team. */
    draft?: string;
  }>;
/** What `port` imports: an identity an earlier agent system saved on this
 * machine, or an agent a community member shared. */
export type PortInput = Readonly<
  | {
      source: PortSource;
      pubkey: string;
      type: string;
      config?: unknown;
      scope?: string;
    }
  | {
      source: "shared";
      type: string;
      name: string;
      /** An HTTPS image URL. */
      picture?: string;
      instructions?: string;
      config?: unknown;
      /** A snapshot file's attention, by slug, Interests first. */
      attention?: ImportedAttention;
    }
>;
/** What Import can bring over, and the agents already in Yours. */
export type FoundAgents = PortableAgents &
  Readonly<{ here: readonly string[] }>;
/** What importing an old Buzz team did. Members that came are kept even when
 * others, or the team itself, did not. */
export type TeamPort = Readonly<{
  /** The team that was saved, including an existing team cleaned to zero
   * members. Absent when no team was saved. */
  team?: Team;
  imported: readonly Agent[];
  failed: readonly Readonly<{ name: string; error: string }>[];
  /** Members already here in another community, left off the team. */
  elsewhere: readonly string[];
  /** Members another account on this device has, left off the team. */
  foreign: readonly string[];
  /** The team could not be saved, though its members were imported. */
  teamError?: Readonly<{ name: string }>;
  /** What did not come over with the members that were imported. */
  notes?: readonly string[];
}>;
/** An imported agent, and what did not come over with it. */
export type Ported = Readonly<{ agent: Agent; notes: readonly string[] }>;
export type NewAgent = Readonly<{
  type: string;
  name: string;
  /** An HTTPS image URL. */
  picture?: string;
  /** Its starting config, from the type's `Create`; else the type's defaults.
   * Hosted setup retains it until the provider has applied it. */
  config?: unknown;
  /** The community the caller prepared it for, such as where `picture` was
   * uploaded. `create` writes nothing, with `CommunityChanged`, if another
   * one is selected. */
  community?: string;
}>;
/** A plugin's recommended agent setup for this launch,
 * `{recommendedBy?, description?, candidates}`; see `Agents.recommend`. */
export type RecommendedSource = (signal: AbortSignal) => unknown;
/** A plugin's list of the harnesses this launch's agent gateway routes
 * enable; see `Agents.gatewayHarnesses`. */
export type GatewayHarnessSource = (signal: AbortSignal) => unknown;
export type { PluginNote } from "./plugin-notes";
/** An agent's own model settings, as `switchToAutomatic` found them. */
export type ModelSettings = Readonly<{
  model?: string;
  provider?: string;
  effort?: string;
}>;
/** The calling plugin's note to save in the same revision: `null` removes
 * it, and leaving it out keeps it. */
export type NoteChange = Readonly<{ note?: PluginNote | null }>;
export type Agents = {
  readonly invocationSubthreads?: true;
  readonly invocationIntentVersion?: 1;
  readonly invocationTurnContext?: true;
  registerSessionRouter(router: AgentSessionRouter): void;
  /** Decides where the owner's top-level mentions of local agents are
   * answered: the top level, or the thread of a message such as an earlier
   * one the mention follows up on, plus an optional private note for that
   * turn. Asked when the mention is delivered, for at most a second; no
   * answer keeps a thread on the message. A `root` must be a message the
   * agent can read in the mention's channel; a reply stands for its
   * thread's root. A mention inside a thread stays there, a Solo chat's are
   * at its top level and aren't asked about, and with two plugins
   * registered neither decides. Every harness answers a placed mention as
   * it would a wake with that `topLevel` or `root` (`deliveryPlace`). A
   * reload that stops the turn resumes it in the same place, with the same
   * notes. Feature-detect. */
  registerMentionPlacement?(placer: MentionPlacer): void;
  /** Supplies a private note for the first delivery of an admitted, signed
   * owner mention that starts at a channel root. Sources return local text synchronously.
   * The host caps their combined text at 2,000 characters and gives it only
   * to this request. Feature-detect on older hosts. */
  registerMentionContext?(source: MentionContextSource): void;
  registerExecution(provider: AgentExecutionProvider): void;
  /** Select the adapter while the agent is idle. This is write-once. */
  bindExecution(
    agent: AgentKey,
    binding: Readonly<{ id: string; config?: JsonValue }>,
  ): Promise<void>;
  executionBinding(agent: AgentKey): AgentExecutionBinding | undefined;
  inspectExecution(agent: AgentKey): Promise<AgentExecutionBinding | undefined>;
  /** Whether a new agent made here now starts protected: its owner's
   * protection defaults, which native creation applies. */
  startsProtected(): Promise<boolean>;
  /** Only the agent's native harness can open its bound target. */
  execution(
    agent: AgentKey,
    session: AgentExecutionSession,
  ): Promise<AgentExecution | undefined>;
  registerHook(hook: AgentHook): void;
  /** Dispatches hooks for this plugin's agent types in contribution order. */
  dispatchHook(
    harness: string,
    event: string,
    input: unknown,
    context: AgentHookContext,
    options: AgentHookDispatchOptions,
  ): Promise<unknown>;
  /** Registers a deterministic source owned by this plugin. Attention controls
   * its lifetime; output goes privately to the watch's saved conversation.
   * The provider key is pluginId/id. Local agents only. */
  addAttentionSource(
    source: import("./attention-sources").AttentionSource,
  ): void;
  /** Active providers, including those contributed by other plugins. */
  attentionProviders(): readonly Readonly<{
    provider: string;
    description?: string;
    configExample?: Readonly<Record<string, unknown>>;
    builtIn?: boolean;
  }>[];
  /** How the watch's provider shows it, when the provider presents its watches. */
  presentWatch(
    watch: import("./attention").SourceWatch,
    title: string,
  ): import("./attention-sources").SourcePresentation | undefined;
  register<Config>(type: AgentType<Config>): void;
  types(): readonly RegisteredAgentType[];
  /** Adds a tab to the settings of every agent running on this device,
   * whatever its type, or of those its `when` accepts, after Activity. It
   * shows while the plugin is on. */
  registerTab(tab: AgentAddedTab): void;
  /** The tabs active plugins add now. */
  addedTabs(): readonly RegisteredAgentAddedTab[];
  /** Adds a tab to the agent avatar picker while the plugin is on. */
  registerAvatarSource(source: AgentAvatarSource): void;
  /** Active avatar sources, in contribution key order. */
  avatarSources(): readonly RegisteredAgentAvatarSource[];
  /** Says the calling plugin shows Attention. Agents' Attention runs on this
   * device only while such a plugin is on; with none, it is off for every
   * agent. */
  controlAttention(): void;
  /** Whether the owner can edit this agent's memory here: its key is on
   * this device. A hosted agent's memory is read-only. */
  memoryEditable(agent: Agent): boolean;
  /** Bundled plugins only: writes memory entry `slug` as the agent, for the
   * Memory tab. Creates it without `expected`, otherwise replaces it only
   * while it is at version `expected`. */
  writeMemory(
    agent: Agent,
    slug: string,
    body: string,
    expected: string | undefined,
  ): Promise<MemoryWrite>;
  /** Bundled plugins only: deletes `mem/` entry `slug` as the agent, for the
   * Memory tab, only while it is at version `expected`. */
  deleteMemory(
    agent: Agent,
    slug: string,
    expected: string,
  ): Promise<MemoryDelete>;
  /** Adds a tool to every agent session in the app, beside the Buzz tools.
   * The tool acts as the agent, like the rest of a trusted plugin's code
   * acts as its owner. A session lists
   * the tools there are when it starts, and one that cannot take a changed
   * list is replaced when it is next used. */
  addTool(tool: AddedTool): void;
  /** Host receipts and a guarded wake for messages this plugin's tools queued. */
  readonly messageDelivery?: AgentMessageDelivery | undefined;
  /** A provider keeps the resolver and shares only its operation descriptor. */
  createToolOperation(id: string): AgentToolProvider;
  /** The tools active plugins add now. A name is only ever one plugin's. */
  tools(): readonly AddedTool[];
  /** Adds standing instructions to every turn of the agents this copy of the
   * app runs, or of those `when` accepts, while the plugin is on. Each turn
   * shows them in a `<plugin-instructions>` section that names the plugin. */
  addInstructions(instructions: AgentInstructions): void;
  /** Bundled plugins only: gives this launch's recommended agent setup in
   * place of the build's `BUZZ_RECOMMENDED_AGENT` (docs/configuration.md).
   * Call it while the plugin starts: `source` is asked once, at once, and its
   * answer, `{recommendedBy?, description?, candidates}` checked like the
   * setting, is used if it comes within `SOURCE_MS` of the app's start. No
   * answer, a failure, an invalid or late setup keeps the build's. `signal` aborts when the wait ends. Only the first
   * plugin to call it in a launch is asked; later calls are ignored. */
  recommend(source: RecommendedSource): void;
  /** Bundled plugins only: decides which harnesses this launch's agent
   * gateway routes enable, in place of the gateway access check's
   * `harnesses` (docs/configuration.md#agent-gateway). Call it while the
   * plugin starts: `source` is asked once, at once, and its answer, a list
   * of at most 32 harness names, applies to every membership. Access checks
   * wait for the call until bundled plugins have started, at most
   * `SOURCE_MS` from the app's start, then for its answer, at most
   * `SOURCE_MS` from the call; no answer in time, a failure or anything but
   * such a list enables none, and then nothing is sent to the gateway.
   * `signal` aborts when the wait ends. Only the first plugin to call it in
   * a launch is asked; later calls are ignored. With no plugin calling it
   * once bundled plugins have started, the access check's list stands. */
  gatewayHarnesses(source: GatewayHarnessSource): void;
  /** Bundled plugins only: adds model routes, such as "Auto Balanced", to
   * harnesses' Model menus, and chooses the model and effort of each turn an
   * agent on one starts while idle in its conversation (model-routes.ts).
   * Its `select` is given the turn's prompt, so only the build's own plugins
   * may route. It lasts while the plugin is on. */
  registerModelRouter(router: ModelRouter): void;
  // Bundled plugins only, like `recommend`: the building blocks for a plugin
  // that moves agents onto Automatic.
  /** Whether plugin start-up is over (each plugin started, or failed), the
   * agent list is loaded and the recommended setup is final for the launch.
   * `subscribe` hears when it changes. */
  isReady(): boolean;
  /** Resolves the first time `isReady()` is true; rejects if `signal` aborts
   * first. Don't await it in `apply`: start-up isn't over until it returns. */
  whenReady(signal?: AbortSignal): Promise<void>;
  /** Whether the agent could run on Automatic on this device: not hosted nor
   * on another execution target, of
   * a type registered here and not remote, whose harness the recommended
   * setup has a candidate for. An agent of a type this device doesn't know
   * isn't. Ignores its preset, notes, computer and sync state. */
  switchable(agent: Agent): boolean;
  /** The person's switchable agents: in the selected community and running
   * here, one per pubkey. */
  switchableAgents(): readonly Agent[];
  /** Puts the agent on Automatic, through `save` from its `configBase`, so a
   * save from a stale copy is refused, and gives the model settings it had.
   * `note` is saved in the same revision. Rejects unless it is switchable,
   * set up on this computer, its synced settings have arrived and it isn't
   * on Automatic already. */
  switchToAutomatic(
    agent: Agent,
    options?: NoteChange,
  ): Promise<Readonly<{ previous: ModelSettings }>>;
  /** Bundled plugins only: stops a local agent's processes in every
   * community it is in, with each type's `retire`, so its next turn starts
   * them again. Refused while it answers or is in a call, and for protected,
   * hosted and execution-target agents. */
  restartAgent(pubkey: string): Promise<void>;
  /** Counts a Huddle seat from before its call opens, so Restart agent
   * refuses it (bundled only). Throws while the agent restarts; returns the
   * seat's end. */
  reserveVoice(key: AgentKey): () => void;
  /** Undoes a switch: off Automatic, with `previous` back, saved the same
   * way. */
  restoreSettings(
    agent: Agent,
    previous: ModelSettings,
    options?: NoteChange,
  ): Promise<void>;
  /** The calling plugin's note on the agent, from its synced settings: only
   * known once they have arrived (`configBase.settings` is a string). Other
   * saves keep notes as they are. */
  readNote(agent: Agent): PluginNote | undefined;
  /** Saves the calling plugin's note, or removes it with `null`, the same
   * way: JSON `data` of at most 1 KB and an optional `tag`, which each
   * settings revision carries as ["note", pluginId, tag]. */
  setNote(agent: Agent, note: PluginNote | null): Promise<void>;
  /** The Buzz side of a turn for an agent type a plugin brings: where a
   * delivery goes, the bundled harnesses' prompts, the agent's Buzz tools as
   * an MCP handler, and its replies. */
  readonly harness: HarnessKit;
  /** Host presentation for an agent type's tabs, available through injection. */
  readonly ui?: Readonly<{
    /** Renders one conversation's transcript with Refresh, live step-driven
     * updates while working, View-activity focus, Markdown, file diffs and
     * prompt sections. Feature-detect on older hosts. */
    Transcript: typeof TranscriptPanel;
    /** Renders the settings Save button in the agent panel's sticky footer
     * and participates in its unsaved-changes guard. Feature-detect on older
     * hosts. */
    SaveButton?: typeof AgentSaveButton;
    /** Opens a detail view in a local tab when hosted in a tabbed panel
     * workspace, or an inline subview with back navigation otherwise.
     * Feature-detect on older hosts. */
    Subview?: typeof PanelSubview;
    /** Coordinates opening and closing a conversation transcript inside
     * `Subview`, including tabbed-host activation and `initialTranscript`
     * close semantics. Feature-detect on older hosts. */
    useOpenTranscript?: typeof useOpenTranscript;
  }>;
  /** Wakes an agent this copy of the app runs in one of its conversations,
   * as a mention there would, but with no message: the agent is told `text`
   * comes from this plugin, not its owner, and is data. Throws when this copy does not run the agent or its queue is full;
   * like a mention, a queued wake is dropped if the agent stops running here. */
  wake(agent: AgentKey, wake: AgentWake): void;
  /** Check `=== true` before passing guard options to `wake`. Older hosts can
   * ignore extra arguments; never send a wake to probe for support. */
  readonly supportsGuardedWake?: true;
  /** Checks the caller's guard at admission and before
   * prompt/steer submission. Delivered means transport handoff, not completion;
   * cancellation cannot retract accepted input. Host authority still applies.
   * Invalid arguments throw synchronously; guard errors drop the wake. */
  wake(
    agent: AgentKey,
    wake: AgentWake,
    options: Readonly<{ signal?: AbortSignal; current: () => boolean }>,
  ): Promise<
    Readonly<
      | { status: "delivered" }
      | {
          status: "dropped";
          reason:
            | "aborted"
            | "stale"
            | "guard-error"
            | "unavailable"
            | "refused";
        }
    >
  >;
  /** Delivers one of the owner's own signed messages to a local agent as if
   * the owner had tagged it in that message: nothing is edited or
   * published, and from then on it is an ordinary mention, placed like any
   * other. The agent sees the owner's request, not a plugin's data; `note`
   * is private text a plugin adds to that turn, such as why it delivered it.
   * Only for an agent this copy runs, from a plugin while it is enabled. It
   * does nothing for an agent the message tags or one it was already
   * delivered to; one refused as `busy` can be tried again. Like a tag, it
   * keeps any later watch turn for the message from starting, but not one
   * already queued. The event needs the owner's valid
   * signature, not a relay record: a plugin can publish as the owner
   * anyway. Feature-detect. */
  deliverMention?(
    agent: AgentKey,
    event: RelayEvent,
    options?: Readonly<{ note?: string }>,
  ): Promise<import("./runner").MentionDelivery>;
  /** Whether this copy of the app currently runs `agent` and can accept
   * mention deliveries for it: its harness has a runner, its community is
   * live, and no other copy holds custody. Feature-detect. */
  canDeliverMention?(agent: AgentKey): boolean;
  snapshot(): AgentsSnapshot;
  subscribe(listener: () => void): () => void;
  /** Calls `listener` when a turn this copy of the app runs for the agent
   * reports a new step, as its harness names them. */
  subscribeSteps(agent: AgentKey, listener: () => void): () => void;
  /** Gives each `interrupted` agent again the turns it was working on, each
   * once its community connects. */
  resumeInterrupted(): void;
  /** Forgets the turns `interrupted` agents were working on. */
  dismissInterrupted(): void;
  /** Clears `resumedAutomatically`. */
  dismissResumedAutomatically?(): void;
  /** Each mention an `interrupted` agent was working on, with its channel
   * when this device knows it. */
  interruptedTurns(agent: Agent): readonly InterruptedTurn[];
  /** Whether a change of harness stopped some of an `interrupted` agent's
   * turns, rather than Buzz closing or reloading. */
  interruptedBySwitch(agent: Agent): boolean;
  /** Whether some of an `interrupted` agent's turns failed because its
   * harness was signed out. */
  interruptedBySignIn?(agent: Agent): boolean;
  /** Reads an `interrupted` agent's mentions from the relay, as Resume reads
   * them. Resume reads them again, so what it finds can differ. */
  readInterrupted(agent: Agent, signal: AbortSignal): Promise<RelayEvent[]>;
  /** The agent of this pubkey in the selected community, if it is an agent. */
  find(pubkey: string): Agent | undefined;
  /** Safe current model selections for a local membership, as agent_read
   * reports them. Reads existing state; never starts discovery or a harness.
   * Feature-detect on older hosts. Does not report active session overrides. */
  readModelSettings?(agent: AgentKey): Promise<AgentModelSettingsReadout>;
  /** The agent as `run` holds it, outside any run: for one of the calling
   * plugin's types while this copy of the app runs it, its type is not
   * changing and its community is live, else undefined. A type whose agents
   * act on something other than a message, such as a call, publishes with
   * it; like any type whose agents run here, it has `run`. A kept handle
   * throws once this no longer holds, so ask again when acting. */
  handle(agent: AgentKey): AgentHandle | undefined;
  canConnectExternal(agent: AgentKey): boolean;
  /** Creates a separate owner-approved external grant in the selected community. */
  connectExternal(
    agent: AgentKey,
    signal: AbortSignal,
    connected: () => void,
    scopes: readonly ExternalScope[],
  ): Promise<HostMcpServer>;
  /** The owner's connection to a running agent's community, which need not be
   * the selected one: read the agent's conversations through this. */
  relay(agent: AgentKey): RelayData | undefined;
  /** Conversation reads may use the agent’s identity for channels its owner cannot read. */
  conversationReads?(agent: AgentKey): AgentReads | undefined;
  /** The agent's `core` memory, as this device keeps it current: its text,
   * `null` when it has none, or undefined when it could not be read. A start
   * reads it here, which needs no relay request once this device has read it
   * once; the host refreshes it, so no agent type does. Rejects only when
   * `signal` aborts. */
  core(
    agent: AgentKey,
    signal?: AbortSignal,
  ): Promise<string | null | undefined>;
  /** Set when `instructionBlocks` and `subscribeInstructions` exist. */
  readonly instructionReads?: true;
  /** The instruction blocks the owner's agent `pubkey` (local to this
   * device) carries into its next turn in a conversation: a channel, or a
   * thread when `root` is set. Reads the Solo chat's Canvas and the agent's
   * `core` memory on each call. Undefined when `pubkey` is not one of the
   * owner's agents or is not ready here. Needs `host.agentInstructionReads`
   * in the manifest, and rejects without it: the blocks hold the agent's
   * memory, the owner's Canvas and other plugins' instructions. */
  instructionBlocks?(
    pubkey: string,
    place: Readonly<{ channelId: string; root?: string }>,
  ): Promise<AgentInstructionBlocks | undefined>;
  /** Calls `listener` when the blocks may have changed: an agent's settings
   * or teams, or a plugin turning on or off. A Canvas, memory or base
   * instructions edit, or what a plugin sets for one conversation, may not
   * call it: read again when the owner opens your view. It stops when your
   * plugin does. Needs `host.agentInstructionReads`, and throws without
   * it. */
  subscribeInstructions?(listener: () => void): () => void;
  /** Where agent types keep what they save for an agent, such as its
   * sessions. Every program that runs this machine's agents shares it, so
   * keep each agent's state under its own `key`, which is its membership's
   * in one community. A write is saved only once its promise settles. */
  readonly storage: AgentStore;
  /** Makes an agent of `type` in the selected community: here, or with a
   * hosted type at its provider. A hosted one whose setup then fails is kept
   * as `unfinished`. */
  create(input: NewAgent): Promise<Agent>;
  /** Local, unsaved requests; closing a review discards its request. */
  creationRequests(): readonly AgentCreationRequest[];
  dismissCreation(id: string): void;
  /** Creates only after the owner reviews the usual creation form. */
  approveCreation(id: string, input: NewAgent): Promise<Agent>;
  /** Local, unsaved change requests; closing a review discards its request. */
  updateRequests(): readonly AgentUpdateRequest[];
  dismissUpdate(id: string): void;
  /** Saves the owner-reviewed edit form, the agent's settings with the
   * request's changes, to the request's agent. */
  approveUpdate(id: string, input: NewAgent, opened?: Agent): Promise<void>;
  /** Local, unsaved team change requests; closing a review discards one. */
  teamUpdateRequests(): readonly TeamUpdateRequest[];
  dismissTeamUpdate(id: string): void;
  /** Saves the owner-reviewed name and instructions to the request's team,
   * refused once the team changed since the request. */
  approveTeamUpdate(
    id: string,
    input: Pick<Team, "name" | "instructions">,
  ): Promise<void>;
  /** Continues an unfinished hosted agent's setup. */
  finish(pubkey: string): Promise<Agent>;
  /** Identities earlier agent systems saved on this machine that are not
   * Agents yet, old Buzz's teams with all their members, and which of those
   * members are already in Yours. */
  portable(): Promise<FoundAgents>;
  /** Imports one as an agent of `type` in the selected community: an identity
   * from `portable` keeps its key, name and picture, and a shared agent gets a
   * new key with its name and picture. Either keeps whatever of its
   * instructions and workspace the type adopts; its other settings stay behind. */
  port(input: PortInput): Promise<Ported>;
  /** Imports an old Buzz team from `portable`, as read now, into the selected
   * community: each member not here yet as an agent of `type`, then the team's
   * copy there with every member here. A team imported before keeps its name,
   * instructions and members here. */
  portTeam(input: Readonly<{ id: string; type: string }>): Promise<TeamPort>;
  /** Saves the owner's change. Its name and config change in every
   * community the agent is in; its picture and attention only in this one. */
  save(agent: AgentKey, change: AgentChange): Promise<void>;
  /** Saves `list` as the agent's MCP servers with its settings, which sync
   * it. */
  setMcp?(agent: AgentKey, list: McpList): Promise<void>;
  /** The list the agent starts with now, from its live config. */
  currentMcp?(agent: AgentKey): McpStatus | undefined;
  /** The History of each of the agent's synced config sides; undefined while
   * none syncs here. */
  configHistory(agent: AgentKey): ConfigHistory | undefined;
  /** The History of a synced team's name and instructions; undefined for a
   * team kept only on this device. */
  teamHistory(id: string): ConfigHistory | undefined;
  /** Previews the destination config and transferable settings the same
   * migration used by `retype` will produce, without changing the agent. */
  previewRetype(agent: AgentKey, type: string): RetypePreview;
  /** Makes it an agent of `type` in every community it is in, keeping its
   * identity and attention. Its new config is the type's defaults with
   * whatever the old type carries and the new one adopts, or the reviewed
   * destination draft, saved against the `base` its preview showed; returns
   * what of the old config stayed behind. Once it can save, it stops any turn
   * the agent is working on, in every community, leaving the mentions it
   * stopped `interrupted` for the owner to resume. */
  retype(
    agent: AgentKey,
    type: string,
    change?: Readonly<{ config: unknown }>,
    base?: ConfigBase,
    onRevision?: (side: Side, revision: string) => void,
  ): Promise<readonly (keyof Carry)[]>;
  /** Stops it for good, leaves its channels and archives it in its
   * community, and only then deletes its record, key and settings. When that
   * cannot finish, as offline, nothing is deleted and nothing retries it: it
   * stays listed and stopped, and this rejects saying so; Delete again runs it
   * all again. Called while one runs, it joins it. A hosted agent is archived,
   * leaves its channels and is removed from its provider before this resolves.
   * One on another device is deleted there. An agent here leaves every
   * community it is in this way, one at a time; one whose community cannot
   * be reached stays, and the rejection names it. */
  remove(agent: AgentKey): Promise<void>;
  /** The communities the owner's agent `pubkey` is in on this device, as
   * Delete leaves them: each one's origin, whether it is connected, and
   * whether a Delete or Remove there started and hasn't finished. */
  memberships(pubkey: string): readonly Readonly<{
    key: AgentKey;
    origin: string;
    connected: boolean;
    deleting?: true;
  }>[];
  /** Deletes the agent from a community Delete cannot reach without leaving
   * it there: it may stay in that community's channels. */
  forget(agent: AgentKey): Promise<void>;
  /** Takes a hosted agent out of Buzz without its provider, as Delete does
   * after its provider removes it: unshared, its record deleted and its setup
   * dropped. Refused unless a Delete here archived it and its provider
   * couldn't remove it, so its provider may still hold it. */
  removeFromBuzz(agent: AgentKey): Promise<void>;
  /** The owner's agents on this device that the selected community can add:
   * each in one of its other communities, by its home there. */
  joinable(): readonly Agent[];
  /** Adds one of the owner's agents from another community to the selected
   * one, with the same key, name, type and settings; its attention and
   * conversations here are its own. */
  join(agent: AgentKey): Promise<Ported>;
  /** Signs the agent in to the selected community, by publishing its profile
   * there as it, unless that is done. Until it signs in there, the relay does
   * not know whose agent it is. */
  ensure(pubkey: string): Promise<void>;
  /** Takes the agent out of its community, as Delete does, and keeps it in
   * its others. Refused for its last one, which only Delete leaves. */
  leave(agent: AgentKey): Promise<void>;
  /** Whether the owner can stop the agent's turns from here: a hosted
   * agent's through its provider, or one on another of the owner's devices
   * with a NIP-AO stop frame. That one is asked through `conversation`,
   * the agent activity of the conversation's own session, and must be proven
   * the owner's there: its telemetry reached that session, or the owner's
   * agent list in that community has it elsewhere. A turn confirmed at the
   * top level of the `channelLevel` channel stops only the second way, and
   * only in a DM: elsewhere a rootless stop reaches every thread. */
  interruptible(
    agent: AgentKey,
    conversation?: RelaySession["agentActivity"],
    channelLevel?: string,
  ): boolean;
  /** A hosted agent's instructions, through its provider; undefined unless
   * the agent is hosted here and its provider offers them. Each call stops
   * with the agent's community connection. */
  hostedInstructions(agent: AgentKey): HostedInstructions | undefined;
  /** Reads a hosted agent's attention through its provider; undefined unless
   * the agent is hosted here and set up, its provider offers it and has a
   * session. Each read stops with the agent's community connection. */
  hostedAttention(agent: AgentKey): HostedAttentionRead | undefined;
  /** Session controls are available only in the copy holding this agent. */
  sessionState(agent: AgentKey, place: SessionPlace): SessionState;
  session(
    agent: AgentKey,
    place: SessionPlace,
    action: SessionControlAction,
  ): Promise<void>;
  /** Gives one conversation of the owner's local agent its own working
   * folder, before its first turn: its session starts there, with that
   * folder's repository configuration, and the agent's workspace stays
   * reachable. `place` names the conversation as session controls do; a DM
   * or Solo chat has no root, and rejects one, as a huddle room rejects any
   * folder. `path` is absolute or `~/…` and must be an
   * existing directory. Resolves with the folder, without symbolic links.
   * Kept on this device only, and set once: the same folder again resolves,
   * another rejects, as does a conversation that already has a session.
   * Requires `host.files`. Rejects for a harness without conversation
   * folders, or an agent on an execution target. A folder that
   * is later removed makes the conversation's next turn fail, naming it. */
  assignConversationFolder(
    agent: AgentKey,
    place: SessionPlace,
    path: string,
  ): Promise<string>;
  /** The folder `assignConversationFolder` gave the conversation, if any. */
  conversationFolder(agent: AgentKey, place: SessionPlace): string | undefined;
  /** Gives the owner's local agent standing instructions in one
   * conversation: each of its turns there shows them, after the instructions
   * plugins give every turn. Text replaces any the conversation had, and
   * empty text clears them. At most 8 KiB (UTF-8, after trimming). `place`
   * names the conversation as session controls do; a DM, a Solo chat or a
   * channel-scoped agent has no root, and rejects one, as a huddle room
   * rejects any instructions. Kept on this device for now, also when the
   * agent leaves the community, and dropped when it is deleted. Plugins
   * only. */
  setConversationInstructions(
    agent: AgentKey,
    place: SessionPlace,
    text: string,
  ): Promise<void>;
  /** The text `setConversationInstructions` gave the conversation, if any. */
  conversationInstructions(
    agent: AgentKey,
    place: SessionPlace,
  ): Promise<string | undefined>;
  /** Replaces sections of the base prompt for the owner's local agent in
   * one conversation, which the calling plugin then manages: `sections` is
   * section ID → text, and the agent's next turn there starts from them.
   * It replaces the plugin's whole set; none clears it. Each ID must be one
   * the plugin's manifest declares in `host.agentPromptSections`. Each text
   * has from 1 to 4096 bytes (UTF-8, after trimming), and the set at most
   * 12 KiB: a plugin cannot turn a section off. `place` follows the rules
   * of `setConversationInstructions`. Rejects while another plugin that is
   * on manages the conversation, for an agent type that does not support
   * it, and for an agent with one session for its whole community. The owner's own choice for a section wins over the
   * plugin's text, and a protected agent uses none: `conversationSections`
   * tells. Kept on this device, and dropped when the agent is deleted.
   * Plugins only. */
  setConversationSections(
    agent: AgentKey,
    place: SessionPlace,
    sections: Readonly<Record<string, string>>,
  ): Promise<void>;
  /** What the calling plugin's `setConversationSections` gave the
   * conversation, with whether a prompt built now uses each text. It does
   * not while the owner's choice for the section applies (`"owner"`), for a
   * protected agent (`"protected"`), for Working location on an execution
   * target (`"target"`), for an agent with one session for its whole
   * community (`"community"`), while the plugin is not active, once its manifest
   * no longer declares the section, or once the agent has a type that does
   * not support it. Undefined when the plugin gave none. */
  conversationSections(
    agent: AgentKey,
    place: SessionPlace,
  ): Promise<Readonly<Record<string, ConversationSection>> | undefined>;
  /** Stops the agent's turn in one conversation: through a hosted agent's
   * provider, or by asking the device running it. True once the turn was
   * told to stop, which may end a little later; false when nothing there was
   * running. Rejects when the agent's device doesn't answer. A null
   * `threadRootId` is a turn confirmed at a DM's top level. */
  interrupt(
    agent: AgentKey,
    place: Readonly<{ channelId: string; threadRootId: string | null }>,
    conversation?: RelaySession["agentActivity"],
  ): Promise<boolean>;
  /** Leaves private context for the agent's next turn in a conversation: text at
   * the end of that turn's prompt that nobody else sees, such as what the
   * owner did since its last turn. False unless this copy runs the agent,
   * so the plugin can say it another way. Notes are not saved: one left
   * when the app quits is gone. Pass a thread root for a thread conversation;
   * omit it for a channel conversation, including Solo chats. Thread sessions
   * never take notes addressed only to their channel. */
  note(
    agent: AgentKey,
    channelId: string,
    text: string,
    root?: string,
  ): boolean;
  /** Unarchives an imported agent whose archive state was not checked, as
   * import does, keeping its key and settings. Resolves with what is left. */
  unarchive(agent: AgentKey): Promise<string | undefined>;
  /** Names what plugin `provider` protects for the signed-in owner: their
   * agents, then "new agents" when it holds their defaults. */
  protectedBy(provider: string): Promise<string[]>;
  /** Before plugin `provider` is deleted, removes the protection it gives the
   * owner's agents and defaults, so none is left bound to a missing plugin.
   * Rejects, leaving the plugin, if any agent cannot be released. */
  releaseProtection(provider: string): Promise<void>;
  /** Whether a watch's classifier can run now in `community`, an agent's
   * relay. */
  classifier(community: string): ClassifierAvailability;
  /** Creates a team, or replaces the one with `id`. Members, by pubkey, must
   * be agents on this device or, for a synced team, its home community's
   * hosted agents whose setup finished. Each community has the members that
   * are in it. */
  saveTeam(team: TeamChange): Promise<Team>;
  /** Whether Save puts the team with `id`, or the new team `draft`, in
   * `community`, by default the selected one: a synced team homed there, or a
   * new team where it syncs. Only such a team can have that community's
   * hosted agents. */
  teamHere(team: Pick<TeamChange, "id" | "draft">, community?: string): boolean;
  /** Deletes the team; its agents are untouched. */
  removeTeam(id: string): Promise<void>;
  /** Keeps the local team with `id` from moving to its community, as while
   * its editor has unsaved changes, until the returned release. */
  holdTeam(id: string): () => void;
  /** Where the team's config lives, for its status line. */
  teamSync(id: string): SyncState;
  /** Where the agent's config lives here, for its status line; undefined
   * for a hosted agent, or while its first copy is being made or checked. */
  agentSync(agent: AgentKey): SyncState | undefined;
};
export type ConfigHistory = Readonly<{
  read: SnapshotRead;
  sides: readonly Readonly<{
    side: Side;
    expected: Expected;
    head: RelayEvent | undefined;
    version: number;
  }>[];
  /** What a settings revision must fit to be reverted to. */
  settings?: SettingsCheck;
  /** Why settings cannot be revised by this client, independent of snapshot validity. */
  settingsProblem?: string | undefined;
  /** Saves a revert or restore of `side`, as History builds it. */
  revise(
    side: Side,
    template: ReturnType<typeof revertTemplate>,
  ): Promise<RevertOutcome>;
}>;
declare module "@deepseek-ai/cordis" {
  interface Context {
    agents: Agents;
  }
}
/** What Agents needs of the communities: the viewer, the selected one, and
 * a connection to any joined one without selecting it. */
export type AgentCommunities = Pick<
  Communities,
  "snapshot" | "subscribe" | "open"
>;
