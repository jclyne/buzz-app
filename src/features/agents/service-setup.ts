import { createLocalAgentActivity } from "./local-activity";
import { Context } from "@deepseek-ai/cordis";
import { expect, vi } from "vitest";
import type { RelayEvent } from "../relay/events";
import type { AgentIdentity } from "./native";
import {
  type Agent,
  AgentsService,
  type AgentType,
  type ConfigBinding,
  type Delivery,
} from "./service";
import { DecisionsService } from "../decisions/service";
import { TypeSafeKeys } from "../../bundled/typesafe/key";
import { typesafeProvider } from "../../bundled/typesafe";
import type { AgentStore } from "./state";
import { memoryStorage } from "./test-fakes";
import type { DeviceSettings } from "../../shared/device-settings";
import {
  bot,
  channel,
  fakeCommunities,
  fakeNative,
  fakeRelay,
  viewer,
} from "./service-testing";

// The agents service set up over its fakes, shared by its tests.
export type Config = { reply: string };
/** Turns on a plugin that shows Attention, as the Attention plugin does. */
export const showAttention = (ctx: Context, revision: string) =>
  ctx
    .extend({ pluginOwner: Object.freeze({ id: "buzz.watching", revision }) })
    .plugin({
      inject: ["agents"],
      apply: (scope: Context) => scope.agents.controlAttention(),
    });
export async function setup({
  storage = memoryStorage() as AgentStore,
  identities = [] as AgentIdentity[],
  listed = [] as RelayEvent[],
  history = [] as RelayEvent[],
  pendingChannels = [] as string[],
  timeoutMs = 60_000,
  runOnce = undefined as AgentType<Config>["runOnce"],
  voice = undefined as AgentType<Config>["voice"],
  jev = undefined as ConstructorParameters<typeof TypeSafeKeys>[0] | undefined,
  binding = undefined as ((agent: Agent) => ConfigBinding) | undefined,
  sessionControls = undefined as
    | Pick<NonNullable<AgentType<Config>["sessionControls"]>, "state" | "run">
    | undefined,
  resumes = false,
  credentialsRenewed = undefined as AgentType<Config>["credentialsRenewed"],
  invocationRouting = false,
  sessionAdmission = false,
  supportsGuardedWake = undefined as AgentType<Config>["supportsGuardedWake"],
  /** Settings the type syncs across devices. */
  syncedSettings = undefined as AgentType<Config>["syncedSettings"],
  protection = undefined as true | undefined,
  protectionUnavailable = undefined as string | undefined,
  retire = undefined as AgentType<Config>["retire"],
  readFile = undefined as AgentType<Config>["readFile"],
  /** How `run` answers, from the first delivery on. */
  answer = undefined as AgentType<Config>["run"],
  pluginActive = (): boolean => true,
  subscribePlugin = (_listener: () => void) => () => {},
  /** Whether the Attention plugin is on once startup is over. */
  attention = true,
  /** Whether another plugin is still starting after setup, so startup is not
   * over. */
  starting = false,
  /** The Buzz settings agents' runs can change. */
  deviceSettings = undefined as DeviceSettings | undefined,
  /** The echo type's plugin revision: "bundled" for a bundled harness. */
  revision = "one",
  /** The example type's id, "echo" unless a test needs a real harness's. */
  typeId = "echo",
  conversationFolders = undefined as true | undefined,
  conversationSections = undefined as true | undefined,
  execution = undefined as true | undefined,
  /** The base prompt sections the example plugin's manifest declares. */
  promptSections = [] as readonly string[],
  sessions = undefined as AgentType<Config>["sessions"],
  /** Extends the community's session and the native fake before anything
   * binds them. */
  extend = undefined as
    | ((fakes: {
        session: ReturnType<typeof fakeRelay>["session"];
        native: ReturnType<typeof fakeNative>;
      }) => void)
    | undefined,
} = {}) {
  const ctx = new Context();
  let settled = false;
  // As the plugin runtime does, startup's end notifies status listeners.
  const statusListeners = new Set<() => void>();
  const settle = () => {
    settled = true;
    for (const listener of statusListeners) listener();
  };
  /** The plugins that are active, by id. */
  const owners = new Map<string, NonNullable<Context["pluginOwner"]>>();
  /** The plugins that are on and not active: starting, or failed to start. */
  const inactive = new Set<string>();
  ctx.provide("pluginStatus", {
    isActive: pluginActive,
    promptSections: (id) => owners.get(id)?.agentPromptSections,
    on: (id) => owners.has(id) || inactive.has(id),
    subscribe: (listener: () => void) => {
      statusListeners.add(listener);
      const stop = subscribePlugin(listener);
      return () => {
        statusListeners.delete(listener);
        stop();
      };
    },
    settled: () => settled,
  });
  const fake = fakeRelay();
  const second = fakeRelay("https://other.example.test");
  const client = fakeCommunities(fake, second);
  const native = fakeNative(identities);
  extend?.({ session: fake.session, native });
  fake.listed.push(...listed);
  fake.history.push(...history);
  for (const id of pendingChannels) fake.pending.add(id);
  const authorize = vi.fn(
    async (_: string, __: AbortSignal) =>
      ["auth", viewer, "", "f".repeat(128)] as const,
  );
  const activity = createLocalAgentActivity();
  // The TypeSafe plugin on the real decisions service, over a fake key store.
  const decisions = jev ? new DecisionsService(ctx, undefined) : undefined;
  const typesafe = jev ? new TypeSafeKeys(jev) : undefined;
  if (typesafe) {
    typesafe.load();
    await ctx
      .extend({ pluginOwner: { id: "buzz.typesafe", revision: "one" } })
      .plugin((scope) =>
        scope.decisions.registerProvider(typesafeProvider(typesafe)),
      )
      .await();
  }
  const service = new AgentsService(
    ctx,
    client.communities,
    native,
    storage,
    authorize,
    activity,
    decisions,
    binding,
    deviceSettings,
  );
  const example = Object.freeze({
    id: "example",
    revision,
    agentPromptSections: promptSections,
  });
  owners.set(example.id, example);
  const plugin = ctx.extend({ pluginOwner: example });
  const run =
    vi.fn<(delivery: Delivery<Config>) => void | Promise<void>>(answer);
  const type: AgentType<Config> = {
    ...(sessionAdmission ? { sessionAdmission: true } : {}),
    ...(invocationRouting ? { invocationRouting: true } : {}),
    ...(supportsGuardedWake ? { supportsGuardedWake } : {}),
    id: typeId,
    title: "Echo",
    timeoutMs,
    adopt: (carry, saved) => ({ reply: carry.instructions ?? saved.reply }),
    carry: ({ reply }) => ({ instructions: reply, workspace: "~/echo" }),
    describeMigration: () => [
      { id: "model", label: "Model", isOverride: true },
      { id: "thinking", label: "Thinking", isOverride: true },
      {
        id: "sessions",
        label: "Sessions",
        isOverride: true,
        unchangedKey: "channel",
      },
      {
        id: "equivalent",
        label: "Equivalent setting",
        isOverride: true,
        unchangedKey: "same",
      },
      { id: "default", label: "Default setting", isOverride: false },
    ],
    defaults: () => ({
      config: { reply: "ok" },
      attention: {
        "interest/default": { type: "interest", instructions: "Be brief." },
        "watch/channel": {
          type: "event",
          interest_id: "default",
          enabled: true,
          since: 1,
          channels: [channel],
          kinds: [9],
          tags: { t: ["deploy"] },
        },
      },
    }),
    models: async () => ({
      current: "fast",
      models: [
        {
          id: "fast",
          label: "Fast",
          efforts: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
        },
        { id: "deep", label: "Deep", efforts: [{ id: "max", label: "Max" }] },
      ],
    }),
    run,
    ...(voice ? { voice } : {}),
    ...(protection ? { protection } : {}),
    ...(protectionUnavailable ? { protectionUnavailable } : {}),
    ...(retire ? { retire } : {}),
    ...(readFile ? { readFile } : {}),
    ...(runOnce ? { runOnce } : {}),
    ...(sessionControls
      ? {
          sessionControls: {
            scope: () => "thread" as const,
            subscribe: () => () => {},
            ...sessionControls,
          },
        }
      : {}),
    ...(resumes ? { resumes } : {}),
    ...(credentialsRenewed ? { credentialsRenewed } : {}),
    ...(syncedSettings ? { syncedSettings } : {}),
    ...(conversationFolders ? { conversationFolders } : {}),
    ...(conversationSections ? { conversationSections } : {}),
    ...(execution ? { execution } : {}),
    ...(sessions ? { sessions } : {}),
  };
  plugin.agents.register(type);
  // The Attention plugin starts after the type, then startup is over.
  const watching = attention ? showAttention(ctx, "one") : undefined;
  await watching;
  if (!starting) settle();
  await vi.waitFor(() => expect(service.snapshot().status).toBe("ready"), {
    // Keep fake-clock advancement unchanged in the timer behavior cases.
    interval: vi.isFakeTimers() ? 50 : 1,
  });
  return {
    activity,
    service,
    owners,
    inactive,
    typesafe,
    decisions,
    /** Ends startup, as when the last plugin finishes starting. */
    settleStartup: settle,
    type,
    native,
    storage,
    run,
    emit: fake.emit,
    cache: fake.cache,
    forget: fake.forget,
    confirm: fake.confirm,
    listing: fake.listing,
    connect: fake.connect,
    readsCommunity: fake.readsCommunity,
    signIn: fake.signIn,
    fail: fake.fail,
    relay: fake.relay,
    reconnecting: fake.reconnecting,
    reload: fake.reload,
    recover: fake.recover,
    live: fake.live,
    unrouted: fake.unrouted,
    learned: fake.learned,
    opened: fake.opened,
    pending: fake.pending,
    memories: fake.memories,
    archives: fake.archives,
    session: fake.session,
    history: fake.history,
    attended: fake.attended,
    authorize,
    plugin,
    watching,
    presence: fake.presence,
    second,
    select: client.select,
    leave: client.leave,
    communities: client.communities,
    ctx,
  };
}

/** A relay agent the owner runs on this device. */
export const echo = {
  pubkey: bot,
  relay: "wss://relay.example.test",
  owner: viewer,
  type: "example/echo",
  name: "Echo",
  deleted: false,
};
