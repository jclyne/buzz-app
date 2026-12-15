import { forwardReference, type ForwardReference } from "./forward-clipboard";
import {
  clearView,
  readView,
  viewRevision,
  writeView,
} from "../../shared/view-state";
import {
  isUploadedAttachment,
  type UploadedAttachment,
} from "../relay/attachments";
import type { MentionPicks } from "../relay/messages";
import type { ComposerToken } from "./composer-token";
import { messageTokenTags, tokensTextDigest } from "./message-tokens";

export type FollowUpMessage = {
  channelId: string;
  forward?: ForwardReference;
  text: string;
  recipients: readonly string[];
  explicitRecipientIds?: readonly string[];
  attachments: readonly UploadedAttachment[];
  references: readonly string[];
  picks: MentionPicks;
  /** The message's chips; publication signs them. */
  tokens?: readonly ComposerToken[];
};
export type SavedFollowUp = FollowUpMessage & {
  id: string;
  createdAt: number;
  sending?: true;
  /** Recovered from an interrupted send: only its own Send publishes it.
   * Saved with `sending: true`, so builds that predate this field still
   * refuse to publish it; this build reads it as held, not sending.
   * "sending" while its own Send runs, so a failed Send keeps the hold. */
  held?: true | "sending";
};
export type FollowUpHandoff = {
  id: string;
  message?: string;
  recipients: readonly string[];
  complete?: true;
  owner?: string;
  /** Written by builds that mark each row they may still deliver, so
   * Recover needs no handoff owner check for it. */
  marked?: true;
};
/** The fingerprint of the text a queued message's chips were saved with. An
 * older build edits the text and keeps the other fields, so a fingerprint
 * that no longer matches means the chips may not be in the text any more. */
const TOKENS_TEXT = "tokensText";
type StoredFollowUp = SavedFollowUp & { [TOKENS_TEXT]?: unknown };
/** The saved message with the chips its text still vouches for. */
function bound(value: StoredFollowUp): SavedFollowUp {
  const { [TOKENS_TEXT]: digest, ...saved } = value;
  // A message an older build saved has no fingerprint and keeps its chips.
  if (digest === undefined || digest === tokensTextDigest(saved.text))
    return saved;
  const { tokens: _dropped, ...rest } = saved;
  return rest;
}
const prefix = "follow-up:";
export const followUpRecovery = (id: string) => ({
  key: prefix + id,
  value: id,
});

/** Separate view records avoid overwriting another conversation/window's queue. */
export function followUpStorage(scope: string) {
  const key = (id: string) => prefix + id;
  let owner: Promise<string> | undefined;
  return {
    owner() {
      if (!navigator.locks) throw new Error("Window ownership is unavailable.");
      owner ??= new Promise<string>((resolve, reject) => {
        const name = `buzz-follow-up-window:${crypto.randomUUID()}`;
        void navigator.locks
          .request(name, () => {
            resolve(name);
            // The browser releases this liveness lock when the document closes.
            return new Promise<void>(() => {});
          })
          .catch(reject);
      });
      return owner;
    },
    async isLive(handoff: FollowUpHandoff) {
      // Older markers have no owner evidence; explicit dismissal still retires them.
      if (!handoff.owner || !navigator.locks?.query) return true;
      return (
        (await navigator.locks.query()).held?.some(
          (lock) => lock.name === handoff.owner,
        ) ?? true
      );
    },
    retire(channelId: string) {
      clearView(scope, `follow-up-handoff:${channelId}`);
    },
    load(): SavedFollowUp[] {
      const records: SavedFollowUp[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const storageKey = localStorage.key(i);
        if (!storageKey?.startsWith("buzz-view.v1:")) continue;
        let pair: unknown;
        try {
          pair = JSON.parse(storageKey.slice("buzz-view.v1:".length));
        } catch {
          continue;
        }
        if (
          !Array.isArray(pair) ||
          pair[0] !== scope ||
          typeof pair[1] !== "string" ||
          !pair[1].startsWith(prefix)
        )
          continue;
        const value = readView<unknown>(scope, pair[1], null);
        if (!valid(value) || pair[1] !== key(value.id))
          throw new Error(
            "A saved queued message could not be read. Its saved copy has been kept.",
          );
        records.push(bound(value.held === true ? notSending(value) : value));
      }
      return records.sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      );
    },
    has(id: string) {
      const revision = viewRevision(scope, key(id));
      if (revision === undefined)
        throw new Error("Queued message storage is unavailable. Try again.");
      return revision !== null;
    },
    sending(id: string, sending: boolean) {
      const saved = readView<unknown>(scope, key(id), null);
      if (!valid(saved))
        throw new Error("The saved queued message is unavailable.");
      // A held row keeps its saved mark, and its hold if the send fails.
      const held = saved.held ? (sending ? "sending" : true) : undefined;
      const next = { ...saved, sending: sending || !!held || undefined, held };
      if (!writeView(scope, key(id), next))
        throw new Error("Could not save queued message delivery. Try again.");
    },
    /** Holds an interrupted send for its own Send, in one write. */
    hold(id: string) {
      const saved = readView<unknown>(scope, key(id), null);
      if (!valid(saved))
        throw new Error("The saved queued message is unavailable.");
      if (!writeView(scope, key(id), { ...saved, sending: true, held: true }))
        throw new Error("Could not save queued message delivery. Try again.");
    },
    isSending(id: string) {
      const saved = readView<SavedFollowUp | null>(scope, key(id), null);
      return saved?.sending === true && saved.held !== true;
    },
    save(value: SavedFollowUp) {
      const held =
        value.held === true ? { ...value, sending: true as const } : value;
      const stored: StoredFollowUp = held.tokens?.length
        ? { ...held, [TOKENS_TEXT]: tokensTextDigest(held.text) }
        : held;
      if (!writeView(scope, key(value.id), stored))
        throw new Error(
          "Could not save the queued message. Your draft has been kept.",
        );
    },
    remove(id: string) {
      clearView(scope, key(id));
    },
    handoff(channelId: string): FollowUpHandoff | null {
      const name = `follow-up-handoff:${channelId}`;
      const revision = viewRevision(scope, name);
      if (revision === null) return null;
      const value = readView<unknown>(scope, name, null);
      if (
        revision === undefined ||
        !value ||
        typeof value !== "object" ||
        typeof (value as FollowUpHandoff).id !== "string" ||
        !strings((value as FollowUpHandoff).recipients) ||
        ((value as FollowUpHandoff).message !== undefined &&
          typeof (value as FollowUpHandoff).message !== "string") ||
        ((value as FollowUpHandoff).owner !== undefined &&
          typeof (value as FollowUpHandoff).owner !== "string") ||
        ((value as FollowUpHandoff).complete !== undefined &&
          (value as FollowUpHandoff).complete !== true) ||
        ((value as FollowUpHandoff).marked !== undefined &&
          (value as FollowUpHandoff).marked !== true)
      )
        throw new Error("Queued message ordering is unavailable. Try again.");
      return value as FollowUpHandoff;
    },
    claim(channelId: string, handoff: FollowUpHandoff) {
      if (!writeView(scope, `follow-up-handoff:${channelId}`, handoff))
        throw new Error("Could not save queued message ordering. Try again.");
    },
    async lockChat<T>(channelId: string, run: () => Promise<T>) {
      if (!navigator.locks)
        throw new Error(
          "This browser cannot safely send saved queued messages.",
        );
      return navigator.locks.request(
        `buzz-follow-up-chat:${scope}:${channelId}`,
        run,
      );
    },
    async tryLock(id: string, run: () => void | Promise<void>) {
      if (!navigator.locks) return;
      await navigator.locks.request(
        `buzz-follow-up:${scope}:${id}`,
        { ifAvailable: true },
        (lock) => {
          if (lock) return run();
        },
      );
    },
    async lock<T>(id: string, run: () => Promise<T>) {
      if (!navigator.locks)
        throw new Error(
          "This browser cannot safely send saved queued messages. Use a current browser.",
        );
      return navigator.locks.request(`buzz-follow-up:${scope}:${id}`, run);
    },
  };
}

function notSending({ sending: _, ...value }: SavedFollowUp): SavedFollowUp {
  return value;
}
function strings(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}
function valid(value: unknown): value is SavedFollowUp {
  if (!value || typeof value !== "object") return false;
  const v = value as SavedFollowUp;
  // Malformed chips stay in storage; this build cannot send them.
  try {
    if (v.tokens !== undefined) {
      if (!Array.isArray(v.tokens)) return false;
      messageTokenTags(v.tokens);
    }
  } catch {
    return false;
  }
  return (
    typeof v.id === "string" &&
    typeof v.channelId === "string" &&
    typeof v.text === "string" &&
    (v.forward === undefined || !!forwardReference(v.forward)) &&
    (v.sending === undefined || v.sending === true) &&
    (v.held === undefined || v.held === true || v.held === "sending") &&
    Number.isFinite(v.createdAt) &&
    strings(v.recipients) &&
    (v.explicitRecipientIds === undefined ||
      (strings(v.explicitRecipientIds) &&
        v.explicitRecipientIds.length <= 32 &&
        v.explicitRecipientIds.every((id) => v.recipients.includes(id)))) &&
    strings(v.references) &&
    Array.isArray(v.attachments) &&
    v.attachments.every(isUploadedAttachment) &&
    !!v.picks &&
    typeof v.picks === "object" &&
    !Array.isArray(v.picks) &&
    Object.values(v.picks).every(
      (pick) =>
        pick &&
        (pick.model === undefined || typeof pick.model === "string") &&
        (pick.effort === undefined || typeof pick.effort === "string"),
    )
  );
}
