import { createTestSession } from "../test-helpers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Host,
  HostRequest,
  HostResponse,
} from "../../../features/host/service";
import { createAgentClient, type OwnerIdentity } from "../agents/client";
import type { BuilderlabSession } from "../session";
import type { RelayData } from "../../../features/relay/service";
import { keypair } from "../../../features/relay/testing";
import {
  adminGroup,
  agentGrant,
  useGroup,
} from "../../../features/shared-agents/testing";
import { builderlabType } from "./index";

const pubkey = "ab".repeat(32);
const relay = {
  snapshot: () => ({ status: "disconnected", generation: 0 }),
  subscribe: () => () => {},
} as unknown as RelayData;
const proof = ["auth", "cd".repeat(32), "", "ef".repeat(64)] as const;
const config = {
  instructions: "",
  modelId: "one",
  reasoningEffort: "high",
  subject: "account-a",
};
const response = (value: unknown): HostResponse => ({
  status: 200,
  headers: {},
  body: JSON.stringify(value),
});
beforeEach(() => {
  vi.stubEnv("VITE_BUZZ_BUILDERLAB_URL", "https://builderlab.example");
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function fixture(subject = "account-a", community: RelayData = relay) {
  const account = {
    subject,
    email: "a@example.com",
    canUseRemoteAgents: true,
    canUseBuilderlabDecisions: false,
    canUseHostedTranscription: false,
  };
  const session = createTestSession(
    async () => ({ revision: "credential", account }),
    undefined,
    { request: (input) => host.request(input) },
  );
  await session.signIn();
  const request = vi.fn<Host["request"]>();
  const host: Host = {
    runCommand: vi.fn(),
    request: async (input) =>
      input.url.endsWith("/get-model-catalog")
        ? response({
            models: [
              {
                id: "one",
                display_name: "One",
                supported_reasoning_efforts: ["high"],
              },
            ],
          })
        : request(input),
  };
  const client = createAgentClient(session);
  const type = builderlabType(client, session, community);
  if (!type.remote) throw new Error("Missing hosted adapter");
  return {
    account,
    request,
    session,
    client,
    type,
    remote: type.remote,
    bodies: () =>
      request.mock.calls.map(([input]) => JSON.parse(input.body ?? "{}")),
  };
}
const provision = {
  name: "Helper",
  community: "wss://agent.example",
  config,
  signal: new AbortController().signal,
};
const registration = {
  status: 1,
  agent_id: "provider-id",
  agent_pubkey: pubkey,
};
const removal = {
  pubkey,
  community: provision.community,
  signal: provision.signal,
};

it("replays deletion across restart and releases unfinished provisioning only after confirmed removal", async () => {
  const first = await fixture();
  first.request.mockResolvedValueOnce(response(registration));
  await first.remote.provision(provision);
  const firstKey = first.bodies()[0]?.idempotency_key;
  first.session.dispose();

  const restarted = await fixture();
  restarted.request.mockRejectedValueOnce(new Error("offline"));
  await expect(restarted.remote.remove(removal)).rejects.toThrow(
    "Could not reach",
  );
  restarted.request.mockResolvedValueOnce(response(registration));
  await restarted.remote.provision(provision);
  expect(restarted.bodies()[1]?.idempotency_key).toBe(firstKey);
  restarted.request.mockResolvedValue(response({ status: 3 }));
  await restarted.remote.remove(removal);
  await restarted.remote.remove(removal);
  const deletes = restarted.request.mock.calls.slice(2);
  expect(deletes).toHaveLength(2);
  for (const [input] of deletes)
    expect(JSON.parse(input.body ?? "{}")).toEqual({ agent_id: "provider-id" });
  restarted.request.mockResolvedValueOnce(response(registration));
  await restarted.remote.provision(provision);
  expect(restarted.bodies().at(-1)?.idempotency_key).not.toBe(firstKey);
});

it("rejects missing, unsupported, and different-account creation settings before registering", async () => {
  const h = await fixture();
  for (const selection of [
    undefined,
    { ...config, reasoningEffort: "low" },
    { ...config, subject: "other" },
  ])
    await expect(
      h.remote.provision({ ...provision, config: selection }),
    ).rejects.toThrow();
  expect(h.request).not.toHaveBeenCalled();
});

it("saves all creation settings only after attestation and propagates a failed save", async () => {
  const h = await fixture();
  h.request.mockResolvedValueOnce(response(registration));
  await h.remote.provision(provision);
  h.request.mockResolvedValueOnce(response({ status: 1 }));
  h.request.mockRejectedValueOnce(new Error("offline"));
  await expect(
    h.remote.activate({ ...provision, pubkey, auth: proof }),
  ).rejects.toThrow("Could not reach");
  expect(
    h.request.mock.calls.map(([input]) => input.url.split("/").at(-1)),
  ).toEqual(["register-agent", "attest-agent", "update-agent"]);
  expect(h.bodies().at(-1)).toEqual({
    agent_pubkey: pubkey,
    agent_instructions: "",
    model_id: "one",
    reasoning_effort: "high",
  });
  h.request.mockResolvedValueOnce(response({ status: 2 }));
  await expect(
    h.remote.activate({ ...provision, pubkey, auth: proof }),
  ).rejects.toThrow("setup was not confirmed");
  expect(
    h.request.mock.calls.filter(([input]) =>
      input.url.endsWith("/update-agent"),
    ),
  ).toHaveLength(1);
});

it.each(["account", "server"])(
  "refuses activation and deletion through a different %s",
  async (changed) => {
    const first = await fixture();
    first.request.mockResolvedValueOnce(response(registration));
    await first.remote.provision(provision);
    first.session.dispose();
    if (changed === "server")
      vi.stubEnv("VITE_BUZZ_BUILDERLAB_URL", "https://other.example");
    const other = await fixture(
      changed === "account" ? "account-b" : "account-a",
    );
    const refusal =
      changed === "account"
        ? "account that created"
        : "another Builderlab server";
    await expect(
      other.remote.activate({ ...provision, pubkey, auth: proof }),
    ).rejects.toThrow(refusal);
    other.session.signOut();
    await expect(other.remote.remove(removal)).rejects.toThrow(refusal);
    expect(other.request).not.toHaveBeenCalled();
  },
);

it.each(["activation", "creation"])(
  "aborts %s when the selection moves it to another server",
  async (operation) => {
    const h = await fixture();
    // The selection's session: the same account until it moves server.
    let target: string | undefined;
    const listeners = new Set<() => void>();
    const selected: BuilderlabSession = {
      ...h.session,
      get target() {
        return target;
      },
      subscribe(listener) {
        listeners.add(listener);
        const stop = h.session.subscribe(listener);
        return () => {
          listeners.delete(listener);
          stop();
        };
      },
    };
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = () => {};
    const holding = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const owner: OwnerIdentity = {
      key: async () => {
        reached();
        await held;
        return "12".repeat(32);
      },
      signBinding: async () => ({}),
    };
    const remote = builderlabType(
      createAgentClient(selected, owner),
      selected,
      relay,
    ).remote;
    if (!remote) throw new Error("Missing hosted adapter");
    let pending: Promise<unknown>;
    if (operation === "activation") {
      pending = remote.activate({ ...provision, pubkey, auth: proof });
      await holding;
    } else {
      h.request.mockImplementationOnce(async () => {
        reached();
        await held;
        return response(registration);
      });
      pending = remote.provision(provision);
      await holding;
    }
    target = "https://peer.example/api";
    for (const listener of [...listeners]) listener();
    release();
    await expect(pending).rejects.toThrow("another Builderlab server");
    expect(
      h.request.mock.calls.map(([input]) => input.url.split("/").at(-1)),
    ).toEqual(operation === "activation" ? [] : ["register-agent"]);
    expect(
      localStorage.getItem(`buzz.builderlab.adapter-identity.v1:${pubkey}`),
    ).toBeNull();
  },
);

it("looks up an agent from another device and retains its ID before a failed deletion", async () => {
  const h = await fixture();
  h.request
    .mockResolvedValueOnce(
      response({
        status: 1,
        agents: [
          {
            agent_id: "provider-id",
            agent_pubkey: pubkey,
            agent_name: "Helper",
            status: 2,
          },
        ],
      }),
    )
    .mockRejectedValueOnce(new Error("connection lost"));
  await expect(h.remote.remove(removal)).rejects.toThrow("Could not reach");
  const again = builderlabType(h.client, h.session, relay).remote;
  if (!again) throw new Error("Missing hosted adapter");
  h.request.mockResolvedValueOnce(response({ status: 3 }));
  await again.remove(removal);
  expect(h.request).toHaveBeenLastCalledWith(
    expect.objectContaining({
      body: JSON.stringify({ agent_id: "provider-id" }),
    }),
  );
});

it("does not infer provider deletion from absence in an unrecognized account", async () => {
  const h = await fixture();
  h.request.mockResolvedValueOnce(response({ status: 1, agents: [] }));
  await expect(h.remote.remove(removal)).rejects.toThrow(
    "not found in this Builderlab account",
  );
  expect(h.request).toHaveBeenCalledOnce();
});

const place = {
  community: "wss://agent.example",
  channelId: "channel-1",
  threadRootId: "root-1",
};
const interruption = { pubkey, ...place, signal: provision.signal };
const listing = response({
  status: 1,
  agents: [
    {
      agent_id: "provider-id",
      agent_pubkey: pubkey,
      agent_name: "Helper",
      status: 2,
    },
  ],
});

it("stops a turn with the agent ID saved when it was provisioned", async () => {
  const h = await fixture();
  h.request.mockResolvedValueOnce(response(registration));
  await h.remote.provision(provision);
  h.request.mockResolvedValueOnce(response({ status: 1 }));
  expect(await h.remote.interrupt?.(interruption)).toBe(true);
  expect(h.request).toHaveBeenCalledTimes(2);
  expect(h.request).toHaveBeenLastCalledWith(
    expect.objectContaining({
      url: expect.stringContaining("/cancel-agent-turn"),
      body: JSON.stringify({
        agent_id: "provider-id",
        community: "agent.example",
        channel_id: "channel-1",
        thread_root_event_id: "root-1",
      }),
    }),
  );
});

it("looks up an agent from another device to stop its turn", async () => {
  const h = await fixture();
  h.request
    .mockResolvedValueOnce(listing)
    .mockResolvedValueOnce(response({ status: 2 }));
  expect(await h.remote.interrupt?.(interruption)).toBe(false);
  expect(h.request).toHaveBeenCalledTimes(2);
  expect(h.bodies()[1]).toMatchObject({ agent_id: "provider-id" });
  // The ID is remembered, so a second stop needs no lookup.
  h.request.mockResolvedValueOnce(response({ status: 1 }));
  expect(await h.remote.interrupt?.(interruption)).toBe(true);
  expect(h.request).toHaveBeenCalledTimes(3);
});

it("does not stop a turn for an agent outside the signed-in account", async () => {
  const h = await fixture();
  h.request.mockResolvedValueOnce(response({ status: 1, agents: [] }));
  await expect(h.remote.interrupt?.(interruption)).rejects.toThrow(
    "not found in this Builderlab account",
  );
  expect(h.request).toHaveBeenCalledOnce();
});

it("rejects a stop at once when signed out, without signing in or reaching Builderlab", async () => {
  const acquire = vi.fn(async () => ({
    revision: "credential",
    account: {
      subject: "account-a",
      email: "a@example.com",
      canUseRemoteAgents: true,
      canUseBuilderlabDecisions: false,
      canUseHostedTranscription: false,
    },
  }));
  const session = createTestSession(acquire, undefined, {
    request: (input) => request(input),
  });
  const request = vi.fn<Host["request"]>();
  const client = createAgentClient(session);
  const remote = builderlabType(client, session, relay).remote;
  if (!remote?.interrupt) throw new Error("Missing hosted adapter");
  await expect(remote.interrupt(interruption)).rejects.toThrow(
    "Sign in to Builderlab first.",
  );
  expect(acquire).not.toHaveBeenCalled();
  expect(session.snapshot().status).toBe("signed-out");
  expect(request).not.toHaveBeenCalled();
});

it.each([config, undefined])(
  "signs in to finish setup after a restart signed it out (config %o)",
  async (saved) => {
    const first = await fixture();
    first.request.mockResolvedValueOnce(response(registration));
    await first.remote.provision(provision);
    first.session.signOut();
    first.request.mockResolvedValue(response({ status: 1 }));
    await first.remote.activate({
      ...provision,
      config: saved,
      pubkey,
      auth: proof,
    });
    expect(first.session.snapshot().status).toBe("signed-in");
    expect(first.bodies()[1]).toMatchObject({ agent_pubkey: pubkey });
  },
);

it("supplies the Settings and Activity tabs", async () => {
  const { type } = await fixture();
  expect(type.tabs?.map(({ title, role }) => [title, role])).toEqual([
    ["Settings", "settings"],
    ["Activity", "activity"],
  ]);
});

it("sends the picture when provisioning and publishes profile changes through Beekeeper", async () => {
  const h = await fixture();
  const picture = "https://example.test/sky.png";
  h.request
    .mockResolvedValueOnce(response(registration))
    .mockResolvedValueOnce(response({}));
  await expect(h.remote.provision({ ...provision, picture })).resolves.toEqual({
    pubkey,
    picture,
  });
  expect(h.bodies()[0]).toMatchObject({ agent_picture_url: picture });
  await h.remote.profile({
    pubkey,
    community: provision.community,
    name: "Sea",
    signal: provision.signal,
  });
  expect(h.request).toHaveBeenLastCalledWith(
    expect.objectContaining({
      url: expect.stringContaining("/update-agent-profile"),
      body: JSON.stringify({
        agent_pubkey: pubkey,
        community_url: provision.community,
        agent_name: "Sea",
        agent_picture_url: "",
      }),
    }),
  );
});

const withInstructions = (instructions: string, status = 2) =>
  response({
    status: 1,
    agents: [
      {
        agent_id: "provider-id",
        agent_pubkey: pubkey,
        agent_name: "Helper",
        status,
        agent_instructions: instructions,
      },
    ],
  });
const edit = {
  pubkey,
  community: provision.community,
  signal: provision.signal,
};

it("reads a hosted agent's instructions from the account's listing", async () => {
  const h = await fixture();
  h.request.mockResolvedValueOnce(withInstructions("Be brief."));
  expect(await h.remote.instructions?.get(edit)).toBe("Be brief.");
  expect(h.request).toHaveBeenLastCalledWith(
    expect.objectContaining({ url: expect.stringContaining("/list-agents") }),
  );
  h.request.mockResolvedValueOnce(listing);
  expect(await h.remote.instructions?.get(edit)).toBe("");
});

it("replaces a hosted agent's instructions with the provider's update", async () => {
  const h = await fixture();
  h.request
    .mockResolvedValueOnce(withInstructions("Be brief."))
    .mockResolvedValueOnce(response({ status: 1 }));
  await h.remote.instructions?.set({ ...edit, instructions: "Be kind." });
  expect(h.bodies()[1]).toEqual({
    agent_pubkey: pubkey,
    agent_instructions: "Be kind.",
  });
  expect(h.request).toHaveBeenLastCalledWith(
    expect.objectContaining({ url: expect.stringContaining("/update-agent") }),
  );
});

it("never starts browser login to read or replace a hosted agent's instructions", async () => {
  const h = await fixture();
  h.session.signOut();
  const acquire = vi.spyOn(h.session, "ensureSignedIn");
  await expect(h.remote.instructions?.get(edit)).rejects.toThrow(
    "Sign in to Builderlab first.",
  );
  await expect(
    h.remote.instructions?.set({ ...edit, instructions: "Be kind." }),
  ).rejects.toThrow("Sign in to Builderlab first.");
  expect(acquire).not.toHaveBeenCalled();
  expect(h.request).not.toHaveBeenCalled();
});

it("refuses instructions the provider cannot take, and an agent it does not list", async () => {
  const h = await fixture();
  h.request.mockResolvedValueOnce(withInstructions("Be brief."));
  await expect(
    h.remote.instructions?.set({ ...edit, instructions: "x".repeat(20_001) }),
  ).rejects.toThrow("up to 20000 characters");
  // Only Active agents take an edit, as in Builderlab's own settings.
  h.request.mockResolvedValueOnce(withInstructions("Be brief.", 1));
  await expect(
    h.remote.instructions?.set({ ...edit, instructions: "Be kind." }),
  ).rejects.toThrow("Only Active agents");
  h.request.mockResolvedValueOnce(response({ status: 1 }));
  await expect(h.remote.instructions?.get(edit)).rejects.toThrow(
    "Agent not found in this Builderlab account.",
  );
});

const relayKey = keypair();
/** The agent's owner, which signs the grants to its groups. */
const owner = keypair();
const granted = () => [
  agentGrant(owner, relayKey.pubkey, {
    agent: pubkey,
    group: adminGroup,
    role: "admin",
  }),
  agentGrant(owner, relayKey.pubkey, {
    agent: pubkey,
    group: useGroup,
    role: "use",
  }),
];
/** The community in view, whose relay keeps groups unless it says not, and
 * holds `grants` for the agent. */
const community = (groups = true, grants: () => unknown[] = granted) => {
  const snapshot = {
    status: "ready",
    generation: 1,
    origin: "https://agent.example",
    session: {
      groups,
      workflowAuthority: relayKey.pubkey,
      snapshotRead: vi.fn(async () => grants()),
    },
  };
  return {
    snapshot: () => snapshot,
    subscribe: () => () => {},
  } as unknown as RelayData;
};
const sharedConfig = { ...config, shared: true as const };
const sharedActivation = {
  pubkey,
  name: "Helper",
  community: provision.community,
  config: sharedConfig,
  signal: provision.signal,
};
const activeShared = response({ status: "ATTEST_AGENT_STATUS_ACTIVE" });

it("keeps a shared agent's registration until its provider ends the setup", async () => {
  const h = await fixture("account-a", community());
  const register = async () => {
    h.request.mockResolvedValueOnce(response(registration));
    return h.remote.provision({ ...provision, config: sharedConfig });
  };
  expect(await register()).toMatchObject({ pubkey, shared: true });
  expect(h.bodies()[0]).toMatchObject({
    runtime: "AGENT_RUNTIME_KGOOSE",
    shared: true,
    community: "agent.example",
  });
  const key = h.bodies()[0]?.idempotency_key;
  const activate = h.remote.activateShared;
  if (!activate) throw new Error("Missing shared activation");
  // Still being set up, bound but not active, or the user isn't a member:
  // a retry recovers the same registration.
  for (const reply of [
    { status: 503, headers: {}, body: "{}" },
    response({ status: 17 }),
    response({ status: 18 }),
  ]) {
    h.request.mockResolvedValueOnce(reply);
    await expect(activate(sharedActivation)).rejects.toThrow();
    expect((await register()) && h.bodies().at(-1)?.idempotency_key).toBe(key);
  }
  h.request
    .mockResolvedValueOnce(activeShared)
    .mockImplementation(providerHolding(pubkey));
  await activate(sharedActivation);
  const sent = (endpoint: string) =>
    h.request.mock.calls
      .filter(([input]) => input.url.endsWith(endpoint))
      .map(([input]) => JSON.parse(input.body ?? "{}"));
  expect(sent("/attest-agent").at(-1)).toEqual({ agent_pubkey: pubkey });
  // Which way to finish was known before asking the provider anything.
  expect(sent("/list-agents")).toEqual([]);
  // Its settings are saved to this agent, not another.
  expect(sent("/update-agent")).toEqual([
    expect.objectContaining({ agent_pubkey: pubkey, model_id: "one" }),
  ]);
  // Active: the registration is spent.
  await register();
  expect(h.bodies().at(-1)?.idempotency_key).not.toBe(key);
});

/** A provider that updates only the agent it holds for the account. */
const providerHolding = (held: string) => async (input: HostRequest) => {
  const body = JSON.parse(input.body ?? "{}");
  return input.url.endsWith("/update-agent") && body.agent_pubkey !== held
    ? { status: 404, headers: {}, body: "{}" }
    : response({});
};

it.each([
  [{ status: 3 }, "no longer exists"],
  [
    { status: "ATTEST_AGENT_STATUS_INVALID_AUTHORIZATION" },
    "refused to set up",
  ],
])(
  "drops a shared agent's registration once its setup can't succeed: %o",
  async (reply, message) => {
    const h = await fixture("account-a", community());
    h.request.mockResolvedValueOnce(response(registration));
    await h.remote.provision({ ...provision, config: sharedConfig });
    const key = h.bodies()[0]?.idempotency_key;
    h.request.mockResolvedValueOnce(response(reply));
    await expect(h.remote.activateShared?.(sharedActivation)).rejects.toThrow(
      message,
    );
    h.request.mockResolvedValueOnce(response(registration));
    await h.remote.provision({ ...provision, config: sharedConfig });
    expect(h.bodies().at(-1)?.idempotency_key).not.toBe(key);
  },
);

it("keeps an active shared agent unfinished until the relay holds its grants", async () => {
  let grants: unknown[] = [];
  const h = await fixture(
    "account-a",
    community(true, () => grants),
  );
  h.request.mockResolvedValueOnce(response(registration));
  await h.remote.provision({ ...provision, config: sharedConfig });
  const key = h.bodies()[0]?.idempotency_key;
  const activate = h.remote.activateShared;
  if (!activate) throw new Error("Missing shared activation");
  h.request.mockResolvedValueOnce(activeShared);
  await expect(activate(sharedActivation)).rejects.toThrow(
    /couldn't be verified/,
  );
  // Nothing was saved, and a retry recovers the same registration.
  expect(
    h.request.mock.calls.some(([input]) => input.url.endsWith("/update-agent")),
  ).toBe(false);
  h.request.mockResolvedValueOnce(response(registration));
  await h.remote.provision({ ...provision, config: sharedConfig });
  expect(h.bodies().at(-1)?.idempotency_key).toBe(key);
  grants = granted();
  h.request
    .mockResolvedValueOnce(activeShared)
    .mockImplementation(providerHolding(pubkey));
  await activate(sharedActivation);
});

it("offers shared agents only in the community in view, where the relay keeps groups", async () => {
  const noGroups = await fixture("account-a", community(false));
  await expect(
    noGroups.remote.provision({ ...provision, config: sharedConfig }),
  ).rejects.toThrow("Shared agents aren't available here");
  const elsewhere = await fixture("account-a", community());
  await expect(
    elsewhere.remote.provision({
      ...provision,
      community: "wss://other.example",
      config: sharedConfig,
    }),
  ).rejects.toThrow("Shared agents aren't available here");
  expect(noGroups.request).not.toHaveBeenCalled();
  expect(elsewhere.request).not.toHaveBeenCalled();
});

it("keeps a shared agent unfinished with a retryable message when saving its settings fails", async () => {
  const h = await fixture("account-a", community());
  const activate = h.remote.activateShared;
  if (!activate) throw new Error("Missing shared activation");
  h.request
    .mockResolvedValueOnce(activeShared)
    .mockResolvedValueOnce({ status: 403, headers: {}, body: "{}" });
  await expect(activate(sharedActivation)).rejects.toThrow(
    "settings weren't saved. Try again.",
  );
  // The retry attests the active agent again and saves them.
  h.request
    .mockResolvedValueOnce(activeShared)
    .mockImplementation(providerHolding(pubkey));
  await activate(sharedActivation);
  expect(h.request.mock.calls.at(-1)?.[0].url).toMatch(/\/update-agent$/);
});

const agentList = (...rows: Record<string, unknown>[]) =>
  response({
    status: 1,
    agents: rows.map((row, index) => ({
      agent_id: `id-${index}`,
      agent_name: `Helper ${index}`,
      status: 2,
      ...row,
    })),
  });
const asked = (h: Awaited<ReturnType<typeof fixture>>, key: string) =>
  h.remote.canDelete?.({
    pubkey: key,
    community: provision.community,
    signal: new AbortController().signal,
  });

it.each([
  [{ can_delete: false }, false],
  [{ can_delete: true }, true],
  [{}, true],
])(
  "tells core whether the account can delete an agent from %j",
  async (field, expected) => {
    const h = await fixture();
    h.request.mockResolvedValueOnce(
      agentList({ agent_pubkey: pubkey, ...field }),
    );
    await expect(asked(h, pubkey)).resolves.toBe(expected);
  },
);

it("answers every card from one read without instructions, and asks again for a new sign-in", async () => {
  const h = await fixture();
  const others = ["cd", "ef", "12"].map((byte) => byte.repeat(32));
  h.request.mockResolvedValue(
    agentList(
      { agent_pubkey: pubkey },
      ...others.map((agent_pubkey) => ({ agent_pubkey, can_delete: false })),
    ),
  );
  await expect(
    Promise.all([pubkey, ...others].map((key) => asked(h, key))),
  ).resolves.toEqual([true, false, false, false]);
  expect(h.bodies()).toEqual([{ include_instructions: false }]);
  // A later card in the same moment still shares it.
  await asked(h, pubkey);
  expect(h.request).toHaveBeenCalledOnce();
  // Signing in again is a new credential: it is read again.
  h.session.signOut();
  await h.session.signIn();
  await expect(asked(h, others[0] ?? "")).resolves.toBe(false);
  expect(h.request).toHaveBeenCalledTimes(2);
});

it("remembers no failed read, and says nothing without a sign-in", async () => {
  const h = await fixture();
  h.request.mockRejectedValueOnce(new Error("offline"));
  await expect(asked(h, pubkey)).resolves.toBeUndefined();
  h.request.mockResolvedValueOnce(
    agentList({ agent_pubkey: pubkey, can_delete: false }),
  );
  await expect(asked(h, pubkey)).resolves.toBe(false);
  h.session.signOut();
  await expect(asked(h, pubkey)).resolves.toBeUndefined();
});

it("drops an answer read for an account that is no longer signed in", async () => {
  const h = await fixture();
  let release = (_response: HostResponse) => {};
  h.request.mockReturnValueOnce(
    new Promise<HostResponse>((resolve) => {
      release = resolve;
    }),
  );
  const settled = expect(asked(h, pubkey)).rejects.toMatchObject({
    name: "AbortError",
  });
  h.session.signOut();
  await h.session.signIn();
  release(agentList({ agent_pubkey: pubkey, can_delete: false }));
  await settled;
});

it("tells core when the sign-in behind its answers changes", async () => {
  const h = await fixture();
  const changed = vi.fn();
  const stop = h.remote.canDeleteChanges?.(pubkey, changed);
  h.session.signOut();
  // Every answer is forgotten: ask again.
  expect(changed).toHaveBeenCalledExactlyOnceWith(undefined);
  stop?.();
  await h.session.signIn();
  expect(changed).toHaveBeenCalledOnce();
});

describe("a slow read of who can delete", () => {
  afterEach(() => vi.useRealTimers());
  const held = () => {
    let release = (_response: HostResponse) => {};
    const pending = new Promise<HostResponse>((resolve) => {
      release = resolve;
    });
    return { pending, release: (value: HostResponse) => release(value) };
  };

  it("is shared with a card that asks after the read has outlasted its reuse time", async () => {
    const h = await fixture();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const slow = held();
    h.request.mockReturnValueOnce(slow.pending);
    const early = asked(h, pubkey);
    await vi.advanceTimersByTimeAsync(4_000);
    const late = asked(h, pubkey);
    slow.release(agentList({ agent_pubkey: pubkey, can_delete: false }));
    await expect(Promise.all([early, late])).resolves.toEqual([false, false]);
    expect(h.request).toHaveBeenCalledOnce();
  });

  it("leaves Delete offered when the read never answers", async () => {
    const h = await fixture();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    h.request.mockReturnValueOnce(held().pending);
    const answer = asked(h, pubkey);
    await vi.advanceTimersByTimeAsync(7_999);
    let settled = false;
    void answer?.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).resolves.toBeUndefined();
  });
});

it("offers no attention session once the account loses remote agents in the same sign-in", async () => {
  const h = await fixture();
  expect(h.remote.attention?.session?.()).toBeDefined();
  h.account.canUseRemoteAgents = false;
  expect(h.remote.attention?.session?.()).toBeUndefined();
});
