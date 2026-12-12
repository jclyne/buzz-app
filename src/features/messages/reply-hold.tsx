import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  type ReactNode,
} from "react";
import { clearView, readView, writeView } from "../../shared/view-state";
import type { RelaySession } from "../relay/session";
import type { ComposerRecipientSet } from "../conversation/contracts";
import { followUpQueue } from "./follow-up-queue";
import {
  composerSchema,
  projectComposerDocument,
  readComposerDocument,
} from "./composer-document";
import {
  MAX_DRAFT_GIFS,
  mentionDraft,
  type MentionDraft,
} from "./mention-draft";

type ReplyHold = {
  /** Nothing under the workspace sends while its page confirms the target. */
  held: boolean;
  /** Where the main composer keeps text typed while held. */
  draftKey?: string | undefined;
  /** Identifies a release. While set, the confirmed target's main composer takes
   * the held text when it mounts, however late its conversation loads. */
  release?: number | undefined;
  /** The workspace's `composerDefault`, for its main composer only. */
  composerDefault?: string | ComposerRecipientSet | undefined;
};

type Draft = Omit<ReplyHold, "held">;
const none: Draft = {};
const ReplyHoldContext = createContext<ReplyHold>({ held: false });
const WorkspaceDraft = createContext<Draft>(none);
// The draft the workspace's main reader offers to its own composer.
const MainDraft = createContext<Draft>(none);
// The draft a reader claimed, for the one composer it marks as its own.
const ClaimedDraft = createContext<Draft>(none);

export function useReplyHold() {
  return useContext(ReplyHoldContext);
}

type Visit = { held: boolean; release?: { visit: string; count: number } };
// A page often renders the release with a new workspace tree, so the hold
// and its release outlive the components that show them.
const workspaces = new Map<string, Visit>();
// Each release is a new token, so a composer that carried an earlier release
// of the same workspace still carries the next one.
let releases = 0;

/** Holds a workspace's replies. Text typed while held belongs to this
 * workspace `id`, not to the target it shows, until a release confirms one. */
export function ReplyHold({
  id,
  held,
  target,
  session,
  channelId,
  composerDefault,
  children,
}: {
  id: string;
  held: boolean;
  /** Who the main composer starts addressed to; see ConversationWorkspaceProps. */
  composerDefault?: string | ComposerRecipientSet | undefined;
  /** Identifies the target shown; a release confirms only this one. */
  target: string;
  /** The target's chat, whose queued messages wait while held. */
  session: RelaySession;
  channelId: string;
  children: ReactNode;
}) {
  const visit = `${id}\n${target}`;
  const last = workspaces.get(id);
  let release = last?.release;
  if (last && held !== last.held)
    release = held ? undefined : { visit, count: ++releases };
  // A later move was never confirmed.
  else if (release && release.visit !== visit) release = undefined;
  if (!held && !release) workspaces.delete(id);
  else if (held !== last?.held || release !== last?.release)
    workspaces.set(id, { held, ...(release ? { release } : {}) });
  // Queued messages wait for the workspace, not for a composer it shows, so
  // the hold lasts while a reader swaps one composer for another.
  useLayoutEffect(() => {
    if (held) return followUpQueue(session).hold(channelId);
  }, [held, session, channelId]);
  // Every message row reads the hold, so its value changes only with it.
  const hold = useMemo(() => ({ held }), [held]);
  const count = release?.count;
  const draft = useMemo(
    () => ({ draftKey: `reply-hold:${id}`, release: count, composerDefault }),
    [id, count, composerDefault],
  );
  return (
    <ReplyHoldContext value={hold}>
      <WorkspaceDraft value={draft}>{children}</WorkspaceDraft>
    </ReplyHoldContext>
  );
}

/** Ends a release once the target's composer has nothing left to take, so a
 * later visit shows the target's draft without confirming it again. */
export function endRelease(count: number) {
  for (const [id, visit] of workspaces)
    if (!visit.held && visit.release?.count === count) workspaces.delete(id);
}

/** Passes the hold, and no held draft, to what a composer renders. `active`
 * keeps a released composer held for the commit that moves its text. */
export function StillHeld({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  const held = useReplyHold().held || active;
  const value = useMemo(() => ({ held }), [held]);
  return <ReplyHoldContext value={value}>{children}</ReplyHoldContext>;
}

/** Marks the workspace's main reader. Only the one composer it marks keeps
 * held text; anything else it shows keeps its own draft. */
export function HeldReplies({ children }: { children: ReactNode }) {
  return <MainDraft value={useContext(WorkspaceDraft)}>{children}</MainDraft>;
}

/** Takes a reader's offered draft for its own composer and offers nothing to
 * the readers it shows. */
export function ClaimMainDraft({ children }: { children: ReactNode }) {
  const draft = useContext(MainDraft);
  return (
    <MainDraft value={none}>
      <ClaimedDraft value={draft}>{children}</ClaimedDraft>
    </MainDraft>
  );
}

/** Offers the claimed draft to a reader that this one shows in its place. */
export function PassMainDraft({ children }: { children: ReactNode }) {
  const draft = useContext(ClaimedDraft);
  return (
    <ClaimedDraft value={none}>
      <MainDraft value={draft}>{children}</MainDraft>
    </ClaimedDraft>
  );
}

/** The reader's own composer. Until `known` shows it is the target's composer,
 * a released workspace keeps it held and its text in the held slot. */
export function MainComposer({
  known = true,
  children,
}: {
  known?: boolean;
  children: ReactNode;
}) {
  const { held } = useReplyHold();
  const draft = useContext(ClaimedDraft);
  const waiting = !known && draft.release !== undefined;
  const value = useMemo(
    () =>
      waiting
        ? {
            held: true,
            draftKey: draft.draftKey,
            composerDefault: draft.composerDefault,
          }
        : { held, ...draft },
    [waiting, held, draft],
  );
  return (
    <ClaimedDraft value={none}>
      <ReplyHoldContext value={value}>{children}</ReplyHoldContext>
    </ClaimedDraft>
  );
}

const untouched = (draft: MentionDraft) =>
  !draft.text.trim() &&
  !draft.recipients.length &&
  !draft.chatCards?.length &&
  !draft.gifs?.length &&
  !draft.forward;

/** Moves held text into the confirmed target's draft. A saved draft keeps its
 * content and formatting, and the held text follows it after an empty line.
 * The held text is removed only after the draft has it, so a repeated call
 * adds nothing and a failed write loses nothing. Returns whether the held
 * slot no longer needs a carry. */
export function carryHeldDraft(scope: string, from: string, to: string) {
  const stored = readView<unknown>(scope, from, null);
  if (stored === null) return true;
  const held = mentionDraft(stored);
  if (!untouched(held)) {
    const saved = mentionDraft(readView<unknown>(scope, to, ""));
    if (!writeView(scope, to, untouched(saved) ? stored : append(saved, held)))
      return false;
  }
  try {
    clearView(scope, from);
  } catch {
    // Storage that cannot clear keeps the held text; the draft already has it.
  }
  return true;
}

function append(saved: MentionDraft, held: MentionDraft): MentionDraft {
  const first = readComposerDocument(saved, saved.recipients);
  const second = readComposerDocument(held, held.recipients);
  const doc = composerSchema.nodes.doc.create(
    null,
    first.content
      .addToEnd(composerSchema.nodes.paragraph.create())
      .append(second.content),
  );
  const { pending: _pending, ...draft } = projectComposerDocument(doc).draft;
  const chatCards = [
    ...new Set([...(saved.chatCards ?? []), ...(held.chatCards ?? [])]),
  ];
  const gifs = [...(saved.gifs ?? []), ...(held.gifs ?? [])].slice(
    0,
    MAX_DRAFT_GIFS,
  );
  const forward = saved.forward ?? held.forward;
  return {
    ...draft,
    ...(chatCards.length ? { chatCards } : {}),
    ...(gifs.length ? { gifs } : {}),
    ...(forward ? { forward } : {}),
  };
}
