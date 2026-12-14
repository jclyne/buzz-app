import { expect, it, vi } from "vitest";
import { createMemberAdministration } from "../channel-members/administration";
import { createChannelLifecycle } from "./channel-lifecycle";
import type { ReadFilter, RelayEvent } from "./events";
import { keypair, signed } from "./testing";

const viewer = keypair(),
  relay = keypair(),
  authority = keypair(),
  member = keypair();
const id = "44444444-4444-4444-8444-444444444444";
const pending = "pending: stored for the channel's membership authority";

/** An open NIP-MA channel: relay metadata and admins, the authority's list. */
function channel(listed: readonly string[]) {
  const events: RelayEvent[] = [
    signed(relay, {
      kind: 39000,
      content: "",
      tags: [
        ["d", id],
        ["t", "stream"],
        ["name", "decided"],
        ["public"],
        ["membership_authority", authority.pubkey],
      ],
    }),
    signed(relay, {
      kind: 39001,
      content: "",
      tags: [
        ["d", id],
        ["p", authority.pubkey, "owner"],
        ...(listed.includes(viewer.pubkey)
          ? [["p", viewer.pubkey, "admin"]]
          : []),
      ],
    }),
    signed(authority, {
      kind: 39002,
      content: "",
      created_at: 1_700_000_100,
      tags: [
        ["d", id],
        ["t", "stream"],
        ["P", authority.pubkey],
        ["valid_until", "1700003700"],
        ["p", authority.pubkey, "", "owner"],
        ...listed.map((key) => [
          "p",
          key,
          "",
          key === viewer.pubkey ? "admin" : "member",
        ]),
      ],
    }),
  ];
  const read = vi.fn(async (filters: readonly ReadFilter[]) =>
    events.filter((event) =>
      filters.some(
        (filter) =>
          filter.kinds?.includes(event.kind) &&
          (!filter.authors || filter.authors.includes(event.pubkey)) &&
          (!filter["#p"] ||
            event.tags.some(
              ([name, value]) =>
                name === "p" && filter["#p"]?.includes(value ?? ""),
            )),
      ),
    ),
  );
  return {
    read,
    common: {
      reader: { read },
      viewer: viewer.pubkey,
      relayAuthor: relay.pubkey,
      rosterSigner: async () => authority.pubkey,
      canAccess: () => true,
      acceptDiscovery: () => {},
    },
  };
}

it("reads a pending join as requested, with nothing to confirm", async () => {
  const { read, common } = channel([]);
  const publish = vi.fn(async () => pending);
  const lifecycle = createChannelLifecycle({
    ...common,
    writer: { sign: async (template) => signed(viewer, template), publish },
    removed: () => {},
  }).capability;
  await expect(lifecycle.run("join", id)).resolves.toBe("requested");
  expect(publish).toHaveBeenCalledOnce();
  const before = read.mock.calls.length;
  await Promise.resolve();
  expect(read.mock.calls.length).toBe(before);
});

it("reads a pending member change as requested", async () => {
  const { common } = channel([viewer.pubkey, member.pubkey]);
  const admin = createMemberAdministration({
    ...common,
    writer: {
      sign: async (template) => signed(viewer, template),
      publish: async () => pending,
    },
  }).capability;
  await admin.refresh(id);
  await admin.run(id, {
    pubkey: member.pubkey,
    expectedRole: "member",
    role: "remove",
  });
  expect(admin.snapshot(id)).toMatchObject({
    status: "ready",
    operation: { status: "requested" },
  });
});
