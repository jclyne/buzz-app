import { expect, it } from "vitest";
import { subthreadAudience, subthreadAudienceTag } from "./subthread-audience";

const parent = ["e", "b".repeat(64), "", "reply"];
const audience = subthreadAudienceTag("example:task", "participants");

it("recognizes a plugin audience only on an unambiguous, non-broadcast reply", () => {
  const read = (...tags: string[][]) => subthreadAudience({ kind: 9, tags });
  expect(read(parent, audience)).toEqual({
    name: "example:task",
    delivery: "participants",
  });
  expect(
    read(parent, [audience[0] ?? "", "everyone", "participants"]),
  ).toBeUndefined();
  expect(() => subthreadAudienceTag("everyone", "participants")).toThrow();
  expect(read(audience)).toBeUndefined();
  expect(read(parent, audience, ["broadcast", "1"])).toBeUndefined();
  expect(read(parent, audience, audience)).toBeUndefined();
  expect(read(parent, [...audience, "extra"])).toBeUndefined();
  expect(
    read(parent, [audience[0] ?? "", "agents", "unknown"]),
  ).toBeUndefined();
  expect(() => subthreadAudienceTag("bad name", "participants")).toThrow();
});
