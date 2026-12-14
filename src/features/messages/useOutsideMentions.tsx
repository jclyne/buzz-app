import {
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import type { Profile } from "../relay/contracts";
import { selectProfiles } from "../relay/profile-selection";

const noSubscribe = () => () => {};
const emptyProfilesMap: ReadonlyMap<string, Profile> = new Map();
const emptyProfiles = () => emptyProfilesMap;
import type { ComposerSession } from "./composer-session";
import type { MentionRecipient } from "./mention-draft";
import {
  addAgentsToDirectMessage,
  allowsOutsideMentions,
  directMessageAddsAgents,
  FixedDirectMessage,
  knownAgent,
} from "./mention-admission";
import { undoAgentAdd } from "./agent-add-undo";
import { canAddMembers } from "../channel-members/members";
import { channelText } from "../channels/channel-icon";
import type { ChannelSummary } from "../relay/contracts";
import type { RelaySession } from "../relay/session";
import { useListedChannel } from "../relay/listed-channel";
import { AgentsContext } from "../agents/react";
import { Switch } from "../../shared/design-system/ui/Switch";
import { useToastNotification } from "../../shared/design-system/ui/Toast";
import {
  BellSlashIcon,
  LockIcon,
  UsersPlusIcon,
} from "../../shared/design-system/icons";
import styles from "./OutsideMentions.module.css";

const UNDO_MS = 10_000;
const none_: readonly string[] = [];

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const sentence = (text: string) => text.replace(/\.?$/, ".");

/** Conversations where the sender decides, in the draft, whether to add
 * someone. In a DM only agents can be added, in place. */
function decides(channel: ChannelSummary | undefined) {
  return (
    !!channel?.members &&
    allowsOutsideMentions(channel) &&
    channel.channelType !== "solo"
  );
}

/** The viewer's own agents that may join here: listed by the viewer's agent
 * sources, never by a profile's own agent flag. */
function ownAgents(session: ComposerSession) {
  return new Set(
    session.agentChoices
      .snapshot()
      .selectable.filter((agent) => !agent.deleting)
      .map((agent) => agent.pubkey),
  );
}

/** The session parts Undo needs, when this composer has them. */
function undoSession(session: ComposerSession) {
  const relay = session as ComposerSession &
    Partial<Pick<RelaySession, "memberAdministration" | "agentActivity">>;
  return relay.memberAdministration
    ? (relay as Pick<RelaySession, "memberAdministration" | "agentActivity">)
    : undefined;
}

/** An own agent joins without a switch only when the sender picked it in this
 * draft, and only where its toast can offer Undo. A prefilled follow-up, a
 * seeded or restored draft and a plugin's mention don't pick it. */
function joinsOnSend(
  person: MentionRecipient,
  own: ReadonlySet<string> | undefined,
  undoable: boolean,
) {
  return undoable && !!person.explicit && !!own?.has(person.pubkey);
}

/** What a send did for its outside mentions. */
export type OutsideDecision = {
  /** Keys sent as references. */
  references: readonly string[];
  /** Offers Undo for the agents this send added, once its message is out. */
  announce(messageId: string, threadRootId: string): void;
  /** The message never went out: names the agents it added, without Undo. */
  release(): void;
};

/**
 * Outside-channel mentions, decided in the draft (mentions spec §7). The
 * viewer's own agents here join when the message sends, with an Undo toast.
 * Everyone else outside the channel is a reference unless the sender switched
 * them on in the strip above the composer; Enter never changes a switch.
 */
export function useOutsideMentions({
  session,
  channelId,
  channelName,
  recipients,
  sending,
  focusComposer,
}: {
  session: ComposerSession;
  channelId: string;
  channelName: string;
  recipients: readonly MentionRecipient[];
  /** A send is preparing: the switches it read are fixed until it ends. */
  sending: boolean;
  focusComposer(): void;
}) {
  const agents = useContext(AgentsContext);
  const fixed = useContext(FixedDirectMessage);
  const notify = useToastNotification();
  const members = useListedChannel(session.channels, channelId, (channel) =>
    decides(channel) ? channel?.members : undefined,
  );
  const dm = useListedChannel(
    session.channels,
    channelId,
    (channel) => channel?.channelType === "dm",
  );
  const canAdd = useListedChannel(
    session.channels,
    channelId,
    (channel) =>
      !!channel &&
      (channel.channelType === "dm"
        ? directMessageAddsAgents(session, channel, fixed)
        : canAddMembers(session, channel)),
  );
  const isPrivate = useListedChannel(
    session.channels,
    channelId,
    (channel) => !!channel?.private,
  );
  useSyncExternalStore(
    session.agentChoices.subscribe,
    session.agentChoices.snapshot,
  );
  // Outside DM mentions pasted or restored without an agent flag may still
  // turn out to be agents once their profile loads; follow only those keys.
  const outsideDmKey =
    dm && members
      ? [
          ...new Set(
            recipients
              .filter(
                (person) => !person.agent && !members.includes(person.pubkey),
              )
              .map((person) => person.pubkey),
          ),
        ].join(":")
      : "";
  const outsideDmSelection = useMemo(
    () =>
      outsideDmKey
        ? selectProfiles(session.profiles, outsideDmKey.split(":"))
        : undefined,
    [session.profiles, outsideDmKey],
  );
  useSyncExternalStore(
    outsideDmSelection?.subscribe ?? noSubscribe,
    outsideDmSelection?.snapshot ?? emptyProfiles,
    outsideDmSelection?.snapshot ?? emptyProfiles,
  );
  // Choices belong to this destination and this composer's memory only: a
  // restored draft or a plugin's mention starts as a reference.
  const [choice, setChoice] = useState<{
    channelId: string;
    keys: readonly string[];
  }>({ channelId, keys: none_ });
  const chosen = choice.channelId === channelId ? choice.keys : none_;
  const chosenRef = useRef(chosen);
  chosenRef.current = chosen;
  const pointer = useRef(false);
  const id = useId();

  // Undo needs the owner window's member roles and agent activity, which a
  // detached composer (such as a huddle's) doesn't have; there own agents
  // take a switch too.
  // A DM add can't be undone, so there every agent takes a switch.
  const relay = undoSession(session);
  const undoable = !!relay && !dm;
  const own = members && canAdd ? ownAgents(session) : undefined;
  // The owner's agents from other communities are brought in at send, where
  // that can add them.
  const elsewhere = new Set(
    members && (!dm || canAdd)
      ? (agents?.joinable() ?? []).map((agent) => agent.pubkey)
      : [],
  );
  const outside = members
    ? recipients.filter(
        (person, index) =>
          !members.includes(person.pubkey) &&
          (!dm || person.agent || knownAgent(session, person.pubkey)) &&
          !joinsOnSend(person, own, undoable) &&
          !elsewhere.has(person.pubkey) &&
          recipients.findIndex((item) => item.pubkey === person.pubkey) ===
            index,
      )
    : [];
  // A person taken out of the draft forgets their choice.
  const kept = chosen.filter((key) =>
    outside.some((person) => person.pubkey === key),
  );
  if (kept.length !== chosen.length) setChoice({ channelId, keys: kept });

  function choose(pubkey: string, on: boolean) {
    setChoice((current) => {
      const keys = current.channelId === channelId ? current.keys : none_;
      return {
        channelId,
        keys: on
          ? [...keys.filter((key) => key !== pubkey), pubkey]
          : keys.filter((key) => key !== pubkey),
      };
    });
    // A click returns to the draft; a keyboard user keeps their place.
    if (pointer.current) requestAnimationFrame(focusComposer);
    pointer.current = false;
  }

  /** Enter never flips a switch: the composer's Enter sends, and a second
   * Enter during a slow send must not add anyone. Space still toggles. */
  function refuseEnter(event: KeyboardEvent) {
    if (event.key === "Enter") event.preventDefault();
  }

  function announce(
    added: readonly MentionRecipient[],
    channel: ChannelSummary | undefined,
    sent: { messageId: string; threadRootId: string },
  ) {
    const where = channelText({ ...channel, name: channelName });
    for (const agent of added)
      notify(
        `Added ${agent.name} to ${where}`,
        "success",
        relay
          ? {
              label: "Undo",
              timeout: UNDO_MS,
              onClick: () => {
                undoAgentAdd(
                  relay,
                  agents ?? undefined,
                  channelId,
                  agent.pubkey,
                  sent,
                ).then(
                  () => notify(`Removed ${agent.name} from ${where}`, "info"),
                  (error: unknown) =>
                    notify(
                      `Couldn't remove ${agent.name}. ${message(error)}`,
                      "error",
                    ),
                );
              },
            }
          : undefined,
      );
  }

  /**
   * At send, for the outside keys the draft addresses: adds the viewer's own
   * agents picked in this draft and the people switched on, each confirmed by
   * the relay. Resolves with the keys that stay references, and the Undo toast
   * to show once the message is out. Throws, keeping the draft, when an
   * addition fails or the draft or its switches change meanwhile.
   */
  async function prepare(
    missing: readonly MentionRecipient[],
    signal: AbortSignal,
    current: () => boolean,
  ): Promise<OutsideDecision> {
    // One decision per key: a key named twice is added once, and a pick in
    // any of its spans counts.
    missing = [
      ...missing
        .reduce((keys, person) => {
          const seen = keys.get(person.pubkey);
          keys.set(
            person.pubkey,
            seen && !seen.explicit && person.explicit
              ? person
              : (seen ?? person),
          );
          return keys;
        }, new Map<string, MentionRecipient>())
        .values(),
    ];
    const channel = session.channels
      .list()
      .channels.find((item) => item.id === channelId);
    const changed = () => {
      signal.throwIfAborted();
      if (!current())
        throw new Error(
          "The draft changed while adding people. Review it and send again.",
        );
    };
    if (channel?.channelType === "dm")
      return addToDirectMessage(channel, missing, signal, changed);
    if (!channel || !canAddMembers(session, channel))
      return {
        references: missing.map((person) => person.pubkey),
        announce() {},
        release() {},
      };
    // Only a complete read tells a name is not the viewer's agent.
    if (!session.agentChoices.snapshot().complete) {
      await session.agentChoices.refresh().catch(() => {});
      signal.throwIfAborted();
    }
    const mine = ownAgents(session);
    const captured = chosenRef.current;
    const agentsJoining = missing.filter((person) =>
      joinsOnSend(person, mine, undoable),
    );
    const join = [
      ...agentsJoining,
      ...missing.filter(
        (person) =>
          !agentsJoining.includes(person) && captured.includes(person.pubkey),
      ),
    ];
    const references = missing
      .filter((person) => !join.includes(person))
      .map((person) => person.pubkey);
    if (!join.length) return { references, announce() {}, release() {} };
    changed();
    // Undo may only take back what this send granted: an agent someone else
    // added meanwhile is already a member and gets no toast.
    const roster = agentsJoining.length
      ? (await session.channelWrites.refreshMembership(channelId)).members
      : undefined;
    changed();
    const granted = agentsJoining.filter(
      (person) => !roster?.includes(person.pubkey),
    );
    // Requested together, so they go to the relay together.
    const results = await Promise.allSettled(
      join.map((person) =>
        session.memberAdditions.add(channelId, person.pubkey),
      ),
    );
    const failed = join.filter(
      (_, index) => results[index]?.status === "rejected",
    );
    // A requested addition (NIP-MA) waits for the channel's membership
    // authority: not added yet, and not a failure.
    const requested = join.filter((_, index) => {
      const result = results[index];
      return result?.status === "fulfilled" && result.value === "requested";
    });
    const added = granted.filter(
      (person) => !failed.includes(person) && !requested.includes(person),
    );
    const where = channelText({ ...channel, name: channelName });
    let announced = false;
    const announceAdded = (messageId: string, threadRootId: string) => {
      if (announced || !added.length) return;
      announced = true;
      announce(added, channel, { messageId, threadRootId });
    };
    // Nothing was sent: the agents that joined stay, without Undo.
    const release = () => {
      if (announced || !added.length) return;
      announced = true;
      notify(
        `Added ${added.map((person) => person.name).join(", ")} to ${where}`,
        "success",
      );
    };
    try {
      if (failed.length) {
        const reason = results.find((result) => result.status === "rejected");
        throw new Error(
          `Couldn't add ${failed.map((person) => person.name).join(", ")}: ${sentence(
            message(reason?.status === "rejected" ? reason.reason : undefined),
          )} Your draft is kept.`,
        );
      }
      changed();
    } catch (error) {
      release();
      throw error;
    }
    setChoice({ channelId, keys: none_ });
    return { references, announce: announceAdded, release };
  }

  /** A DM adds the agents switched on in place, together: the relay adds all
   * of them or none. Everyone else stays a reference. A failure keeps the
   * draft and its switches, so sending again retries. */
  async function addToDirectMessage(
    channel: ChannelSummary,
    missing: readonly MentionRecipient[],
    signal: AbortSignal,
    changed: () => void,
  ): Promise<OutsideDecision> {
    const captured = directMessageAddsAgents(session, channel, fixed)
      ? chosenRef.current
      : none_;
    const join = missing.filter((person) => captured.includes(person.pubkey));
    const references = missing
      .filter((person) => !join.includes(person))
      .map((person) => person.pubkey);
    if (!join.length) return { references, announce() {}, release() {} };
    changed();
    try {
      await addAgentsToDirectMessage(
        session,
        channelId,
        join.map((person) => person.pubkey),
        signal,
      );
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(
        `Couldn't add ${join.map((person) => person.name).join(", ")}: ${sentence(
          message(error),
        )} Your draft is kept.`,
      );
    }
    changed();
    setChoice({ channelId, keys: none_ });
    return { references, announce() {}, release() {} };
  }

  const place = dm ? "DM" : "channel";
  const strip = outside.length ? (
    <fieldset
      className={`${styles.strip} text-body-sm`}
      aria-label={dm ? "Agents outside this DM" : "People outside this channel"}
      data-outside-mentions=""
    >
      {outside.map((person) => {
        const on = canAdd && chosen.includes(person.pubkey);
        const control = `${id}-${person.pubkey}`;
        return (
          <div
            key={person.pubkey}
            className={styles.row}
            data-outside-person={person.pubkey}
            data-on={on || undefined}
          >
            <span className={styles.icon} aria-hidden="true">
              {on ? (
                dm || isPrivate ? (
                  <LockIcon size={16} />
                ) : (
                  <UsersPlusIcon size={16} />
                )
              ) : (
                <BellSlashIcon size={16} />
              )}
            </span>
            <span className={styles.text}>
              {on ? (
                <>
                  <strong>{person.name}</strong> will be added to this {place}{" "}
                  when you send.
                  {dm ? (
                    <span className={styles.warning}>
                      {" "}
                      It will see the DM's full history.
                    </span>
                  ) : isPrivate ? (
                    <span className={styles.warning}>
                      {" "}
                      This channel is private, so they'll see its full history.
                    </span>
                  ) : null}
                </>
              ) : canAdd ? (
                <>
                  <strong>{person.name}</strong> isn't in this {place} and won't
                  be notified.
                </>
              ) : (
                <>
                  <strong>{person.name}</strong> isn't in this {place} and won't
                  be notified. You can't add members here.
                </>
              )}
            </span>
            {canAdd ? (
              <span
                className={styles.toggle}
                onPointerDown={() => {
                  pointer.current = true;
                }}
              >
                <label htmlFor={control}>Add when I send</label>
                <Switch
                  id={control}
                  aria-label={`Add ${person.name} when I send`}
                  checked={on}
                  disabled={sending}
                  onKeyDown={refuseEnter}
                  onCheckedChange={(checked) => choose(person.pubkey, checked)}
                />
              </span>
            ) : null}
          </div>
        );
      })}
    </fieldset>
  ) : null;

  return {
    /** Outside keys the strip speaks for. */
    covered: outside.map((person) => person.pubkey),
    /** Outside people who stay references if sent now: their chips are muted. */
    muted: outside
      .filter((person) => !canAdd || !chosen.includes(person.pubkey))
      .map((person) => person.pubkey),
    prepare,
    strip,
    /** The draft was replaced (a saved or peer revision): its choices go. */
    reset() {
      setChoice({ channelId, keys: none_ });
    },
  };
}
