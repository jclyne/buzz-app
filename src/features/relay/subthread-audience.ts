import type { EventData } from "./events";
import { threadReference } from "./thread-reference";

const tag = "buzz:subthread-audience";
const validName = /^[a-z][a-z0-9._:-]{0,63}$/;
type Delivery = "thread" | "participants";

// The name describes intent. Delivery is understood even without the plugin.
// Neither grants access, addresses an agent or changes the physical root.
export function subthreadAudienceTag(name: string, delivery: Delivery) {
  if (
    typeof name !== "string" ||
    !validName.test(name) ||
    (delivery !== "thread" && delivery !== "participants")
  )
    throw new Error("Invalid subthread audience");
  return [tag, name, delivery];
}

export function subthreadAudience(event: Pick<EventData, "kind" | "tags">) {
  if (event.kind !== 9) return;
  let match: readonly string[] | undefined;
  for (const item of event.tags) {
    if (item[0] !== tag) continue;
    if (match) return;
    match = item;
  }
  if (
    !match ||
    !threadReference(event) ||
    event.tags.some(([key, value]) => key === "broadcast" && value === "1")
  )
    return;
  const [, name, delivery, ...extra] = match;
  if (
    !name ||
    !validName.test(name) ||
    extra.length ||
    (delivery !== "thread" && delivery !== "participants")
  )
    return;
  return { name, delivery } as const;
}
