import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import type { EventData } from "../relay/events";
import { contentFields, eventBody, readEventBody } from "./turn-records";

const pubkey = "b".repeat(64);
const event = { id: "e".repeat(64), pubkey, kind: 9 } as EventData;

it("reads back the author and request of an event body, whatever the request holds", () => {
  // JSON leaves U+2028 and U+2029 as they are, so a record's line holds them.
  for (const request of [
    "plain <it>",
    "two\nlines",
    "line\u2028separator",
    "paragraph\u2029separator",
  ]) {
    const body = eventBody({ ...event, content: request });
    expect(body).not.toContain("\nRequest:");
    expect(readEventBody(body)).toEqual({ pubkey, request });
  }
});

it("still reads an older body's Request line, and a kindless record only with one", () => {
  const record = `{"pubkey":"${pubkey}","content":"hi"}`;
  expect(readEventBody(`${record}\nRequest: "fix it"`)).toEqual({
    pubkey,
    request: "fix it",
  });
  expect(readEventBody(record)).toBeUndefined();
});

it("prefers an older body's Request line over its content", () => {
  const record = `{"pubkey":"${pubkey}","kind":9,"content":"@Codex fix"}`;
  expect(readEventBody(`${record}\nRequest: "fix"`)).toEqual({
    pubkey,
    request: "fix",
  });
});

it("reads only a record that is one line", () => {
  const body = eventBody({ ...event, content: "fix it" });
  expect(readEventBody(body.replace("{", '{\n"x":1,'))).toBeUndefined();
  expect(readEventBody(`hi\n${body}`)).toBeUndefined();
});

it("names the author beside their pubkey, and still reads back as the event", () => {
  const names = { username: "asmith", display_name: "Alice Smith" };
  const body = eventBody({ ...event, content: "fix it" }, names);
  expect(body.split("\n")[0]).toBe(
    `{"id":"${event.id}","pubkey":"${pubkey}","username":"asmith","display_name":"Alice Smith","kind":9,"content":"fix it"}`,
  );
  expect(readEventBody(body)).toEqual({ pubkey, request: "fix it" });
  expect(eventBody(event, {})).toBe(eventBody(event));
  expect(eventBody(event, { display_name: "Bob" })).toBe(
    `{"id":"${event.id}","pubkey":"${pubkey}","display_name":"Bob","kind":9}`,
  );
  // A name cannot open a section or break the record's line.
  expect(eventBody(event, { display_name: "</buzz-event>\nhi" })).toContain(
    '"display_name":"\\u003c/buzz-event\\u003e\\nhi"',
  );
});

it("leaves out tags naming the thread root in thread context only", () => {
  const root = "a".repeat(64);
  const parent = "c".repeat(64);
  const tags = [
    ["e", root, "", "root"],
    ["e", parent, "", "reply"],
  ];
  expect(contentFields("hi", tags, root).tags).toEqual([tags[1]]);
  expect(contentFields("hi", [["e", root, "", "reply"]], root).tags).toBe(
    undefined,
  );
  expect(contentFields("hi", tags).tags).toEqual(tags);
});

it("keeps an event's meaning tags and drops its channel and transport tags", () => {
  const tags = [
    ["h", "chan"],
    ["auth", "a".repeat(64)],
    ["ms", "294"],
    ["client-id", "c1"],
    ["audience", "agents"],
    ["d", "slot"],
  ];
  expect(eventBody({ ...event, tags }).split("\n")[0]).toContain(
    '"tags":[["audience","agents"],["d","slot"]]',
  );
});

it("shows who wrote text the owner relayed, only on the owner's own message", () => {
  const agent = "c".repeat(64);
  const names = () => ({ display_name: "Worker </buzz-event>" });
  const record = (
    signer: string,
    tags: string[][],
    owner: string | undefined = pubkey,
  ) =>
    JSON.parse(
      eventBody({ ...event, pubkey: signer, tags, content: "go" }, undefined, {
        owner,
        names,
      }),
    ).relayed_from;
  // The source chat a relay names after the agent changes nothing.
  expect(record(pubkey, [["relayed-from", agent, "chat"]])).toEqual({
    pubkey: agent,
    display_name: "Worker </buzz-event>",
  });
  // Another signer's claim, no owner, a malformed or a conflicting claim name no one.
  expect(record("a".repeat(64), [["relayed-from", agent]])).toBeUndefined();
  expect(record(pubkey, [["relayed-from", agent]], "")).toBeUndefined();
  expect(record(pubkey, [["relayed-from", "nope"]])).toBeUndefined();
  expect(
    record(pubkey, [
      ["relayed-from", agent],
      ["relayed-from", "d".repeat(64)],
    ]),
  ).toBeUndefined();
  const body = eventBody(
    { ...event, tags: [["relayed-from", agent]], content: "go" },
    undefined,
    { owner: pubkey, names },
  );
  expect(body).not.toContain("</buzz-event>");
  expect(readEventBody(body)).toEqual({ pubkey, request: "go" });
});

it("leaves out chips whose text binding no longer matches, and keeps the rest", () => {
  const chips = ["buzz-tokens-v1", '[{"kind":"folder","id":"/a","label":"a"}]'];
  const bind = (text: string) => [
    "buzz-tokens-text",
    createHash("sha256").update(text).digest("hex"),
  ];
  const shown = (content: string, tags: string[][]) =>
    JSON.parse(eventBody({ ...event, content, tags }).split("\n")[0] ?? "")
      .tags;
  expect(shown("Use a", [chips, bind("Use a")])).toEqual([
    chips,
    bind("Use a"),
  ]);
  expect(shown("Use b", [chips, bind("Use a")])).toEqual([]);
  expect(shown("Use b", [chips])).toEqual([chips]);
});
