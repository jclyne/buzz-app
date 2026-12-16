import { expect, it } from "vitest";
import { keypair, signed } from "../relay/testing";
import { verifySharedReceipts } from "./receipts";
import { adminGroup, groupReceipt, useGroup } from "./testing";

const relay = keypair();
const agent = "ab".repeat(32);
const admin = { agent, group: adminGroup, role: "admin" } as const;
const use = { agent, group: useGroup, role: "use" } as const;
const json = (event: unknown) => JSON.stringify(event);
const verify = (receipts: unknown) =>
  verifySharedReceipts(receipts, relay.pubkey, agent);

it("accepts one active relay-signed receipt for each role", () => {
  expect(
    verify([json(groupReceipt(relay, admin)), json(groupReceipt(relay, use))]),
  ).toEqual({ admin: adminGroup, use: useGroup });
});

it.each([
  ["a missing role", () => [json(groupReceipt(relay, admin))]],
  [
    "a role held twice",
    () => [
      json(groupReceipt(relay, admin)),
      json(groupReceipt(relay, { ...admin, group: useGroup })),
    ],
  ],
  [
    "both roles on one group",
    () => [
      json(groupReceipt(relay, admin)),
      json(groupReceipt(relay, { ...use, group: adminGroup })),
    ],
  ],
  [
    "a receipt that is no longer active",
    () => [
      json(groupReceipt(relay, admin)),
      json(groupReceipt(relay, { ...use, state: "retired" })),
    ],
  ],
  [
    "a receipt for another agent",
    () => [
      json(groupReceipt(relay, admin)),
      json(groupReceipt(relay, { ...use, agent: "cd".repeat(32) })),
    ],
  ],
  [
    "a receipt another key signed",
    () => [
      json(groupReceipt(relay, admin)),
      json(groupReceipt(keypair(), use)),
    ],
  ],
  [
    "a receipt with a bad signature",
    () => [
      json(groupReceipt(relay, admin)),
      json({ ...groupReceipt(relay, use), sig: "0".repeat(128) }),
    ],
  ],
  [
    "a receipt that is not a group binding",
    () => [
      json(groupReceipt(relay, admin)),
      json(signed(relay, { kind: 1, content: "", tags: [] })),
    ],
  ],
  ["no receipts", () => []],
  ["something that is not a list", () => "receipts"],
  ["a receipt that is not JSON", () => ["not json", "not json"]],
])("refuses %s", (_case, receipts) => {
  expect(() => verify(receipts())).toThrow(/couldn't be verified/);
});

it("refuses receipts without the community relay's key to check them against", () => {
  expect(() =>
    verifySharedReceipts(
      [json(groupReceipt(relay, admin)), json(groupReceipt(relay, use))],
      undefined,
      agent,
    ),
  ).toThrow(/couldn't be verified/);
});
