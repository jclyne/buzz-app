import { expect, it, vi } from "vitest";
import { createMemberAdministration } from "../channel-members/administration";
import { createChannelDetails } from "./channel-details";
import {
  ChannelLifecycleUnconfirmed,
  createChannelLifecycle,
} from "./channel-lifecycle";
import type { ReadFilter, RelayEvent } from "./events";
import { keypair, signed } from "./testing";

const viewer = keypair(),
  relay = keypair(),
  authority = keypair();
const id = "44444444-4444-4444-8444-444444444444";

/** A NIP-MA channel: relay metadata and admins, the authority's roster. */
const events: RelayEvent[] = [
  signed(relay, {
    kind: 39000,
    content: "",
    tags: [
      ["d", id],
      ["t", "stream"],
      ["name", "decided"],
      ["private"],
      ["membership_authority", authority.pubkey],
    ],
  }),
  signed(relay, {
    kind: 39001,
    content: "",
    tags: [
      ["d", id],
      ["p", authority.pubkey, "owner"],
      ["p", viewer.pubkey, "admin"],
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
      ["p", viewer.pubkey, "", "admin"],
    ],
  }),
];
/** A relay that serves what each filter's `authors` names, as relays do. */
const reader = {
  async read(filters: readonly ReadFilter[]) {
    return events.filter((event) =>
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
    );
  },
};
const writer = {
  sign: async () => {
    throw new Error("unused");
  },
  publish: async () => {},
};
const common = {
  reader,
  viewer: viewer.pubkey,
  relayAuthor: relay.pubkey,
  rosterSigner: (channel: string) =>
    channel === id ? authority.pubkey : relay.pubkey,
  canAccess: () => true,
  acceptDiscovery: () => {},
};

it("reads channel actions, details and roles from the authority's roster", async () => {
  const lifecycle = createChannelLifecycle({
    ...common,
    writer,
    removed: () => {},
  }).capability;
  await expect(lifecycle.load(id)).resolves.toMatchObject({
    channelId: id,
    canLeave: true,
  });

  const details = createChannelDetails({ ...common, writer }).capability;
  await expect(details.load(id)).resolves.toBeDefined();

  const admin = createMemberAdministration({ ...common }).capability;
  await admin.refresh(id);
  expect(admin.snapshot(id)).toMatchObject({
    status: "ready",
    authority: {
      roles: { [authority.pubkey]: "owner", [viewer.pubkey]: "admin" },
    },
  });
});

it("joins nothing when the authority's roster already lists the viewer", async () => {
  const sign = vi.fn(async () => {
    throw new Error("nothing to send");
  });
  const lifecycle = createChannelLifecycle({
    ...common,
    writer: { sign, publish: async () => {} },
    removed: () => {},
  }).capability;
  await expect(lifecycle.run("join", id)).resolves.toBeUndefined();
  expect(sign).not.toHaveBeenCalled();
});

it("confirms a leave only from the authority's roster", async () => {
  const removed = vi.fn();
  const lifecycle = createChannelLifecycle({
    ...common,
    writer: {
      sign: async (template) => signed(viewer, template),
      // The relay took the leave but the authority has not dropped the viewer.
      publish: async () => {},
    },
    removed,
  }).capability;
  await expect(lifecycle.run("leave", id)).rejects.toBeInstanceOf(
    ChannelLifecycleUnconfirmed,
  );
  expect(removed).not.toHaveBeenCalled();
});
