import { transientStatus } from "../../../features/relay/errors";
import {
  readSharedAttestation,
  SHARED_AGENT_NOT_READY,
} from "./shared-attestation";
import { terminalOutcome } from "../../../features/agents/observer";
import { retryRead } from "../../../features/relay/read-retry";
import { invoke } from "@tauri-apps/api/core";
import { nativeIdentityEnabled } from "../../../features/identity/service";
import type {
  HostResponse,
  NipOaAuthorization,
} from "../../../features/host/service";
import {
  IDENTITY_ALREADY_BOUND,
  PUBKEY_ALREADY_BOUND,
  ApiFailure,
} from "../communities/api";
import type { HostedAttention } from "../../../features/agents/types";
import type { LinkOutcomes } from "../link-outcomes";
import { hostedAttention } from "./attention";
import { managementTimestamp } from "../management-date";
import {
  sessionTarget,
  UNAUTHORIZED,
  type BuilderlabSession,
  type Credential,
} from "../session";
import {
  clearRegistration,
  registrationIntent,
  type RegistrationIntent,
} from "./registration";

export type RemoteAgent = Readonly<{
  id: string;
  name: string;
  pubkey: string;
  status: "Active" | "Unattested" | "Revoked" | "Unknown";
  createdAt?: number;
  /** One its owner shares with groups, rather than keeps for themself. */
  shared?: true;
  /** False for a shared agent its caller manages but didn't register: the
   * server refuses their Delete. Absent from older servers, which allow it. */
  canDelete?: false;
  instructions?: string;
  modelId?: string;
  reasoningEffort?: string;
  modelSelectionStatus?:
    | "valid"
    | "setup-required"
    | "model-unavailable"
    | "effort-unsupported"
    | "unknown";
}>;

/** One of a remote agent's conversations, as Builderlab stores it. */
export type AgentSession = Readonly<{
  sessionId: string;
  channelId: string;
  /** Absent when the whole channel shares one session. */
  threadRootId?: string;
  updatedAt: number;
}>;
/** Sessions read at most, the most the server returns in one page. */
const SESSION_LIMIT = 50;
const communityHost = (community: string) => {
  try {
    return new URL(community).host;
  } catch {
    throw new Error(`The agent's community is not a URL: ${community}`);
  }
};

export type RemoteAgentModel = Readonly<{
  id: string;
  displayName: string;
  supportedReasoningEfforts: readonly string[];
  /** Served on low-latency inference hardware, such as Cerebras. */
  fast?: boolean;
}>;

export type RemoteAgentModelCatalog = Readonly<{
  models: readonly RemoteAgentModel[];
  /** Builderlab's creation default; present only when the catalog offers it. */
  recommended?: Readonly<{ modelId: string; reasoningEffort: string }>;
}>;

function modelSelectionStatus(
  value: unknown,
): NonNullable<RemoteAgent["modelSelectionStatus"]> {
  switch (value) {
    case 1:
    case "MODEL_SELECTION_STATUS_VALID":
      return "valid";
    case 2:
    case "MODEL_SELECTION_STATUS_SETUP_REQUIRED":
      return "setup-required";
    case 3:
    case "MODEL_SELECTION_STATUS_MODEL_UNAVAILABLE":
      return "model-unavailable";
    case 4:
    case "MODEL_SELECTION_STATUS_EFFORT_UNSUPPORTED":
      return "effort-unsupported";
    default:
      return "unknown";
  }
}

export const MAX_INSTRUCTIONS_LENGTH = 20_000;
const AGENT_NAME = /^[\w .-]{1,64}$/;
const INVALID_NAME =
  "Use 1–64 letters, numbers, spaces, dots, hyphens or underscores for the agent name.";

export function validInstructions(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value === "" || !!value.trim()) &&
    value.length <= MAX_INSTRUCTIONS_LENGTH
  );
}

function resultStatus(value: unknown) {
  return typeof value === "string"
    ? (value.split("_").at(-1) ?? "")
    : typeof value === "number"
      ? value
      : "";
}

function agentStatus(value: unknown): RemoteAgent["status"] {
  const status = String(value ?? "")
    .split("_")
    .at(-1);
  if (status === "2" || status === "ACTIVE") return "Active";
  if (status === "1" || status === "UNATTESTED") return "Unattested";
  if (status === "3" || status === "REVOKED") return "Revoked";
  return "Unknown";
}

/** Native owner identity: the viewer key and the Builderlab-binding-only signer. */
export type OwnerIdentity = Readonly<{
  key(): Promise<string | null>;
  signBinding(challenge: Record<string, unknown>): Promise<object>;
}>;
const nativeOwner: OwnerIdentity = {
  key: () => invoke("identity_restore"),
  signBinding: (challenge) =>
    invoke("identity_sign_builderlab_binding", { challenge }),
};

class BuilderlabUnavailable extends Error {}

export function isRetryableAgentRead(error: unknown): boolean {
  return (
    error instanceof BuilderlabUnavailable ||
    (error instanceof Error &&
      "status" in error &&
      typeof error.status === "number" &&
      transientStatus(error.status))
  );
}

const LINK_ERRORS: Record<string, string> = {
  identity_already_bound: IDENTITY_ALREADY_BOUND,
  pubkey_already_bound: PUBKEY_ALREADY_BOUND,
};

// Sign-in and the activation guard can overlap, also through different clients
// of one sign-in; they share one binding attempt.
const linking = new WeakMap<Credential, Promise<void>>();

export function createAgentClient(
  session: BuilderlabSession,
  // Without native identity (the dev viewer), owner proofs come from the
  // dev broker, which has no binding signer, so linking is skipped.
  owner: OwnerIdentity | null = nativeIdentityEnabled() ? nativeOwner : null,
  /** Told how each link attempt ended, for the sign-in it ran as. */
  outcomes?: Pick<LinkOutcomes, "settled">,
) {
  /** The sign-in's credential, once its permissions are fresh and allow
   * remote agents. Stop is urgent: it acts on the permissions already known. */
  async function remoteCredential(signal: AbortSignal, urgent = false) {
    const credential = urgent
      ? session.credential()
      : await session.freshCredential(signal);
    if (!credential.account.canUseRemoteAgents)
      throw new Error(
        "Builderlab remote agents are unavailable for this account.",
      );
    return credential;
  }
  function check(credential: Credential, signal: AbortSignal) {
    signal.throwIfAborted();
    if (
      session.snapshot().status !== "signed-in" ||
      session.credential() !== credential
    )
      throw new DOMException("Builderlab session changed.", "AbortError");
  }
  function refuseUnauthorized(response: HostResponse) {
    if (response.status !== 401) return;
    throw Object.assign(new Error(UNAUTHORIZED), { status: 401 });
  }
  async function request(
    path: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    signal.throwIfAborted();
    const credential = await remoteCredential(
      signal,
      path === "cancel-agent-turn",
    );
    let response: HostResponse;
    try {
      response = await session.request(credential, {
        path: `/v3/beekeeper/${path}`,
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    } catch {
      check(credential, signal);
      throw new BuilderlabUnavailable("Could not reach Builderlab. Try again.");
    }
    check(credential, signal);
    refuseUnauthorized(response);
    if (response.status === 403)
      throw Object.assign(
        new Error("This Builderlab account cannot manage remote agents."),
        { status: 403 },
      );
    if (response.status < 200 || response.status >= 300)
      throw Object.assign(
        new Error(`Builderlab request failed (HTTP ${response.status}).`),
        { status: response.status },
      );
    try {
      const result = JSON.parse(response.body);
      if (!result || typeof result !== "object" || Array.isArray(result))
        throw new Error();
      return result;
    } catch {
      throw new Error("Builderlab returned an invalid response.");
    }
  }
  function readRequest(
    path:
      | "get-model-catalog"
      | "list-agents"
      | "get-agent-turn-status"
      | "list-agent-sessions"
      | "get-agent-session-messages"
      | "get-agent-attention",
    body: unknown,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const credential = session.credential();
    return retryRead(
      (signal) => {
        check(credential, signal);
        return request(path, body, signal);
      },
      signal,
      isRetryableAgentRead,
    );
  }
  /** Builderlab's identity routes answer failures with `{ error: { code } }`. */
  async function identityRequest(
    path: string,
    body: object,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    signal.throwIfAborted();
    const credential = session.credential();
    const target = sessionTarget(session);
    let response: HostResponse;
    try {
      response = await session.request(credential, {
        path: `/v1/buzz/nostr-identities/${path}`,
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          // Binding requires the challenge origin to match this header.
          Origin: new URL(target).origin,
        },
        body: JSON.stringify(body),
      });
    } catch {
      check(credential, signal);
      throw new Error("Could not reach Builderlab. Try again.");
    }
    check(credential, signal);
    refuseUnauthorized(response);
    let result: Record<string, unknown> | undefined;
    try {
      const parsed = JSON.parse(response.body);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        result = parsed;
    } catch {
      // Reported below with the HTTP status.
    }
    const error = result?.error as
      | { code?: unknown; setup_needed?: unknown }
      | undefined;
    // An unbound account reports the missing mapping as setup needed.
    if (path === "current" && error?.setup_needed === true) return {};
    const code = error?.code;
    if (response.status >= 200 && response.status < 300 && result && !code)
      return result;
    if (typeof code === "string" && Object.hasOwn(LINK_ERRORS, code))
      throw new ApiFailure(
        code,
        LINK_ERRORS[code] ?? "Could not link your Buzz identity.",
      );
    throw new Error(
      `Could not link your Buzz identity to Builderlab (${
        typeof code === "string" ? code : `HTTP ${response.status}`
      }).`,
    );
  }
  const boundKey = (result: Record<string, unknown>) => {
    const hex = (result.identity as { pubkey_hex?: unknown } | undefined)
      ?.pubkey_hex;
    return typeof hex === "string" ? hex.toLowerCase() : null;
  };
  /** Binds this device's Buzz key to the signed-in account; attestation requires it. */
  function link(signal: AbortSignal): Promise<void> {
    if (!owner) return Promise.resolve();
    const credential = session.credential();
    const running = linking.get(credential);
    if (running) return running;
    const done = bind(owner, signal)
      .then(
        () => outcomes?.settled(credential),
        (error: unknown) => {
          outcomes?.settled(credential, error);
          throw error;
        },
      )
      .finally(() => {
        if (linking.get(credential) === done) linking.delete(credential);
      });
    linking.set(credential, done);
    return done;
  }
  async function bind(
    owner: OwnerIdentity,
    signal: AbortSignal,
  ): Promise<void> {
    const key = await owner.key().catch(() => null);
    signal.throwIfAborted();
    if (typeof key !== "string" || !/^[0-9a-f]{64}$/.test(key))
      throw new Error("Set up your Buzz identity before creating an agent.");
    const credential = session.credential();
    // The site this attempt links; a challenge for another is never signed.
    const expected = new URL(sessionTarget(session)).origin;
    const bound = boundKey(await identityRequest("current", {}, signal));
    if (bound === key) {
      backupLinkedIdentity();
      return;
    }
    // Never replace another key's binding; unlinking is the account owner's choice.
    if (bound) throw new Error(LINK_ERRORS.identity_already_bound);
    const challenge = await identityRequest(
      "challenge",
      { origin: expected },
      signal,
    );
    const { challenge_id, nonce, verification_code, origin, expires_at } =
      challenge;
    if (origin !== expected)
      throw new Error("Builderlab returned a challenge for another site.");
    let event: object;
    try {
      event = await owner.signBinding({
        challenge_id,
        nonce,
        verification_code,
        origin,
        expires_at,
      });
    } catch (error) {
      throw typeof error === "string" ? new Error(error) : error;
    }
    // A new sign-in while signing must not let the old account claim this key.
    check(credential, signal);
    const verified = await identityRequest(
      "verify",
      { challenge_id, nonce, signed_payload: JSON.stringify(event) },
      signal,
    );
    if (boundKey(verified) !== key)
      throw new Error("Builderlab did not confirm your Buzz identity link.");
    backupLinkedIdentity();
  }
  function backupLinkedIdentity() {
    if (nativeIdentityEnabled())
      void invoke("nsec_backup_retry").catch(() => {});
  }
  async function activate(
    pubkey: string,
    auth: NipOaAuthorization,
    community: string | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    await link(signal);
    const result = await request(
      "attest-agent",
      {
        agent_pubkey: pubkey,
        owner_auth_tag_json: JSON.stringify(auth),
        ...(community ? { community_url: community } : {}),
      },
      signal,
    );
    if (![1, "ACTIVE"].includes(resultStatus(result.status)))
      throw new Error(
        `Agent setup was not confirmed (${
          typeof result.status === "string" || typeof result.status === "number"
            ? result.status
            : "no status"
        }). Retry setup in Agents.`,
      );
  }
  /** Has Beekeeper finish the shared agent. It is the agent's owner, so it
   * signs the grants to the agent's groups itself and the creator signs
   * nothing. Resolves once the agent is ACTIVE; a 503 says the setup is still
   * going. Whether the relay holds the grants is for the caller to read. */
  async function activateShared(pubkey: string, signal: AbortSignal) {
    await link(signal);
    let attested: Record<string, unknown>;
    try {
      attested = await request(
        "attest-agent",
        { agent_pubkey: pubkey },
        signal,
      );
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 503)
        throw Object.assign(new Error(SHARED_AGENT_NOT_READY), {
          status: 503,
        });
      throw error;
    }
    readSharedAttestation(attested);
  }
  return {
    activateShared,
    /** Reads only terminal outcomes for exact tasks in the owner's agent session. */
    async turnStatus(
      sessionId: string,
      taskIds: readonly string[],
      signal: AbortSignal,
    ) {
      const result = await readRequest(
        "get-agent-turn-status",
        {
          session_id: sessionId,
          task_ids: taskIds,
        },
        signal,
      );
      const outcomes = result.outcomes;
      if (!outcomes || typeof outcomes !== "object" || Array.isArray(outcomes))
        throw new Error("Builderlab returned invalid turn status.");
      const statuses = new Map<string, "ended" | "error" | "stopped">();
      for (const [taskId, value] of Object.entries(outcomes)) {
        const outcome = terminalOutcome("turn_completed", value);
        if (
          !taskIds.includes(taskId) ||
          !outcome ||
          outcome === "unknown" ||
          value === undefined
        )
          throw new Error("Builderlab returned invalid turn status.");
        statuses.set(taskId, outcome);
      }
      return statuses;
    },
    /** One page of the agent's conversation sessions, most recently active
     * first, from `cursor` when given; `cursor` names the next page while
     * older ones remain. With `place`, only the session of that
     * conversation: its thread's, else its channel's. */
    async sessions(
      agentId: string,
      signal: AbortSignal,
      place?: Readonly<{
        community: string;
        channelId: string;
        threadRootId?: string | undefined;
      }>,
      cursor?: string,
    ) {
      const result = await readRequest(
        "list-agent-sessions",
        {
          agent_id: agentId,
          limit: SESSION_LIMIT,
          ...(cursor && { cursor }),
          ...(place && {
            // Beekeeper keys conversations by the community's host.
            community: communityHost(place.community),
            channel_id: place.channelId,
            ...(place.threadRootId && {
              thread_root_event_id: place.threadRootId,
            }),
          }),
        },
        signal,
      );
      const rows = result.sessions ?? [];
      if (!Array.isArray(rows))
        throw new Error("Builderlab returned an invalid session list.");
      const sessions = rows.map((row): AgentSession => {
        const updatedAt = managementTimestamp(row?.updated_at);
        if (
          typeof row?.session_id !== "string" ||
          !row.session_id ||
          typeof row.channel_id !== "string" ||
          !row.channel_id
        )
          throw new Error("Builderlab returned an invalid session list.");
        return {
          sessionId: row.session_id,
          channelId: row.channel_id,
          ...(typeof row.thread_root_event_id === "string" &&
          row.thread_root_event_id
            ? { threadRootId: row.thread_root_event_id }
            : {}),
          updatedAt: updatedAt ?? 0,
        };
      });
      return {
        sessions,
        cursor:
          typeof result.next_cursor === "string" && result.next_cursor
            ? result.next_cursor
            : undefined,
      };
    },
    /** A listed session's stored messages and turns, as Builderlab sent them. */
    sessionMessages(sessionId: string, signal: AbortSignal) {
      return readRequest(
        "get-agent-session-messages",
        { session_id: sessionId },
        signal,
      );
    },
    link,
    activate,
    async modelCatalog(signal: AbortSignal): Promise<RemoteAgentModelCatalog> {
      const result = await readRequest("get-model-catalog", {}, signal);
      const models = result.models ?? [];
      if (
        !Array.isArray(models) ||
        models.some(
          (model) =>
            !model ||
            typeof model.id !== "string" ||
            !model.id.trim() ||
            typeof model.display_name !== "string" ||
            !model.display_name.trim() ||
            !Array.isArray(model.supported_reasoning_efforts) ||
            !model.supported_reasoning_efforts.length ||
            model.supported_reasoning_efforts.some(
              (effort: unknown) => typeof effort !== "string" || !effort.trim(),
            ),
        )
      )
        throw new Error("Builderlab returned an invalid model catalog.");
      const { model_id: modelId, reasoning_effort: reasoningEffort } =
        (result.recommended_selection ?? {}) as Record<string, unknown>;
      const recommended = models.find((model) => model.id === modelId);
      return {
        models: models.map((model) => ({
          id: model.id,
          displayName: model.display_name,
          supportedReasoningEfforts: model.supported_reasoning_efforts,
          fast: model.fast === true,
        })),
        // Advisory: an unknown or unsupported pair is dropped, never an error.
        ...(typeof reasoningEffort === "string" &&
        recommended?.supported_reasoning_efforts.includes(reasoningEffort)
          ? { recommended: { modelId: recommended.id, reasoningEffort } }
          : {}),
      };
    },
    async updateModel(
      agent: RemoteAgent,
      modelId: string,
      reasoningEffort: string,
      signal: AbortSignal,
    ): Promise<void> {
      if (agent.status !== "Active" || !/^[0-9a-f]{64}$/.test(agent.pubkey))
        throw new Error("Only Active agents can have their model edited.");
      if (!modelId.trim() || !reasoningEffort.trim())
        throw new Error("Choose a model and reasoning effort.");
      await request(
        "update-agent",
        {
          agent_pubkey: agent.pubkey,
          model_id: modelId,
          reasoning_effort: reasoningEffort,
        },
        signal,
      );
    },
    async configure(
      pubkey: string,
      settings: {
        instructions: string;
        modelId: string;
        reasoningEffort: string;
      },
      signal: AbortSignal,
    ): Promise<void> {
      if (
        !/^[0-9a-f]{64}$/.test(pubkey) ||
        !validInstructions(settings.instructions) ||
        !settings.modelId.trim() ||
        !settings.reasoningEffort.trim()
      )
        throw new Error(
          "Choose a model and reasoning effort and check the instructions.",
        );
      await request(
        "update-agent",
        {
          agent_pubkey: pubkey,
          agent_instructions: settings.instructions,
          model_id: settings.modelId,
          reasoning_effort: settings.reasoningEffort,
        },
        signal,
      );
    },
    async updateInstructions(
      agent: RemoteAgent,
      instructions: string,
      signal: AbortSignal,
    ): Promise<void> {
      if (agent.status !== "Active" || !/^[0-9a-f]{64}$/.test(agent.pubkey))
        throw new Error(
          "Only Active agents can have their instructions edited.",
        );
      if (!validInstructions(instructions))
        throw new Error(
          `Instructions must be empty or contain up to ${MAX_INSTRUCTIONS_LENGTH} characters of nonblank text.`,
        );
      await request(
        "update-agent",
        { agent_pubkey: agent.pubkey, agent_instructions: instructions },
        signal,
      );
    },
    /** Republishes the agent's profile; Beekeeper keeps the stored picture when none is sent. */
    async updateProfile(
      profile: Readonly<{
        pubkey: string;
        community: string;
        name: string;
        picture?: string;
      }>,
      signal: AbortSignal,
    ): Promise<void> {
      const agentName = profile.name.trim();
      if (!AGENT_NAME.test(agentName)) throw new Error(INVALID_NAME);
      await request(
        "update-agent-profile",
        {
          agent_pubkey: profile.pubkey,
          community_url: profile.community,
          agent_name: agentName,
          agent_picture_url: profile.picture ?? "",
        },
        signal,
      );
    },
    async delete(
      agent: Pick<RemoteAgent, "id">,
      signal: AbortSignal,
    ): Promise<void> {
      if (!agent.id.trim()) throw new Error("Agent ID is unavailable.");
      const result = await request(
        "delete-agent",
        { agent_id: agent.id },
        signal,
      );
      const status = resultStatus(result.status);
      // NOT_FOUND also confirms completion after a successful delete lost its response.
      if ([1, "DELETED", 3, "FOUND"].includes(status)) return;
      throw new Error(
        [2, "DISABLED"].includes(status)
          ? "Agent deletion is disabled on this server."
          : "Agent deletion was not confirmed. Retry Delete.",
      );
    },
    /** The agent's attention in its community, as Builderlab holds and runs
     * it; whether to show it to this owner is Builderlab's answer, and so is
     * a refusal of this account. */
    async attention(
      agent: Pick<RemoteAgent, "id">,
      community: string,
      signal: AbortSignal,
    ): Promise<HostedAttention> {
      let result: Record<string, unknown>;
      try {
        result = await readRequest(
          "get-agent-attention",
          {
            agent_id: agent.id,
            // Beekeeper keys attention by the community's host.
            community: communityHost(community),
          },
          signal,
        );
      } catch (error) {
        const status = (error as { status?: unknown } | null)?.status;
        if (status === 401 || status === 403 || status === 404)
          return { shown: false };
        throw error;
      }
      return hostedAttention(result);
    },
    /** Stops the agent's turn in one conversation. False when nothing there
     * was running. */
    async cancelTurn(
      agent: Pick<RemoteAgent, "id">,
      place: Readonly<{
        community: string;
        channelId: string;
        threadRootId: string;
      }>,
      signal: AbortSignal,
    ): Promise<boolean> {
      const result = await request(
        "cancel-agent-turn",
        {
          agent_id: agent.id,
          // Beekeeper keys conversations by the community's host.
          community: new URL(place.community).host,
          channel_id: place.channelId,
          thread_root_event_id: place.threadRootId,
        },
        signal,
      );
      const status = resultStatus(result.status);
      if ([1, "CANCELLING"].includes(status)) return true;
      if ([2, "RUNNING", 3, "FOUND"].includes(status)) return false;
      throw new Error(
        typeof result.message === "string" && result.message
          ? result.message
          : "Builderlab did not stop the agent. Try again.",
      );
    },
    async register(
      name: string,
      signal: AbortSignal,
      /** Retains the provisioned identity and owns completion of its replay
       * intent. A throw leaves the UUID available for retry. */
      retainRegistration: (
        agent: RemoteAgent,
        intent: RegistrationIntent,
      ) => void,
      picture?: string,
      /** The `wss://` community of a shared agent, which Beekeeper owns. */
      shared?: string,
    ): Promise<RemoteAgent & Readonly<{ picture?: string }>> {
      signal.throwIfAborted();
      const agentName = name.trim();
      if (!AGENT_NAME.test(agentName)) throw new Error(INVALID_NAME);
      const credential = await remoteCredential(signal);
      const { account } = credential;
      // The server this account is on, read with it.
      check(credential, signal);
      const sharedHost = shared ? communityHost(shared) : undefined;
      const intent = registrationIntent(
        sessionTarget(session),
        account.subject,
        agentName,
        picture,
        sharedHost,
      );
      let result: Record<string, unknown>;
      try {
        result = await request(
          "register-agent",
          {
            agent_name: agentName,
            ...(intent.picture ? { agent_picture_url: intent.picture } : {}),
            idempotency_key: intent.key,
            ...(sharedHost
              ? {
                  runtime: "AGENT_RUNTIME_KGOOSE",
                  shared: true,
                  community: sharedHost,
                }
              : {}),
          },
          signal,
        );
      } catch (error) {
        if (
          error instanceof Error &&
          "status" in error &&
          [400, 401, 403, 404, 409, 422].includes(Number(error.status))
        ) {
          clearRegistration(intent);
        } else if (error instanceof Error && error.name !== "AbortError") {
          throw new Error(
            `${error.message} Retry the same name to recover the original request.`,
          );
        }
        throw error;
      }
      const status = resultStatus(result.status);
      const rejected = new Map<string | number, string>([
        [2, "Agent creation is disabled on this server."],
        ["DISABLED", "Agent creation is disabled on this server."],
        [3, "Finish setup for an existing agent before creating another."],
        [
          "REGISTRATIONS",
          "Finish setup for an existing agent before creating another.",
        ],
        [4, "Your remote agent limit has been reached."],
        ["AGENTS", "Your remote agent limit has been reached."],
        [5, "This creation request conflicts with another agent name."],
        [
          "CONFLICT",
          "This creation request conflicts with another agent name.",
        ],
      ]).get(status);
      if (rejected) {
        clearRegistration(intent);
        throw new Error(rejected);
      }
      if (
        ![1, "UNATTESTED"].includes(status) ||
        typeof result.agent_id !== "string" ||
        !result.agent_id.trim() ||
        typeof result.agent_pubkey !== "string" ||
        !/^[0-9a-f]{64}$/.test(result.agent_pubkey)
      )
        throw new Error(
          "Creation was not confirmed. Retry the same name to recover the original request.",
        );
      const agent: RemoteAgent = {
        id: result.agent_id,
        name: agentName,
        pubkey: result.agent_pubkey,
        status: "Unattested",
        ...(sharedHost ? { shared: true as const } : {}),
      };
      // Hosted provisioning keeps replay until Agents has durably saved setup.
      check(credential, signal);
      retainRegistration(agent, intent);
      // A replay registers the first picture, not the one passed this time.
      return {
        ...agent,
        ...(intent.picture ? { picture: intent.picture } : {}),
      };
    },
    /** The account's agents. A read that only needs who can do what can leave
     * out the instructions, which are most of the response. */
    async list(
      signal: AbortSignal,
      options: Readonly<{ instructions?: boolean }> = {},
    ): Promise<readonly RemoteAgent[]> {
      const result = await readRequest(
        "list-agents",
        { include_instructions: options.instructions !== false },
        signal,
      );
      if (![1, "SUCCESS"].includes(resultStatus(result.status)))
        throw new Error("Builderlab did not return an agent list.");
      // Protobuf JSON can omit an empty repeated field.
      const agents = result.agents ?? [];
      if (
        !Array.isArray(agents) ||
        agents.some(
          (row) =>
            !row ||
            typeof row.agent_id !== "string" ||
            !row.agent_id.trim() ||
            typeof row.agent_name !== "string" ||
            typeof row.agent_pubkey !== "string" ||
            !/^[0-9a-f]{64}$/.test(row.agent_pubkey) ||
            (row.agent_instructions !== undefined &&
              !validInstructions(row.agent_instructions)),
        )
      )
        throw new Error("Builderlab returned an invalid agent list.");
      return agents.map((row) => {
        const createdAt = managementTimestamp(row.created_at);
        return {
          id: row.agent_id,
          name: row.agent_name,
          pubkey: row.agent_pubkey,
          status: agentStatus(row.status),
          ...(createdAt === undefined ? {} : { createdAt }),
          ...(row.shared === true ? { shared: true as const } : {}),
          ...(row.can_delete === false ? { canDelete: false as const } : {}),
          instructions: row.agent_instructions ?? "",
          ...(typeof row.model_id === "string"
            ? { modelId: row.model_id }
            : {}),
          ...(typeof row.reasoning_effort === "string"
            ? { reasoningEffort: row.reasoning_effort }
            : {}),
          ...(row.model_selection_status !== undefined
            ? {
                modelSelectionStatus: modelSelectionStatus(
                  row.model_selection_status,
                ),
              }
            : {}),
        };
      });
    },
  };
}
export type AgentClient = ReturnType<typeof createAgentClient>;
