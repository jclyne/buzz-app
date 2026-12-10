import { BuilderlabLogoIcon } from "../../../shared/design-system/icons";
import { createRemoteActivityTab } from "./RemoteActivityTab";
import { createSettingsTab } from "./Instructions";
import { createProfileActions } from "./SignInFooter";
import {
  creationConfig,
  createCreationAction,
  createCreationFields,
  EMPTY_CREATION,
  type CreationConfig,
} from "./Create";
import type { AgentType } from "../../../features/agents/service";
import type { RelayData } from "../../../features/relay/service";
import type { AgentClient } from "../agents/client";
import {
  clearRegistration,
  type RegistrationIntent,
} from "../agents/registration";
import { SharedAttestationError } from "../agents/shared-attestation";
import { sessionTarget, type BuilderlabSession } from "../session";

const PREFIX = "buzz.builderlab.adapter-identity.v1:";
type Identity = {
  target: string;
  subject: string;
  id: string;
  registration?: RegistrationIntent;
};

/** Bridge Agents' lifecycle and provider settings to Beekeeper. */
export function builderlabType(
  client: AgentClient,
  session: BuilderlabSession,
  relay: RelayData,
  openIdentity?: () => void,
  openSettings?: (section: string) => void,
): AgentType {
  const scope = () => ({
    target: sessionTarget(session),
    subject: session.credential().account.subject,
  });
  function remember(
    pubkey: string,
    id: string,
    registration?: RegistrationIntent,
  ) {
    // Retain the backend ID for delete replay, including after backend removal.
    // This contains neither a credential nor an owner proof.
    const saved: Identity = { ...scope(), id };
    if (registration) saved.registration = registration;
    localStorage.setItem(PREFIX + pubkey, JSON.stringify(saved));
    return saved;
  }
  function identity(pubkey: string): Identity | undefined {
    const saved = localStorage.getItem(PREFIX + pubkey);
    if (saved === null) return undefined;
    const value: Identity = JSON.parse(saved);
    if (
      !value ||
      typeof value.target !== "string" ||
      typeof value.subject !== "string" ||
      typeof value.id !== "string" ||
      !value.id.trim()
    )
      throw new Error("Saved Builderlab agent identity is invalid.");
    const current = scope();
    // Another server's agent is managed only from one of its communities.
    if (value.target !== current.target)
      throw new Error(
        "This agent is on another Builderlab server. Open one of its communities to manage it.",
      );
    if (value.subject !== current.subject)
      throw new Error(
        "Sign in to the Builderlab account that created this agent.",
      );
    return value;
  }
  /** The agent's saved identity, else the signed-in account's listing of it. */
  async function resolve(pubkey: string, signal: AbortSignal) {
    const saved = identity(pubkey);
    if (saved) return saved;
    const credential = session.credential();
    const agent = (await client.list(signal)).find(
      (row) => row.pubkey === pubkey,
    );
    if (session.credential() !== credential)
      throw new DOMException("Builderlab session changed.", "AbortError");
    if (!agent) throw new Error("Agent not found in this Builderlab account.");
    return remember(pubkey, agent.id);
  }
  /** The signed-in account's listing of the agent, with its instructions.
   * It never starts browser login: only the pane's Sign in does, so a tab
   * that reads instructions when it opens asks the owner to sign in first. */
  async function listed(pubkey: string, signal: AbortSignal) {
    const credential = session.credential();
    const agent = (await client.list(signal)).find(
      (row) => row.pubkey === pubkey,
    );
    if (session.credential() !== credential)
      throw new DOMException("Builderlab session changed.", "AbortError");
    if (!agent) throw new Error("Agent not found in this Builderlab account.");
    return agent;
  }
  /** Runs an operation on the server it started on: a selection that moves
   * the session to another server aborts it before its next request. */
  async function pinned<T>(
    signal: AbortSignal,
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const target = sessionTarget(session);
    const moved = new AbortController();
    const stop = session.subscribe(() => {
      if (sessionTarget(session) !== target)
        moved.abort(
          new Error(
            "The selected community uses another Builderlab server. Try again from this agent's community.",
          ),
        );
    });
    try {
      return await run(AbortSignal.any([signal, moved.signal]));
    } finally {
      stop();
    }
  }
  /** The community relay's key, when `community` is the one in view and its
   * relay lets hosted agents be shared: the key signs a shared agent's
   * receipts. */
  function sharingRelay(community: string) {
    const current = relay.snapshot();
    const origin = current.origin;
    if (
      current.status !== "ready" ||
      !origin ||
      !current.session.groups ||
      !current.session.workflowAuthority ||
      new URL(origin).host !== new URL(community).host
    )
      throw new Error(
        "Shared agents aren't available here. Open the agent's community and try again.",
      );
    return current.session.workflowAuthority;
  }
  /** Has Beekeeper attest a shared agent, then saves its settings. Its
   * registration stays until Beekeeper has ended the setup: a retry before
   * then recovers the same agent. */
  async function finishShared(
    pubkey: string,
    community: string,
    draft: CreationConfig | undefined,
    saved: Identity | undefined,
    signal: AbortSignal,
  ) {
    try {
      await client.activateShared(pubkey, sharingRelay(community), signal);
    } catch (error) {
      if (
        saved?.registration &&
        error instanceof SharedAttestationError &&
        error.terminal
      )
        clearRegistration(saved.registration);
      throw error;
    }
    if (saved?.registration) clearRegistration(saved.registration);
    if (!draft) return;
    try {
      await client.configure(pubkey, draft, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      // The agent is active: it stays unfinished here, to save these again.
      throw new Error(
        "The shared agent is ready, but its settings weren't saved. Try again.",
      );
    }
  }
  async function validateCreation(config: unknown, signal: AbortSignal) {
    await session.ensureSignedIn(signal);
    const catalog = await client.modelCatalog(signal);
    const draft = creationConfig(config);
    if (draft.subject !== session.credential().account.subject)
      throw new Error(
        "Sign in to the Builderlab account that selected these model settings.",
      );
    if (
      !catalog.models
        .find((model) => model.id === draft.modelId)
        ?.supportedReasoningEfforts.includes(draft.reasoningEffort)
    )
      throw new Error(
        "Choose a model and thinking level offered in the model catalog.",
      );
    return draft;
  }
  return {
    id: "builderlab",
    title: "Builderlab",
    icon: BuilderlabLogoIcon,
    description: "Sign in to Builderlab when creating an agent.",
    defaults: () => ({ config: { ...EMPTY_CREATION } }),
    // Instructions brought to a new agent, as from an agent card.
    adopt: (carry, saved) => ({
      ...(saved as CreationConfig),
      instructions:
        carry.instructions ?? (saved as CreationConfig).instructions,
    }),
    ...createCreationFields(client, session, relay),
    CreateAction: createCreationAction(session),
    ProfileActions: createProfileActions(session),
    tabs: [
      {
        id: "settings",
        title: "Settings",
        role: "settings",
        splitSettings: true,
        component: createSettingsTab(client, session, openIdentity),
      },
      {
        id: "activity",
        title: "Activity",
        role: "activity",
        component: createRemoteActivityTab(
          relay,
          client,
          session,
          openSettings,
        ),
      },
    ],
    remote: {
      provision: ({ name, picture, community, config, signal }) =>
        pinned(signal, async (signal) => {
          const { shared } = await validateCreation(config, signal);
          if (shared) sharingRelay(community);
          const agent = await client.register(
            name,
            signal,
            ({ pubkey, id }, intent) => remember(pubkey, id, intent),
            picture,
            shared ? community : undefined,
          );
          return {
            pubkey: agent.pubkey,
            ...(agent.picture ? { picture: agent.picture } : {}),
            ...(agent.shared ? { shared: true as const } : {}),
          };
        }),
      shared: ({ pubkey, signal }) =>
        pinned(signal, async (signal) => {
          try {
            await session.ensureSignedIn(signal);
            const row = (await client.list(signal)).find(
              (agent) => agent.pubkey === pubkey,
            );
            return row ? row.shared === true : undefined;
          } catch (error) {
            // Setup then goes by what it saved, and a refusal below says more.
            if (signal.aborted) throw error;
            return undefined;
          }
        }),
      activate: ({ pubkey, auth, community, config, signal }) =>
        pinned(signal, async (signal) => {
          await session.ensureSignedIn(signal);
          const saved = identity(pubkey);
          const draft =
            config === undefined
              ? undefined
              : await validateCreation(config, signal);
          // Agents persisted unfinished setup before invoking activation.
          // Until here, a failed setup write must still replay the original
          // provision.
          if (saved?.registration) clearRegistration(saved.registration);
          try {
            await client.activate(pubkey, auth, community, signal);
          } catch (error) {
            // Beekeeper refuses an owner's authorization for a shared agent.
            // If it holds this one as shared, finish it that way.
            const refused =
              error instanceof Error &&
              "status" in error &&
              error.status === 400;
            const row = refused
              ? (await client.list(signal).catch(() => [])).find(
                  (agent) => agent.pubkey === pubkey,
                )
              : undefined;
            if (!row?.shared) throw error;
            return finishShared(pubkey, community, draft, saved, signal);
          }
          if (draft) await client.configure(pubkey, draft, signal);
        }),
      activateShared: ({ pubkey, community, config, signal }) =>
        pinned(signal, async (signal) => {
          await session.ensureSignedIn(signal);
          const saved = identity(pubkey);
          const draft =
            config === undefined
              ? undefined
              : await validateCreation(config, signal);
          return finishShared(pubkey, community, draft, saved, signal);
        }),
      profile: ({ signal, ...profile }) =>
        pinned(signal, async (signal) => {
          await session.ensureSignedIn(signal);
          await client.updateProfile(profile, signal);
        }),
      interrupt: ({ pubkey, signal, ...place }) =>
        pinned(signal, async (signal) => {
          // A stop is urgent: it never waits on an interactive sign-in.
          session.credential();
          return client.cancelTurn(
            await resolve(pubkey, signal),
            place,
            signal,
          );
        }),
      instructions: {
        get: ({ pubkey, signal }) =>
          pinned(
            signal,
            async (signal) => (await listed(pubkey, signal)).instructions ?? "",
          ),
        set: ({ pubkey, instructions, signal }) =>
          pinned(signal, async (signal) => {
            await client.updateInstructions(
              await listed(pubkey, signal),
              instructions,
              signal,
            );
          }),
      },
      // Read when Attention asks; never starts sign-in, so a signed-out
      // owner sees no remote attention until they sign in.
      attention: {
        read: ({ pubkey, community, signal }) =>
          pinned(signal, async (signal) =>
            client.attention(await resolve(pubkey, signal), community, signal),
          ),
        // One sign-in of one account on one server; none when signed out or
        // while the account cannot use remote agents.
        session: () => {
          try {
            const { account, revision } = session.credential();
            if (!account.canUseRemoteAgents) return undefined;
            return JSON.stringify([
              sessionTarget(session),
              account.subject,
              revision,
            ]);
          } catch {
            return undefined;
          }
        },
        subscribe: (listener) => session.subscribe(listener),
      },
      remove: ({ pubkey, signal }) =>
        pinned(signal, async (signal) => {
          await session.ensureSignedIn(signal);
          const saved = await resolve(pubkey, signal);
          await client.delete(saved, signal);
          if (saved.registration) clearRegistration(saved.registration);
        }),
    },
  };
}
