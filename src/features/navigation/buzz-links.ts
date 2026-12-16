import { relayOrigin } from "../communities/destination";
import {
  entityTarget,
  parseEntityLink,
  type EntityRoute,
} from "../repos/routes";
import orgListed from "../../bundled/org.json";
import { newMessageTarget } from "../channel-navigation/new-message-route";
import {
  parseGitPluginSource,
  parseUrlPluginSource,
  parseOpenTarget,
  type PluginLinkSource,
  type NavigationScope,
} from "./targets";

/** A published agent card's id: one path segment on the avatars CDN, such as
 * `tinker` or `av_…`. */
export const AGENT_CARD_ID = /^[A-Za-z0-9_-]{1,64}$/;

type BuzzLink =
  | { format: "plugin-install"; source: PluginLinkSource }
  | {
      format: "settings";
      section?: string;
      provider?: string;
      pluginId?: string;
    }
  | { format: "agent-card"; card: string }
  | { format: "new-message"; to: string }
  | { format: "removed" }
  | { format: "entity"; route: EntityRoute }
  | {
      format: "plugin";
      pluginId: string;
      pageId?: string;
      params?: Readonly<Record<string, string>>;
    }
  | {
      format: "legacy";
      channelId: string;
      messageId?: string;
      threadRootId?: string;
    };

const OPEN_PREFIX = "/open/";

/** Navigation hosts served by the relay's `/open/<rest>` HTTPS front. Keep in
 * sync with `NAVIGATION_HOSTS` in block/buzz `web/src/features/open/open-link.ts`.
 * State-changing and consent forms (`join`, `plugin-install`, `settings`, etc.)
 * are intentionally excluded. */
const OPEN_NAVIGATION_HOSTS = new Set([
  "message",
  "channel",
  "repo",
  "pr",
  "issue",
  "dm",
]);

function normalizedOrigin(value: string): string | null {
  try {
    return relayOrigin(value);
  } catch {
    return null;
  }
}

/**
 * Translates a community's HTTPS `/open/<rest>` front URL into its canonical
 * `buzz://<rest>` form when it matches `communityOrigin` and one of the relay's
 * navigation forms (`message`, `channel`, `repo`, `pr`, `issue`, `dm/new`).
 */
function openLinkToBuzzHref(
  href: string,
  communityOrigin: string | undefined,
): string | null {
  // `URL` drops tabs and newlines before resolving dot segments, so they could
  // make the raw path read differently than the URL that actually opens.
  if (
    !communityOrigin ||
    href.length > 32768 ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point.
    /[\u0000-\u001f\u007f\s#]/.test(href)
  )
    return null;
  const expectedOrigin = normalizedOrigin(communityOrigin);
  if (!expectedOrigin) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    normalizedOrigin(url.origin) !== expectedOrigin
  )
    return null;
  // Read the raw path so dot-segment or backslash normalization cannot smuggle
  // a non-canonical path past the `/open/` prefix check.
  const raw = /^https:\/\/[^/?#\\@]+(\/[^?#\\]*)(?:\?|$)/i.exec(href);
  if (!raw) return null;
  const rawPath = raw[1] ?? "";
  if (!rawPath.startsWith(OPEN_PREFIX) || url.pathname !== rawPath) return null;
  const rest = rawPath.slice(OPEN_PREFIX.length);
  const [host = "", ...segments] = rest.split("/");
  if (!OPEN_NAVIGATION_HOSTS.has(host)) return null;
  if (host === "channel") {
    if (
      segments.length < 1 ||
      segments.length > 2 ||
      segments.some((segment) => {
        if (!segment || segment === "." || segment === "..") return true;
        try {
          const decoded = decodeURIComponent(segment);
          return decoded === "." || decoded === "..";
        } catch {
          return true;
        }
      })
    )
      return null;
  } else if (host === "dm") {
    if (segments.length !== 1 || segments[0] !== "new") return null;
  } else if (
    segments.length > 1 ||
    (segments.length === 1 && segments[0] !== "")
  ) {
    return null;
  }
  return `buzz://${rest}${url.search}`;
}

/** The canonical `buzz://` URL for a valid Buzz link — either a `buzz:` link
 * directly or a same-origin HTTPS `/open/` navigation link. */
export function canonicalBuzzLink(
  href: string,
  communityOrigin?: string,
): string | null {
  try {
    if (new URL(href).protocol === "buzz:")
      return parseBuzzLink(href) ? href : null;
  } catch {
    return null;
  }
  const canonical = openLinkToBuzzHref(href, communityOrigin);
  return canonical && parseBuzzLink(canonical) ? canonical : null;
}

/** Builds the community relay's HTTPS `/open/<rest>` URL for a `buzz://`
 * navigation link (`message`, `channel`, `repo`, `pr`, `issue`, `dm/new`).
 * Returns `null` for non-navigation links or an invalid/missing origin. */
export function buzzOpenUrl(
  buzzHref: string,
  communityOrigin: string | undefined,
): string | null {
  if (!communityOrigin || !/^buzz:\/\//i.test(buzzHref)) return null;
  const origin = normalizedOrigin(communityOrigin);
  if (!origin) return null;
  const parsed = parseBuzzLink(buzzHref);
  if (
    !parsed ||
    (parsed.format !== "legacy" &&
      parsed.format !== "entity" &&
      parsed.format !== "new-message")
  )
    return null;
  const url = new URL(buzzHref);
  if (!OPEN_NAVIGATION_HOSTS.has(url.hostname)) return null;
  const path = url.pathname === "/" ? "" : url.pathname;
  const httpsHref = `${origin}${OPEN_PREFIX}${url.hostname}${path}${url.search}`;
  return openLinkToBuzzHref(httpsHref, origin) ? httpsHref : null;
}

/** True for any `buzz:` scheme link, regardless of case, or a valid
 * same-origin HTTPS `/open/` navigation link. Classification matches
 * `parseBuzzLink`, which normalizes the scheme via `URL`; a lowercase-only
 * `startsWith` check would misroute `BUZZ://…` to external handling. */
export function isBuzzLink(href: string, communityOrigin?: string): boolean {
  try {
    if (new URL(href).protocol === "buzz:") return true;
  } catch {
    return false;
  }
  return canonicalBuzzLink(href, communityOrigin) !== null;
}

type OrgListed = Readonly<{
  manifest: Readonly<{ id: string }>;
  replaces?: readonly string[];
}>;

/** Installed plugin ids that a bundled plugin replaced; mirrors `RETIRED_INSTALLS`
 * and org.json's `replaces` in the plugin manager. Reads org.json itself because
 * packagers may replace org.ts. */
const RETIRED_PLUGIN_IDS: Readonly<Record<string, string>> = {
  "xyz.block.community-marketplace": "buzz.community-marketplace",
  ...Object.fromEntries(
    (orgListed as unknown as readonly OrgListed[]).flatMap(
      ({ manifest, replaces = [] }) =>
        replaces
          .filter((oldId) => oldId !== manifest.id)
          .map((oldId) => [oldId, manifest.id]),
    ),
  ),
};

/** `buzz://plugin?id=<plugin>[&page=<page>][&route.<key>=<value>...]`. Ids and route
 * data pass the same bounds as the navigation target they become. */
function parsePluginLink(url: URL, href: string): BuzzLink | null {
  // Windows can supply an explicit root path before the query; URL normalizes
  // non-root paths such as /extra/.. to /, so check the raw form too.
  if (
    url.pathname !== "" &&
    (url.pathname !== "/" || !/^buzz:\/\/plugin\/\?/i.test(href))
  )
    return null;
  if (["id", "page"].some((key) => url.searchParams.getAll(key).length > 1))
    return null;
  const id = url.searchParams.get("id");
  const page = url.searchParams.get("page");
  const params = new Map<string, string>();
  for (const [name, value] of url.searchParams) {
    if (!name.startsWith("route.")) continue;
    const key = name.slice("route.".length);
    if (params.has(key)) return null;
    params.set(key, value);
  }
  try {
    const target = parseOpenTarget({
      version: 1,
      kind: "plugin",
      pluginId: (id !== null && RETIRED_PLUGIN_IDS[id]) || (id ?? ""),
      ...(page !== null ? { pageId: page } : {}),
      ...(params.size ? { params: Object.fromEntries(params) } : {}),
    });
    if (target.kind !== "plugin") return null;
    const { version: _version, kind: _kind, scope: _scope, ...link } = target;
    return { format: "plugin", ...link };
  } catch {
    return null;
  }
}

/** `buzz://settings[?section=<section>][&provider=<agent type>]`, such as
 * an agent type's setup in Agent setup, or
 * `buzz://settings?section=plugins&pluginId=<id>` for one plugin's details. Presentation only, like the Settings
 * target it becomes: opening one changes nothing. */
function parseSettingsLink(url: URL, href: string): BuzzLink | null {
  if (
    url.pathname !== "" &&
    (url.pathname !== "/" || !/^buzz:\/\/settings\/\?/i.test(href))
  )
    return null;
  if (
    ["section", "provider", "pluginId"].some(
      (key) => url.searchParams.getAll(key).length > 1,
    )
  )
    return null;
  const section = url.searchParams.get("section");
  const provider = url.searchParams.get("provider");
  const pluginId = url.searchParams.get("pluginId");
  try {
    const target = parseOpenTarget({
      version: 1,
      kind: "settings",
      ...(section !== null ? { section } : {}),
      ...(provider !== null ? { provider } : {}),
      ...(pluginId !== null ? { pluginId } : {}),
    });
    if (target.kind !== "settings") return null;
    return {
      format: "settings",
      ...(target.section !== undefined && { section: target.section }),
      ...(target.provider !== undefined && { provider: target.provider }),
      ...(target.pluginId !== undefined && { pluginId: target.pluginId }),
    };
  } catch {
    return null;
  }
}

/** The Agents page, starting an agent from card `card` in `scope`. */
export const agentCardTarget = (card: string, scope: NavigationScope) =>
  ({
    version: 1,
    kind: "page",
    pluginId: "buzz.agents",
    pageId: "agents",
    scope,
    route: { version: 1, params: { card } },
  }) as const;

/** Legacy links are relative to the receiving conversation's community, never an access grant.
 * When `communityOrigin` is supplied, the relay's HTTPS `/open/` front for that
 * community is also parsed for navigation forms (`message`, `channel`, `repo`, `pr`, `issue`). */
export function parseBuzzLink(
  href: string,
  communityOrigin?: string,
): BuzzLink | null {
  try {
    if (href.length > 32768) return null;
    const url = new URL(href);
    if (url.protocol !== "buzz:") {
      const canonical = openLinkToBuzzHref(href, communityOrigin);
      return canonical ? parseBuzzLink(canonical) : null;
    }
    if (url.username || url.password || url.port || url.hash) return null;
    if (url.hostname === "plugin-install") {
      if (
        (url.pathname !== "" &&
          (url.pathname !== "/" ||
            !/^buzz:\/\/plugin-install\/\?/i.test(href))) ||
        ["repository", "ref", "path", "commit", "url", "sha256", "id"].some(
          (key) => url.searchParams.getAll(key).length > 1,
        )
      )
        return null;
      const artifact = url.searchParams.has("url");
      if (
        (artifact
          ? ["repository", "ref", "path", "commit"]
          : ["sha256", "id"]
        ).some((key) => url.searchParams.has(key))
      )
        return null;
      if (artifact)
        return {
          format: "plugin-install",
          source: parseUrlPluginSource({
            id: url.searchParams.get("id") ?? "",
            url: url.searchParams.get("url") ?? "",
            sha256: url.searchParams.get("sha256") ?? "",
          }),
        };
      return {
        format: "plugin-install",
        source: parseGitPluginSource({
          repository: url.searchParams.get("repository") ?? "",
          reference: url.searchParams.get("ref") ?? "",
          ...(url.searchParams.has("path")
            ? { path: url.searchParams.get("path") }
            : {}),
          ...(url.searchParams.has("commit")
            ? { commit: url.searchParams.get("commit") }
            : {}),
        }),
      };
    }
    // `buzz://agent/new?card=<id>`, as Buzz mobile reads it.
    if (url.hostname === "agent") {
      const cards = url.searchParams.getAll("card");
      const card = cards[0] ?? "";
      return url.pathname === "/new" &&
        cards.length === 1 &&
        AGENT_CARD_ID.test(card)
        ? { format: "agent-card", card }
        : null;
    }
    // `buzz://dm/new?to=<pubkey>`: a New message draft addressed to them.
    if (url.hostname === "dm") {
      const to = url.searchParams.getAll("to");
      const pubkey = to[0] ?? "";
      return url.pathname === "/new" &&
        to.length === 1 &&
        /^[0-9a-f]{64}$/.test(pubkey)
        ? { format: "new-message", to: pubkey }
        : null;
    }
    if (
      url.hostname === "project" &&
      (url.pathname === "" || url.pathname === "/")
    )
      return { format: "removed" };
    const entity = parseEntityLink(url);
    if (entity) return { format: "entity", route: entity };
    if (url.hostname === "plugin") return parsePluginLink(url, href);
    if (url.hostname === "settings") return parseSettingsLink(url, href);
    const channelPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,255}$/;
    const eventPattern = /^[a-f0-9]{64}$/i;
    // Query parameters outside a form's grammar are ignored, values and repeats
    // included, as the original Buzz desktop client does. The channel forms carry
    // everything in the path, so any query is ignored there.
    if (url.hostname === "channel") {
      const parts = url.pathname.slice(1).split("/").map(decodeURIComponent);
      const [channelId = "", messageId] = parts;
      if (
        parts.length > 2 ||
        !channelPattern.test(channelId) ||
        (messageId !== undefined && !eventPattern.test(messageId))
      )
        return null;
      return {
        format: "legacy",
        channelId,
        ...(messageId ? { messageId: messageId.toLowerCase() } : {}),
      };
    }
    // Windows can supply an explicit root path before the query. Check its raw
    // form too: URL normalizes non-root paths such as /extra/.. to /.
    if (
      url.hostname !== "message" ||
      (url.pathname !== "" &&
        (url.pathname !== "/" || !/^buzz:\/\/message\/\?/i.test(href)))
    )
      return null;
    // A duplicated known key is ambiguous and still rejects.
    if (
      ["channel", "id", "thread"].some(
        (key) => url.searchParams.getAll(key).length > 1,
      )
    )
      return null;
    const channelId = url.searchParams.get("channel") ?? "";
    const messageId = url.searchParams.get("id") ?? "";
    const threadRootId = url.searchParams.get("thread");
    if (
      !channelPattern.test(channelId) ||
      !eventPattern.test(messageId) ||
      (threadRootId !== null && !eventPattern.test(threadRootId))
    )
      return null;
    return {
      format: "legacy",
      channelId,
      messageId: messageId.toLowerCase(),
      ...(threadRootId ? { threadRootId: threadRootId.toLowerCase() } : {}),
    };
  } catch {
    return null;
  }
}

/** A settings link's target; it has no community scope. */
export const settingsTarget = ({
  section,
  provider,
  pluginId,
}: Readonly<{ section?: string; provider?: string; pluginId?: string }>) =>
  ({
    version: 1,
    kind: "settings",
    ...(section !== undefined && { section }),
    ...(provider !== undefined && { provider }),
    ...(pluginId !== undefined && { pluginId }),
  }) as const;

export function buzzLinkKind(href: string, communityOrigin?: string) {
  const link = parseBuzzLink(href, communityOrigin);
  if (!link) return null;
  if (link.format === "plugin-install") return "plugin";
  if (link.format === "plugin") return "page";
  if (link.format === "settings") return "settings";
  if (link.format !== "legacy") return "buzz";
  return link.threadRootId ? "thread" : link.messageId ? "message" : "channel";
}

export function buzzLinkTarget(href: string, scope: NavigationScope) {
  const link = parseBuzzLink(href, scope.communityOrigin);
  if (!link) return null;
  if (link.format === "plugin-install")
    return parseOpenTarget({
      version: 1,
      kind: "settings",
      section: "plugins",
      pluginImport: link.source,
    });
  if (link.format === "settings") return settingsTarget(link);
  if (link.format === "entity") return entityTarget(link.route, scope);
  if (link.format === "agent-card") return agentCardTarget(link.card, scope);
  if (link.format === "new-message") return newMessageTarget(scope, link.to);
  if (link.format === "removed")
    return {
      version: 1,
      kind: "page",
      pluginId: "buzz.repos",
      pageId: "repos",
      scope,
    } as const;
  const { format: _format, ...destination } = link;
  // The link was size-checked without its scope, which can push it past the target limit.
  try {
    return parseOpenTarget({
      version: 1,
      kind: link.format === "plugin" ? "plugin" : "conversation",
      scope,
      ...destination,
      ...(link.format === "legacy" && link.messageId && { messageLink: true }),
    });
  } catch {
    return null;
  }
}
