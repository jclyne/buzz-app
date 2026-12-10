// Owner actions on an agent that every surface showing it offers: the
// Agents Build view and the profile panel.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TrashIcon } from "../../shared/design-system/icons";
import { Button } from "../../shared/design-system/ui/Button";
import { Dialog } from "../../shared/design-system/ui/Dialog";
import { PreferenceRow } from "../../shared/design-system/ui/PreferenceRow";
import type { Agent, Agents } from "./service";

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const hostOf = (origin: string) => origin.replace(/^https:\/\//, "");

/** Whether the agent shown here is also in another of the owner's
 * communities that it isn't leaving, so it can be removed from this one
 * alone, or again after a Remove that didn't finish. */
export const inSeveral = (agents: Agents, agent: Agent) =>
  agent.place === "here" &&
  agents
    .memberships(agent.pubkey)
    .some((membership) => membership.key !== agent.key && !membership.deleting);

/** Whether Delete is offered: `allowed`, `pending` while the provider is
 * still being asked, which holds Delete unavailable so a click can't start a
 * Delete it would refuse, or `denied` when it says the owner can't. Where
 * nothing is asked, as for a provider that can't say, it is `allowed`. */
export type Deletion = "pending" | "allowed" | "denied";
export function useDeletion(agents: Agents, agent: Agent): Deletion {
  const asked = !!agents.deletion?.(agent.key);
  const [epoch, setEpoch] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; allowed: boolean }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: epoch asks again after the account changed.
  useEffect(() => {
    const check = agents.deletion?.(agent.key);
    if (!check) return;
    const controller = new AbortController();
    // Another account answers for itself: wait for it.
    const stop = check.watch((allowed) => {
      // A new answer for this agent applies as it is; only another account
      // needs asking again.
      if (allowed !== undefined) {
        setAnswer({ key: agent.key, allowed });
        return;
      }
      setAnswer(undefined);
      setEpoch((count) => count + 1);
    });
    void check.ask(controller.signal).then(
      (allowed) => {
        if (!controller.signal.aborted) setAnswer({ key: agent.key, allowed });
      },
      () => {},
    );
    return () => {
      controller.abort();
      stop();
    };
  }, [agents, agent.key, asked, epoch]);
  if (!asked) return "allowed";
  if (answer?.key !== agent.key) return "pending";
  return answer.allowed ? "allowed" : "denied";
}

/** One field list for every surface explaining shared settings. */
export const sharedAgentSettings =
  "Name, type and settings, including instructions, model and workspace, are shared across communities.";

/** What adding the same agent to another community shares and what it keeps
 * there, as every place that adds one says it. */
export const sameAgent = (many = false) =>
  many
    ? `${sharedAgentSettings} A change to them applies in every community. Their pictures and what they pay attention to are their own in each. Memory is kept per community, so anything they saved here before comes back, and so do their conversations here.`
    : `${sharedAgentSettings} A change to them applies in every community. Its picture and what it pays attention to are its own in each. Memory is kept per community, so anything it saved here before comes back, and so do its conversations here.`;

/** Delete, after a confirmation that says what it does. One that cannot
 * finish keeps the dialog open with what is left; the agent stays listed.
 * A community Delete cannot reach can then be given up on. */
export function AgentDelete({
  agents,
  agent,
  onRemoved,
  trigger,
}: {
  agents: Agents;
  agent: Agent;
  onRemoved(): void;
  /** Draws Delete's trigger. `deletion` says whether it may be used: a
   * `pending` or `denied` one must not open. */
  trigger?: (open: () => void, deletion: Deletion) => ReactNode;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  // Removing it from Buzz without its provider.
  const [dropping, setDropping] = useState(false);
  const busy = removing || dropping;
  const [error, setError] = useState("");
  const alert = error || agent.strandedError;
  const deletion = useDeletion(agents, agent);
  // Forgot where it couldn't reach, so Delete is what is left to press.
  const [forgot, setForgot] = useState(false);
  const memberships =
    agent.place === "here" ? agents.memberships(agent.pubkey) : [];
  const several = memberships.length > 1;
  // Only a Delete that started can be given up on where it can't reach.
  const unreachable = memberships.filter(
    (membership) => membership.deleting && !membership.connected,
  );
  const remove = async () => {
    // Only for the account the provider has just allowed.
    if (deletion !== "allowed") return;
    setRemoving(true);
    setError("");
    setForgot(false);
    try {
      await agents.remove(agent.key);
      setConfirming(false);
      onRemoved();
    } catch (reason) {
      setError(message(reason));
      setRemoving(false);
    }
  };
  const removeFromBuzz = async () => {
    setDropping(true);
    setError("");
    try {
      await agents.removeFromBuzz(agent.key);
      setConfirming(false);
      onRemoved();
    } catch (reason) {
      setError(message(reason));
      setDropping(false);
    }
  };
  const forget = async (key: string) => {
    setRemoving(true);
    setError("");
    try {
      await agents.forget(key);
      if (agents.memberships(agent.pubkey).length) {
        setForgot(true);
        setRemoving(false);
      } else {
        setConfirming(false);
        onRemoved();
      }
    } catch (reason) {
      setError(message(reason));
      setRemoving(false);
    }
  };
  const open = () => {
    if (deletion === "allowed") setConfirming(true);
  };
  // An account change or a refusal ends a confirmation already open, unless
  // its Delete has started.
  useEffect(() => {
    if (deletion !== "allowed" && !busy) setConfirming(false);
  }, [deletion, busy]);
  if (!trigger && deletion === "denied") return null;
  return (
    <>
      {trigger ? (
        trigger(open, deletion)
      ) : (
        <Button
          size="compact"
          variant="ghost"
          disabled={deletion === "pending"}
          onClick={open}
        >
          <TrashIcon size={14} aria-hidden="true" /> Delete agent
        </Button>
      )}
      <Dialog
        size="compact"
        open={confirming}
        initialFocus={cancel}
        onOpenChange={(open) => {
          setConfirming(open);
          if (!open) setError("");
        }}
        title={`Delete ${agent.name}?`}
        description={
          agent.place === "hosted"
            ? `Permanently deletes ${agent.name} and removes it from all channels. This can't be undone.`
            : several
              ? `Stops ${agent.name}, removes it from every community below and all their channels, and deletes it from this device. This can't be undone.`
              : `Stops ${agent.name}, removes it from all channels, and deletes it from this device. This can't be undone.`
        }
        preventClose={busy}
        actions={
          <>
            <Button
              ref={cancel}
              onClick={() => {
                setConfirming(false);
                setError("");
              }}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={removing}
              disabled={dropping || deletion !== "allowed"}
              onClick={() => void remove()}
            >
              Delete
            </Button>
          </>
        }
      >
        {several || alert || unreachable.length || forgot ? (
          <div className="flex flex-col gap-3">
            {several && (
              <ul
                aria-label="Its communities"
                className="m-0 flex list-none flex-col gap-1 p-0"
              >
                {memberships.map((membership) => (
                  <li
                    key={membership.key}
                    className="flex items-center justify-between gap-2 text-body-sm"
                  >
                    <span className="truncate">
                      {hostOf(membership.origin)}
                      {!membership.connected && (
                        <span className="text-secondary"> · Not connected</span>
                      )}
                    </span>
                    {unreachable.includes(membership) && (
                      <Button
                        size="compact"
                        variant="outline"
                        aria-label={`Forget it in ${hostOf(membership.origin)}`}
                        disabled={busy}
                        onClick={() => void forget(membership.key)}
                      >
                        Forget
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {alert ? (
              <p role="alert" className="m-0 text-body-sm text-danger">
                {alert}
              </p>
            ) : null}
            {agent.strandedError && (
              <>
                <p className="m-0 text-body-sm text-secondary">
                  Remove from Buzz anyway removes it from this community and
                  this app without deleting it remotely.
                </p>
                <div>
                  <Button
                    size="compact"
                    variant="destructive"
                    loading={dropping}
                    disabled={removing}
                    onClick={() => void removeFromBuzz()}
                  >
                    Remove from Buzz anyway
                  </Button>
                </div>
              </>
            )}
            {unreachable.length > 0 && (
              <p className="m-0 text-body-sm text-secondary">
                Forget removes it from this device without updating that
                community, so it may still appear in channels there.
              </p>
            )}
            {forgot &&
              !unreachable.length &&
              // A Delete marks every membership; a Remove only its own.
              memberships.every((membership) => membership.deleting) && (
                <p className="m-0 text-body-sm text-secondary">
                  Try deleting again to finish.
                </p>
              )}
            {!several && unreachable[0] && (
              <div>
                <Button
                  size="compact"
                  // Its last key goes with it.
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void forget(unreachable[0]?.key ?? "")}
                >
                  Forget it
                </Button>
              </div>
            )}
          </div>
        ) : null}
      </Dialog>
    </>
  );
}

/** Takes the agent out of the community shown, after a confirmation, and
 * keeps it in its others. Offer it only while it is in another: see
 * `inSeveral`. */
export function AgentRemoveHere({
  agents,
  agent,
  onRemoved,
  trigger,
}: {
  agents: Agents;
  agent: Agent;
  onRemoved(): void;
  trigger: (open: () => void) => ReactNode;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const place = agent.relay.replace(/^wss:\/\//, "");
  const leave = async () => {
    setRemoving(true);
    setError("");
    try {
      await agents.leave(agent.key);
      setConfirming(false);
      onRemoved();
    } catch (reason) {
      setError(message(reason));
      setRemoving(false);
    }
  };
  return (
    <>
      {trigger(() => setConfirming(true))}
      <Dialog
        size="compact"
        open={confirming}
        initialFocus={cancel}
        onOpenChange={setConfirming}
        title={`Remove ${agent.name} from ${place}?`}
        description="It stops here, leaves this community's channels and is archived here. It stays in your other communities with the same name, type and settings. Add it here again and its memory and conversations here come back, but what it paid attention to here doesn't."
        preventClose={removing}
        actions={
          <>
            <Button
              ref={cancel}
              onClick={() => setConfirming(false)}
              disabled={removing}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={removing}
              onClick={() => void leave()}
            >
              Remove
            </Button>
          </>
        }
      >
        {error ? (
          <p role="alert" className="m-0 text-body-sm text-danger">
            {error}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}

/** Checks again, for an imported agent, that it is not archived in its
 * community, which import could not confirm. */
export function AgentArchiveRetry({
  agents,
  agent,
}: {
  agents: Pick<Agents, "unarchive">;
  agent: Agent;
}) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState("");
  if (!agent.archiveUnchecked && !result) return null;
  const retry = async () => {
    setChecking(true);
    setResult("");
    try {
      setResult((await agents.unarchive(agent.key)) ?? "");
    } catch (reason) {
      setResult(`Couldn't check whether it's archived: ${message(reason)}`);
    } finally {
      setChecking(false);
    }
  };
  return (
    <PreferenceRow
      title="Archive state"
      subtitle={
        result ||
        "Not checked since import, so it may be hidden from member lists and mentions."
      }
      trailing={
        agent.archiveUnchecked ? (
          <Button
            size="compact"
            loading={checking}
            onClick={() => void retry()}
          >
            Retry
          </Button>
        ) : undefined
      }
    />
  );
}
