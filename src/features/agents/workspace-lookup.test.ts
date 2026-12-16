import { describe, expect, it, vi } from "vitest";
import type { RelayEvent } from "../relay/events";
import { keypair, signed } from "../relay/testing";
import { workspaceLookups } from "./workspace-lookup";

const relayKey = keypair(),
  authorityKey = keypair(),
  strangerKey = keypair();
const authority = authorityKey.pubkey;
const agent = "b".repeat(64);
const owner = "c".repeat(64);
const channel = "d".repeat(64);
const filing = {
  sections: [{ id: "work", name: "Work", order: 0 }],
  assignments: { [channel]: "work" },
};

const event = (
  key: ReturnType<typeof keypair>,
  kind: number,
  tags: string[][],
): RelayEvent =>
  signed(key, { kind, content: "", tags: [["d", channel], ...tags] });

/** A relay answering by kinds, authors, `#d` and `#p`. */
const reader =
  (events: readonly RelayEvent[]) => async (filters: readonly object[]) =>
    events.filter((item) =>
      (filters as Record<string, string[] & number[]>[]).some(
        (filter) =>
          filter.kinds?.includes(item.kind) &&
          (!filter.authors || filter.authors.includes(item.pubkey)) &&
          (!filter["#d"] ||
            item.tags.some(
              ([k, v]) => k === "d" && filter["#d"]?.includes(v as string),
            )) &&
          (!filter["#p"] ||
            item.tags.some(
              ([k, v]) => k === "p" && filter["#p"]?.includes(v as string),
            )),
      ),
    );

// NIP-MA: a private channel whose metadata names its membership authority,
// which signs its roster.
const metadata = event(relayKey, 39000, [
  ["name", "plans"],
  ["private"],
  ["membership_authority", authority],
]);
const roster = (signer: ReturnType<typeof keypair>) =>
  event(signer, 39002, [
    ["p", agent, "", "member"],
    ["p", owner, "", "owner"],
  ]);

describe("workspace lookups with a membership authority", () => {
  it("lists and locates a private channel from its authority's roster", async () => {
    const lookups = workspaceLookups(
      filing,
      agent,
      owner,
      relayKey.pubkey,
      reader([metadata, roster(authorityKey)]),
      true,
    );
    const inventory = await lookups.conversations("work", false);
    expect(inventory.conversations.map(({ id }) => id)).toEqual([channel]);
    await expect(lookups.locate(channel)).resolves.toEqual({
      id: "work",
      name: "Work",
    });
  });

  it("leaves out a channel whose authority is changing, and says the listing is incomplete", async () => {
    const lookups = workspaceLookups(
      filing,
      agent,
      owner,
      relayKey.pubkey,
      reader([metadata, roster(authorityKey)]),
      true,
      async () => {
        throw new Error("Channel membership is changing; refresh and retry");
      },
    );
    const inventory = await lookups.conversations("work", false);
    expect(inventory.conversations).toEqual([]);
    expect(inventory.complete).toBe(false);
    await expect(lookups.locate(channel)).rejects.toThrow(/changing/);
  });

  it("reads the roster of the signer the viewer's chain settled on", async () => {
    const next = keypair();
    const lookups = workspaceLookups(
      filing,
      agent,
      owner,
      relayKey.pubkey,
      // The metadata still names the old authority; its handoff is served.
      reader([metadata, roster(authorityKey), roster(next)]),
      true,
      async () => next.pubkey,
    );
    const inventory = await lookups.conversations("work", false);
    expect(inventory.conversations.map(({ id }) => id)).toEqual([channel]);
    // The old authority's list no longer counts once the chain moved on.
    const stale = workspaceLookups(
      filing,
      agent,
      owner,
      relayKey.pubkey,
      reader([metadata, roster(authorityKey)]),
      true,
      async () => next.pubkey,
    );
    expect((await stale.conversations("work", false)).conversations).toEqual(
      [],
    );
  });

  it("ignores another signer's roster", async () => {
    for (const [signer, supported] of [
      [strangerKey, true],
      [relayKey, true],
      [authorityKey, false],
    ] as const) {
      const lookups = workspaceLookups(
        filing,
        agent,
        owner,
        relayKey.pubkey,
        reader([metadata, roster(signer)]),
        supported,
      );
      expect(
        (await lookups.conversations("work", false)).conversations,
      ).toEqual([]);
      await expect(lookups.locate(channel)).resolves.toBeNull();
    }
  });

  it("asks for the same rosters whichever workspace is listed", async () => {
    const otherAuthority = keypair();
    const other = "e".repeat(64);
    const otherMetadata = signed(relayKey, {
      kind: 39000,
      content: "",
      tags: [
        ["d", other],
        ["private"],
        ["membership_authority", otherAuthority.pubkey],
      ],
    });
    const read = vi.fn(reader([metadata, otherMetadata, roster(authorityKey)]));
    const lookups = workspaceLookups(
      {
        sections: [
          { id: "work", name: "Work", order: 0 },
          { id: "home", name: "Home", order: 1 },
        ],
        assignments: { [channel]: "work", [other]: "home" },
      },
      agent,
      owner,
      relayKey.pubkey,
      read,
      true,
    );
    const rosterFilters = () =>
      read.mock.calls
        .flatMap(([filters]) => filters as Record<string, unknown>[])
        .filter((filter) => (filter.kinds as number[]).includes(39002));
    await lookups.conversations("work", false);
    const work = rosterFilters();
    read.mockClear();
    await lookups.conversations("home", false);
    expect(rosterFilters()).toEqual(work);
    expect(work[0]?.authors).toEqual([
      relayKey.pubkey,
      authority,
      otherAuthority.pubkey,
    ]);
  });
});
