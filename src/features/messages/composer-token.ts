import type { JsonValue } from "../navigation/targets";

/** A host-internal semantic editor atom, separate from notification
 * recipients. Bundled completion providers create most kinds; a `plugin`
 * token is a plugin's chip, inserted through its composer accessory's `chips`
 * with `owner` set by the host. The token shape itself is not part of the
 * plugin contract. Extra JSON fields round-trip without interpretation. */
export type ComposerToken = Readonly<
  (
    | { kind: "folder"; id: string; label: string }
    | { kind: "skill"; id: string; label: string; target: string }
    | {
        kind: "plugin";
        id: string;
        label: string;
        /** The contribution key of the composer accessory that owns it. The
         * host sets it; a plugin never names it. */
        owner: string;
        /** Context that rides with the message for agents; not shown. */
        context?: string;
      }
  ) & { readonly [key: string]: JsonValue | undefined }
>;

/** The chip kinds this build reads; `composerToken` checks each one's shape. */
const KINDS: readonly string[] = ["folder", "skill", "plugin"];

/** Bounded JSON with the fields every chip has, whatever its kind. */
function envelope(value: unknown) {
  try {
    const json = JSON.stringify(value);
    if (!json || new TextEncoder().encode(json).length > 8192) return;
    const token = JSON.parse(json);
    if (
      !token ||
      typeof token !== "object" ||
      Array.isArray(token) ||
      typeof token.kind !== "string" ||
      !/^[a-z][a-z0-9-]*$/.test(token.kind) ||
      typeof token.id !== "string" ||
      !token.id ||
      token.id.length > 4096 ||
      /\p{Cc}/u.test(token.id) ||
      typeof token.label !== "string" ||
      !token.label.trim() ||
      token.label.length > 256 ||
      /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(token.label)
    )
      return;
    return token as { kind: string; [key: string]: unknown };
  } catch {
    return;
  }
}

/** A well-formed chip of a kind a newer build writes. Readers drop it and
 * keep the text it stands for, so the chips this build knows still work
 * beside it. */
export function foreignToken(value: unknown) {
  const token = envelope(value);
  return !!token && !KINDS.includes(token.kind);
}

/** Copy only bounded JSON. A provider cannot retain mutable editor metadata or
 * turn a token into a recipient through a label, prototype or callback. */
export function composerToken(value: unknown): ComposerToken | undefined {
  const token = envelope(value);
  if (!token || !KINDS.includes(token.kind)) return;
  if (
    token.kind === "skill" &&
    (typeof token.target !== "string" || !/^[0-9a-f]{64}$/.test(token.target))
  )
    return;
  if (
    token.kind === "plugin" &&
    (typeof token.owner !== "string" ||
      !token.owner ||
      token.owner.length > 512 ||
      (token.context !== undefined &&
        (typeof token.context !== "string" ||
          new TextEncoder().encode(token.context).length > 4096)))
  )
    return;
  const freeze = (item: object) => {
    for (const nested of Object.values(item))
      if (nested && typeof nested === "object") freeze(nested);
    Object.freeze(item);
  };
  freeze(token);
  return token as unknown as ComposerToken;
}

/** The text a chip stands for in the draft and the sent message; the chip
 * itself shows its label. An agent invokes a skill as `$name` and opens a
 * folder by its path. */
export function composerTokenText(token: ComposerToken) {
  if (token.kind === "plugin") return token.label;
  return token.kind === "skill" ? `$${token.label}` : token.id;
}

export function composerTokenName(token: ComposerToken) {
  if (token.kind === "plugin") return token.label;
  return `${token.kind === "folder" ? "Folder" : "Skill"} ${token.label}`;
}
