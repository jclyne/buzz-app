import { useCallback, useSyncExternalStore } from "react";
import type {
  ComposerDefault,
  ComposerRecipientSet,
  ContributionReader,
} from "../conversation/contracts";
import type { RelaySession } from "../relay/session";
import { knownAgentPubkeys } from "../agents/known";
import type { ComposerSession } from "./composer-session";
import { mentionAdmission, mentionChannel } from "./mention-admission";
import type { MentionRecipient } from "./mention-draft";

type Roster = readonly MentionRecipient[];
type ResolvedDefault = Readonly<{
  kind: "single" | "set" | "latest-message";
  recipients: readonly MentionRecipient[];
}>;

const unsubscribed = () => () => {};
const warned = new Set<string>();

/** A page's own default recipient (a workspace's `composerDefault`), read
 * like a plugin's: the same admission and name checks apply. */
export function pageComposerDefault(
  pubkey: string | ComposerRecipientSet,
): ContributionReader<ComposerDefault> {
  const entries = [
    {
      id: "page",
      key: "page",
      pluginId: "host",
      revision: JSON.stringify(pubkey),
      recipient: () => pubkey,
      subscribe: unsubscribed,
    },
  ];
  return { snapshot: () => entries, subscribe: unsubscribed };
}

/** A stable snapshot of the first claiming default in contribution-key order.
 * Sets claim even when their keys cannot currently be tagged. */
function pluginDefaultKey(
  defaults: ContributionReader<ComposerDefault>,
  session: ComposerSession | RelaySession,
  channelId: string,
  inviteAgents: boolean,
  roster: Roster | undefined,
) {
  const entries = [...defaults.snapshot()].sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
  );
  if (!entries.length) return undefined;
  const admits = mentionAdmission(session, channelId, inviteAgents, roster);
  // Only a member: a tag must notify, not name an outside reference.
  const members = mentionChannel(session, channelId)?.members ?? [];
  for (const entry of entries) {
    let pubkey: unknown;
    try {
      pubkey = entry.recipient(channelId, session as RelaySession);
    } catch (error) {
      if (!warned.has(entry.key)) {
        warned.add(entry.key);
        console.warn(`Composer default ${entry.key} failed`, error);
      }
      continue;
    }
    const latest = !!(
      pubkey &&
      typeof pubkey === "object" &&
      "source" in pubkey &&
      pubkey.source === "latest-message"
    );
    const set = Array.isArray(pubkey);
    if (!latest && !set && typeof pubkey !== "string") continue;
    const agents = latest
      ? knownAgentPubkeys(
          session.profiles.snapshot(),
          session.agentChoices.snapshot(),
        )
      : undefined;
    const keys = latest ? members : Array.isArray(pubkey) ? pubkey : [pubkey];
    const recipients = [...new Set(keys)].flatMap((key) => {
      if (
        typeof key !== "string" ||
        !members.includes(key) ||
        !admits(key) ||
        (agents && !agents.has(key))
      )
        return [];
      const name =
        session.profiles.snapshot().get(key)?.name ||
        session.agentChoices.snapshot().identities.find((a) => a.pubkey === key)
          ?.name;
      return name ? [{ pubkey: key, name }] : [];
    });
    // A set claims the slot even when none of its members can be tagged.
    if (latest || set || recipients.length)
      return JSON.stringify({
        kind: latest ? "latest-message" : set ? "set" : "single",
        recipients,
      });
  }
  return undefined;
}

/** Who plugins say this top-level composer starts addressed to (see
 * `ComposerDefault`), once it can be tagged here. Off while `enabled` is
 * false, as for thread replies or a page that supplies its own default. */
export function usePluginComposerDefault(
  defaults: ContributionReader<ComposerDefault> | undefined,
  session: ComposerSession | RelaySession,
  channelId: string,
  enabled: boolean,
  inviteAgents: boolean,
  roster: Roster | undefined,
): ResolvedDefault | undefined {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!enabled || !defaults) return unsubscribed();
      let sources: (() => void)[] = [];
      const watch = () => {
        for (const off of sources) off();
        sources = defaults.snapshot().flatMap((entry) => {
          try {
            return [entry.subscribe(listener)];
          } catch {
            return [];
          }
        });
      };
      watch();
      const offDefaults = defaults.subscribe(() => {
        watch();
        listener();
      });
      // Admission and names can settle after the plugin answers.
      const offChannels = session.channels.subscribeList(listener);
      const offProfiles = session.profiles.subscribe(listener);
      const offChoices = session.agentChoices.subscribe(listener);
      const offArchives = session.archives?.subscribe(listener);
      return () => {
        offDefaults();
        offChannels();
        offProfiles();
        offChoices();
        offArchives?.();
        for (const off of sources) off();
      };
    },
    [enabled, defaults, session],
  );
  const key = useSyncExternalStore(subscribe, () =>
    enabled && defaults
      ? pluginDefaultKey(defaults, session, channelId, inviteAgents, roster)
      : undefined,
  );
  if (!key) return undefined;
  return JSON.parse(key) as ResolvedDefault;
}
