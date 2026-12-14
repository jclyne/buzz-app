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
import { readSharedGrants } from "../../../features/shared-agents/grants";
import { SharedAttestationError } from "../agents/shared-attestation";
import {
  sessionTarget,
  type BuilderlabSession,
  type Credential,
} from "../session";

const PREFIX = "buzz.builderlab.adapter-identity.v1:";
const DELETION_READ_MS = 3_000;
const DELETION_WAIT_MS = 8_000;
/** A read still unanswered by now is given up on. */
const DELETION_CAP_MS = 30_000;

/** `work`'s result, or undefined once `ms` has passed without one. */
function withinTime<T>(work: Promise<T>, ms: number) {
  return new Promise<T | undefined>((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** `read`'s result, or the rejection of `signal` first. */
function abortable<T>(read: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    read
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}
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
  /** What reads a shared agent's grants, when `community` is the one in view
   * and its relay keeps groups: the relay's key, which names the groups, and
   * a read of the relay's own answer. */
  function sharingRelay(community: string) {
    const current = relay.snapshot();
    const origin = current.origin;
    if (
      current.status !== "ready" ||
      !origin ||
      !current.session.groups ||
      !current.session.workflowAuthority ||
      !current.session.snapshotRead ||
      new URL(origin).host !== new URL(community).host
    )
      throw new Error(
        "Shared agents aren't available here. Open the agent's community and try again.",
      );
    return {
      key: current.session.workflowAuthority,
      read: current.session.snapshotRead,
    };
  }
  /** Has Beekeeper activate a shared agent, which signs the grants to its
   * groups as its owner, and checks the relay holds them, then saves its
   * settings. Its registration stays until Beekeeper has ended the setup: a
   * retry before then recovers the same agent. */
  async function finishShared(
    pubkey: string,
    community: string,
    draft: CreationConfig | undefined,
    saved: Identity | undefined,
    signal: AbortSignal,
  ) {
    const { key, read } = sharingRelay(community);
    try {
      await client.activateShared(pubkey, signal);
    } catch (error) {
      if (
        saved?.registration &&
        error instanceof SharedAttestationError &&
        error.terminal
      )
        clearRegistration(saved.registration);
      throw error;
    }
    // Active at Beekeeper is not enough: the relay's grants are what let the
    // groups use it.
    await readSharedGrants(read, key, pubkey, signal);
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
  /** The sign-in's credential, or undefined without one. */
  function signedIn() {
    try {
      return session.snapshot().status === "signed-in"
        ? session.credential()
        : undefined;
    } catch {
      return undefined;
    }
  }
  /** Which agents their owner can delete, for every card at once: one read
   * without instructions for each sign-in. A read still under way is shared
   * by whoever asks, however long it takes; one that finished is reused for a
   * few seconds. It belongs to no card, so a card going away doesn't cancel
   * it, and only another sign-in does. */
  let deletionRead:
    | {
        credential: Credential;
        /** When it settled; undefined while it is under way. */
        settled?: number;
        read: Promise<ReadonlyMap<string, boolean>>;
        stop(): void;
      }
    | undefined;
  /** The latest settled answer for each agent, under one sign-in. Every read
   * that settles fills it, whoever started it, and every control shows its
   * agent's entry, so what a control shows never depends on which read it
   * waited for. */
  const deletionAnswers = {
    credential: undefined as Credential | undefined,
    byKey: new Map<string, boolean>(),
  };
  const deletionWatchers = new Map<
    string,
    Set<(allowed: boolean | undefined) => void>
  >();
  /** Forgets every answer unless they are the sign-in's own. */
  function ownAnswers(credential: Credential | undefined) {
    if (deletionAnswers.credential !== credential) {
      deletionAnswers.credential = credential;
      deletionAnswers.byKey.clear();
    }
  }
  /** The agent's last settled answer under this sign-in, if there is one. */
  function lastKnown(credential: Credential, key: string) {
    return deletionAnswers.credential === credential
      ? deletionAnswers.byKey.get(key)
      : undefined;
  }
  /** Takes a settled read's answers, telling only the controls of agents
   * whose answer is new or changed. */
  function settleDeletions(
    credential: Credential,
    found: ReadonlyMap<string, boolean>,
  ) {
    // An account that has gone has no say.
    if (signedIn() !== credential) return;
    ownAnswers(credential);
    const changed: [string, boolean][] = [];
    for (const [key, allowed] of found)
      if (deletionAnswers.byKey.get(key) !== allowed) {
        deletionAnswers.byKey.set(key, allowed);
        changed.push([key, allowed]);
      }
    for (const [key, allowed] of changed)
      for (const listener of [...(deletionWatchers.get(key) ?? [])])
        listener(allowed);
  }
  function deletions(credential: Credential) {
    const held = deletionRead;
    if (
      held?.credential === credential &&
      (held.settled === undefined ||
        Date.now() - held.settled < DELETION_READ_MS)
    )
      return held.read;
    held?.stop();
    const controller = new AbortController();
    const read = client
      .list(controller.signal, { instructions: false })
      .then(
        (rows) =>
          new Map(rows.map((row) => [row.pubkey, row.canDelete !== false])),
      );
    const next = {
      credential,
      read,
      stop: () => controller.abort(),
    } as NonNullable<typeof deletionRead>;
    deletionRead = next;
    // A read that never settles is dropped, so the next ask starts another.
    const cap = setTimeout(() => {
      if (deletionRead === next) deletionRead = undefined;
      controller.abort();
    }, DELETION_CAP_MS);
    read.then(
      (found) => {
        clearTimeout(cap);
        next.settled = Date.now();
        settleDeletions(credential, found);
      },
      () => {
        clearTimeout(cap);
        // A failed read is asked again, not remembered.
        if (deletionRead === next) deletionRead = undefined;
      },
    );
    return read;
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
      asksShared: (config) =>
        (config as CreationConfig | undefined)?.shared === true,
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
          await client.activate(pubkey, auth, community, signal);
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
      canDelete: async ({ pubkey, signal }) => {
        const credential = signedIn();
        // With no sign-in, Delete is left as it was; the server decides.
        if (!credential) return undefined;
        // A read that hangs must not hold Delete back for good: the server
        // refuses what isn't allowed, so no answer in time leaves it offered.
        let found: ReadonlyMap<string, boolean> | undefined;
        try {
          found = await withinTime(
            abortable(deletions(credential), signal),
            DELETION_WAIT_MS,
          );
        } catch (error) {
          // A read that failed or was capped says nothing; a card or sign-in
          // that went away says so.
          if (signal.aborted || signedIn() !== credential) throw error;
          return lastKnown(credential, pubkey);
        }
        // Until a read settles, the control shows what was last known for
        // this sign-in, else the offered fallback.
        if (!found) return lastKnown(credential, pubkey);
        // Another account's answer is no answer here.
        if (signedIn() !== credential)
          throw new DOMException("Builderlab session changed.", "AbortError");
        return found.get(pubkey);
      },
      canDeleteChanges: (pubkey, listener) => {
        let last = signedIn();
        const watchers =
          deletionWatchers.get(pubkey) ??
          new Set<(allowed: boolean | undefined) => void>();
        deletionWatchers.set(pubkey, watchers);
        watchers.add(listener);
        const stop = session.subscribe(() => {
          const now = signedIn();
          if (now === last) return;
          last = now;
          ownAnswers(now);
          listener(undefined);
        });
        return () => {
          watchers.delete(listener);
          if (!watchers.size && deletionWatchers.get(pubkey) === watchers)
            deletionWatchers.delete(pubkey);
          stop();
        };
      },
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
