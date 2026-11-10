import {
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { FederatedIdentity, SessionSnapshot } from "./service";
import type { Membership } from "../communities/service";
import { communityDestination } from "../communities/destination";
import { serverName, useSignInCommunities } from "./community-servers";
import { Button } from "../../shared/design-system/ui/Button";
import { ToastNotice } from "../../shared/design-system/ui/Toast";
import type { CommunityRefusal } from "../relay/http-admission";
import { RecoveryAnnouncement, useRecovery } from "../relay/RecoveryNotice";
import type { RelayRecovery } from "../relay/recovery";

/** Native's rejection when the browser step outlasts its wait (`oauth_callback::TIMED_OUT`). */
export const SIGN_IN_TIMED_OUT = "Sign-in timed out. Try again.";

export function recoveryMessage(code: string) {
  if (code === "sign-in-timed-out") return SIGN_IN_TIMED_OUT;
  if (code === "storage-busy")
    return "Secure storage is busy. Close another Buzz instance and try again.";
  // A record native can't decode, or (on Linux) duplicate keyring items: no
  // sign-in can compare and replace it. Sign out of Buzz deletes a damaged
  // record without reading it, but not duplicates, so it isn't offered here.
  if (code === "storage-corrupt")
    return "Buzz can’t read its saved sign-in for this server, and signing in again may not replace it. If this keeps happening, contact support.";
  if (code.startsWith("storage-"))
    return "Sign-in could not access secure storage. Check your system’s credential permissions and try again.";
  if (code === "sign-in-canceled")
    return "Sign-in was canceled. Sign in when you’re ready.";
  if (code === "sign-in-link-unavailable")
    return "Couldn’t copy the sign-in link. Try again.";
  if (code === "reauthentication-required")
    return "Your sign-in has expired. Sign in again to continue.";
  // Device-bound sign-in: the key on this computer, not the network.
  if (code === "device-key-temporarily-unavailable")
    return "Buzz can’t use this computer’s secure key right now. Try again in a moment.";
  if (code === "device-key-unavailable")
    return "This computer’s secure key for your sign-in is missing or can’t be used. Sign in again.";
  if (code === "credential-mode-changed")
    return "Your saved sign-in doesn’t match how this server now signs you in. Sign in again.";
  if (code === "dpop-refused")
    return "The server didn’t accept this computer’s sign-in. Sign in again.";
  return "Sign-in did not finish. Try again.";
}

/** Why a saved sign-in could not be checked, when only this device can
 * fix it: secure storage or the clock did not answer (`Snapshot::unconfirmed`
 * in native). Requests wait and retry meanwhile, so the sidebar says this
 * while the community's recovery line shows. */
function savedSignInTrouble(state: SessionSnapshot | undefined) {
  if (state?.status !== "unavailable" || state.cleanup) return undefined;
  if (state.failure === "clock-unavailable")
    return "Buzz can’t read this computer’s clock. Check its date and time settings.";
  if (
    state.failure === "storage-busy" ||
    state.failure === "storage-unavailable" ||
    state.failure === "device-key-temporarily-unavailable"
  )
    return recoveryMessage(state.failure);
  return undefined;
}
/** `savedSignInTrouble` for a community's sign-in server, as it changes. */
export function useSavedSignInTrouble(identity: FederatedIdentity | undefined) {
  const state = useSyncExternalStore(
    identity?.subscribe ?? noSubscribe,
    identity?.snapshot ?? noSnapshot,
    identity?.snapshot ?? noSnapshot,
  );
  return savedSignInTrouble(state);
}
/** While connecting waits on a saved sign-in this device can't check, why. */
export function SavedSignInTrouble({
  identity,
}: {
  identity: FederatedIdentity | undefined;
}) {
  const trouble = useSavedSignInTrouble(identity);
  return trouble ? <p role="status">{trouble}</p> : null;
}
/** A connected community's recovery: its one announcement,
 * and what on this device keeps its saved sign-in from being checked when
 * that is why it retries. Only the person can fix that, so the recovery
 * line alone would say "Retrying automatically" for good. The announcement
 * says the cause; the visible text is not a second live region. */
export function CommunityRecoveryNotice({
  recovery,
  identity,
  className,
}: {
  recovery: RelayRecovery | undefined;
  identity: FederatedIdentity | undefined;
  className?: string | undefined;
}) {
  const { shown } = useRecovery(recovery);
  const trouble = useSavedSignInTrouble(identity);
  return (
    <>
      <RecoveryAnnouncement recovery={recovery} detail={trouble} />
      {shown && trouble && <p className={className}>{trouble}</p>}
    </>
  );
}

/** Issuer refusals native keeps for the session revision (`refused()` in
 * assertion.rs). An automatic retry repeats them; a person's Try again
 * (`askAgain`), a sign-in that installs a new session, or a restart asks the
 * issuer again. */
const ISSUER_REFUSALS = new Set([
  "adapter-refused",
  "fresh-authentication-required",
  "grant-refused",
  "invalid-assertion",
  "invalid-dpop-proof",
  "invalid-proof",
  "invalid-response",
  "response-too-large",
  "sign-in-again",
]);

const SIGN_IN_REQUIRED =
  /Federated sign-in is required|reauthentication-required|Federated authorization (changed|expired)/;

/** Whether `CommunitySignIn` explains this refusal with its own message. */
function explains(state: SessionSnapshot, error: string | undefined) {
  const refusal = error || state.failure || "";
  return (
    refusal === "clock-skew" ||
    /binding[-_]mismatch|authorization[-_]denied/.test(refusal) ||
    ISSUER_REFUSALS.has(refusal) ||
    (!!error &&
      SIGN_IN_REQUIRED.test(error) &&
      !!state.authority &&
      state.status !== "signed-in")
  );
}

const noSubscribe = () => () => {};
const noSnapshot = () => undefined;

/** True once `CommunitySignIn` has explained `error`, so the caller does
 * not also show the raw error. It stays true until `error` clears: a sign-in
 * that resolves the refusal publishes signed-in before its retry clears the
 * error, and the raw error must not mount as an alert in between. */
export function useExplainedRefusal(
  identity: FederatedIdentity | undefined,
  error: string | undefined,
) {
  const state = useSyncExternalStore(
    identity?.subscribe ?? noSubscribe,
    identity?.snapshot ?? noSnapshot,
    identity?.snapshot ?? noSnapshot,
  );
  const explained = useRef<string | undefined>(undefined);
  if (!error) explained.current = undefined;
  else if (state && explains(state, error)) explained.current = error;
  return !!error && explained.current === error;
}

/** Refusals the sign-in server may answer differently when asked again, for
 * example once an administrator fixes access or the identity link. */
export function issuerMayAnswerAgain(error: string | undefined) {
  return (
    !!error &&
    (ISSUER_REFUSALS.has(error) ||
      error === "clock-skew" ||
      /authorization[-_]denied|binding[-_]mismatch/.test(error))
  );
}

/** Explicit recovery from native protected-community admission; never automatic login. */
export function CommunitySignIn({
  identity,
  error,
  retry,
  relay,
  memberships = [],
  asksAgain = false,
}: {
  identity?: FederatedIdentity | undefined;
  error?: string | undefined;
  retry: () => void;
  /** The caller shows its own Try again that asks the issuer again
   * (`askAgain`), so an issuer refusal needn't wait for a restart. */
  asksAgain?: boolean | undefined;
  /** The refusing community, so a switch names the others it affects. */
  relay?: string | undefined;
  memberships?: readonly Membership[] | undefined;
}) {
  if (!identity) return null;
  return (
    <Action
      identity={identity}
      error={error}
      retry={retry}
      relay={relay}
      memberships={memberships}
      asksAgain={asksAgain}
    />
  );
}
/** A refusal whose response suggested this computer's clock is off keeps
 * its own explanation; this line only adds the likely cause. */
function ClockHint({
  state,
  error,
}: {
  state: SessionSnapshot;
  error?: string | undefined;
}) {
  const offset = state.clockOffset;
  const refusal = error || state.failure || "";
  if (!offset || !refusal || refusal === "clock-skew") return null;
  const minutes = Math.max(1, Math.round(Math.abs(offset) / 60));
  return (
    <p className="text-body-sm text-danger">
      Your computer’s clock looks about {minutes}{" "}
      {minutes === 1 ? "minute" : "minutes"} off, which can cause this. Check
      your date and time settings.
    </p>
  );
}
function Action(props: {
  identity: FederatedIdentity;
  error?: string | undefined;
  retry: () => void;
  relay?: string | undefined;
  memberships: readonly Membership[];
  asksAgain: boolean;
}) {
  const state = useSyncExternalStore(
    props.identity.subscribe,
    props.identity.snapshot,
    props.identity.snapshot,
  );
  return (
    <>
      <Explanation {...props} />
      <ClockHint state={state} error={props.error} />
    </>
  );
}
function Explanation({
  identity,
  error,
  retry,
  relay,
  memberships,
  asksAgain,
}: {
  identity: FederatedIdentity;
  error?: string | undefined;
  retry: () => void;
  relay?: string | undefined;
  memberships: readonly Membership[];
  asksAgain: boolean;
}) {
  const state = useSyncExternalStore(
    identity.subscribe,
    identity.snapshot,
    identity.snapshot,
  );
  // A switch outlives the signed-in state that offered it: sign-out ends
  // that state, so its progress and recovery are kept here.
  const [switching, setSwitching] = useState<Switching | null>(null);
  if (switching)
    return (
      <SwitchProgress
        identity={identity}
        state={state}
        switching={switching}
        onChange={setSwitching}
        retry={retry}
      />
    );
  if (!explains(state, error)) return null;
  const refusal = error || state.failure || "";
  const mismatch = /binding[-_]mismatch/.test(refusal);
  if (mismatch || /authorization[-_]denied/.test(refusal)) {
    // Without a server session to switch, only the refusal can be explained.
    if (state.status !== "signed-in" || !state.authority)
      return (
        <p role="alert" className="text-body-sm text-danger">
          {mismatch
            ? "This account is linked to a different Buzz identity. Keep this key until you have reviewed the identity link."
            : "Your account does not have access to this community. Contact its administrator."}
        </p>
      );
    return (
      <SwitchAccount
        state={state}
        authority={state.authority}
        mismatch={mismatch}
        affects={
          <SwitchAffects
            identity={identity}
            authority={state.authority}
            relay={relay}
            memberships={memberships}
          />
        }
        onSwitch={(authority) =>
          setSwitching(
            runSwitch(identity, authority, "sign-out", setSwitching, retry),
          )
        }
      />
    );
  }
  if (refusal === "clock-skew")
    return (
      <p role="alert" className="text-body-sm text-danger">
        Your computer’s date and time look wrong. Check them in System Settings,
        then try again.
      </p>
    );
  if (ISSUER_REFUSALS.has(refusal))
    return (
      <p role="alert" className="text-body-sm text-danger">
        Buzz couldn’t confirm your organization sign-in for this community.{" "}
        {asksAgain ? "Try again." : "Restart Buzz to try again."} If it keeps
        happening, contact your administrator.
      </p>
    );
  // What remains is a sign-in the community requires.
  if (!state.authority) return null;
  return (
    <>
      <p className="text-body-sm">
        This community requires {serverName(state.authority)} sign-in.
      </p>
      <SignInButton identity={identity} state={state} retry={retry} />
    </>
  );
}

/** Sign in (or cancel one in progress), then retry what was refused. Its
 * own failure, or the session's, shows beneath it. */
function SignInButton({
  identity,
  state,
  retry,
}: {
  identity: FederatedIdentity;
  state: SessionSnapshot;
  retry: () => void;
}) {
  const [failure, setFailure] = useState("");
  if (!state.authority) return null;
  const server = serverName(state.authority);
  return (
    <>
      <Button
        onClick={() => {
          setFailure("");
          const operation =
            state.status === "signing-in"
              ? identity.cancelSignIn()
              : identity.signIn().then((next) => {
                  if (next.status === "signed-in") retry();
                });
          void operation.catch((error: unknown) =>
            setFailure(
              error instanceof Error ? error.message : "Sign-in unavailable",
            ),
          );
        }}
      >
        {state.status === "signing-in"
          ? "Cancel sign-in"
          : `Sign in with ${server}`}
      </Button>
      {(failure || state.failure) && (
        <p role="alert" className="text-body-sm text-danger">
          {recoveryMessage(failure || state.failure || "")}
        </p>
      )}
    </>
  );
}

/** The other joined communities that rely on this server's account, which
 * a switch may change access to. Signing in again needs no such line: the
 * refused session is already dead, for them too. */
function SwitchAffects({
  identity,
  authority,
  relay,
  memberships,
}: {
  identity: FederatedIdentity;
  authority: Authority;
  relay: string | undefined;
  memberships: readonly Membership[];
}) {
  const self = relay && communityDestination(relay).url;
  const others = useSignInCommunities(
    identity,
    authority.communityHosts,
    memberships.filter(
      (membership) => communityDestination(membership.id).url !== self,
    ),
  );
  if (others.length === 0) return null;
  const names = new Intl.ListFormat(undefined, { type: "conjunction" }).format(
    others,
  );
  return (
    <p className="text-body-sm">
      {`${names} also ${others.length === 1 ? "uses" : "use"} this account. Switching may change your access there.`}
    </p>
  );
}

/** A community refused the signed-in account: sign out of its server only
 * and sign in again, then retry. Other servers' sessions are untouched. */
function SwitchAccount({
  state,
  authority,
  mismatch,
  affects,
  onSwitch,
}: {
  state: SessionSnapshot;
  authority: Authority;
  mismatch: boolean;
  affects: ReactNode;
  onSwitch: (authority: Authority) => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  const server = serverName(authority);
  const account = state.email ?? "your organization account";
  return (
    <>
      <p role="alert" className="text-body-sm text-danger">
        {mismatch
          ? `Your ${server} account (signed in as ${account}) is linked to a different Buzz identity. Keep this key until you have reviewed the link at ${new URL(authority.identityOrigin).host}, or switch to another ${server} account.`
          : `This community didn’t accept your ${server} account (signed in as ${account}).`}
      </p>
      {affects}
      <Button onClick={() => onSwitch(authority)}>Switch account</Button>
      {/* Closes the prompt; the session and the refusal stay as they are. */}
      <Button onClick={() => setDismissed(true)}>Not now</Button>
    </>
  );
}

type Authority = NonNullable<SessionSnapshot["authority"]>;
/** A switch on one server: the step it is on, and whether that step
 * finished without succeeding (with its recovery code, possibly empty). */
type Switching = Readonly<{
  authority: Authority;
  step: "sign-out" | "sign-in";
  failed: boolean;
  failure: string;
}>;

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Sign-in unavailable";

/** Runs the switch from `step`: signs out of this server only, then in
 * again. Sign-in starts only after a sign-out native finished, so a retry
 * never renews the old account; only a signed-in result retries admission.
 * Any other outcome, thrown or not, fails the step it happened in. */
function runSwitch(
  identity: FederatedIdentity,
  authority: Authority,
  step: Switching["step"],
  report: (next: Switching | null) => void,
  retry: () => void,
): Switching {
  const fail = (at: Switching["step"], failure: string) =>
    report({ authority, step: at, failed: true, failure });
  const signIn = () => {
    report({ authority, step: "sign-in", failed: false, failure: "" });
    void identity
      .signIn()
      .then((next) => {
        // Native ends a canceled sign-in signed out with no failure code.
        if (next.status !== "signed-in")
          return fail(
            "sign-in",
            next.failure ??
              (next.status === "signed-out" ? "sign-in-canceled" : ""),
          );
        report(null);
        retry();
      })
      .catch((error: unknown) => fail("sign-in", message(error)));
  };
  if (step === "sign-in") signIn();
  else
    void identity
      .signOut()
      .then((after) => {
        if (after.status === "unavailable" || after.status === "signed-in")
          return fail("sign-out", after.failure ?? "");
        signIn();
      })
      .catch((error: unknown) => fail("sign-out", message(error)));
  return { authority, step, failed: false, failure: "" };
}

function SwitchProgress({
  identity,
  state,
  switching: { authority, step, failed, failure },
  onChange,
  retry,
}: {
  identity: FederatedIdentity;
  state: SessionSnapshot;
  switching: Switching;
  onChange: (next: Switching | null) => void;
  retry: () => void;
}) {
  const server = serverName(authority);
  if (failed) {
    // Canceling is not a failure: the account is signed out, so offer Sign in.
    const canceled = failure === "sign-in-canceled";
    return (
      <>
        {canceled ? (
          <p role="status" className="text-body-sm">
            {recoveryMessage(failure)}
          </p>
        ) : (
          <p role="alert" className="text-body-sm text-danger">
            {`Couldn’t switch your ${server} account. ${recoveryMessage(failure)}`}
          </p>
        )}
        <Button
          onClick={() =>
            onChange(runSwitch(identity, authority, step, onChange, retry))
          }
        >
          {canceled ? "Sign in" : "Try again"}
        </Button>
      </>
    );
  }
  return (
    <>
      <p role="status" className="text-body-sm">
        {`Switching your ${server} account…`}
      </p>
      {state.status === "signing-in" && (
        <Button
          onClick={() =>
            void identity.cancelSignIn().catch((error: unknown) =>
              onChange({
                authority,
                step,
                failed: true,
                failure: message(error),
              }),
            )
          }
        >
          Cancel sign-in
        </Button>
      )}
    </>
  );
}

const noSubscription = () => () => {};
/** Sign in again's check of a saved sign-in, per community and session
 * (`useSavedSignInCheck`): while `pending`, and until a refusal newer than
 * `attempt` comes, Sign in again waits instead of signing out. */
type SavedSignInCheck = { pending: boolean; attempt: unknown };
const savedSignInChecks = new WeakMap<object, Map<string, SavedSignInCheck>>();
/** Where a notice without a sign-in server keeps its (never used) checks. */
const NO_SERVER = {};
/** A sign-in refusal while Buzz still holds a saved sign-in can come from a
 * request Buzz sent without it, as when the sign-in server was briefly out of
 * reach. The first Sign in again for that community and session asks the
 * server once more and retries, without the browser: the server still decides,
 * and a session that ended is signed out. Sign in again then waits: only a
 * refusal that came after the retry (a new `attempt`) signs out and opens the
 * browser, so a second click can't revoke a session the retry may restore. */
function useSavedSignInCheck(
  identity: FederatedIdentity | undefined,
  revision: string,
  relay: string | undefined,
  attempt: unknown,
  retry: () => void,
) {
  const [, changed] = useReducer((count: number) => count + 1, 0);
  const key = `${relay ?? ""} ${revision}`;
  const checks = savedSignInChecks.get(identity ?? NO_SERVER) ?? new Map();
  savedSignInChecks.set(identity ?? NO_SERVER, checks);
  const check = checks.get(key);
  return {
    /** The check is under way, or its retry has had no answer yet. */
    waiting: !!check && (check.pending || check.attempt === attempt),
    /** True when there was nothing left to check: sign out and in. */
    run() {
      if (check) return !check.pending && check.attempt !== attempt;
      const started: SavedSignInCheck = { pending: true, attempt };
      checks.set(key, started);
      changed();
      void Promise.resolve(relay ? identity?.askAgain?.(relay) : undefined)
        .catch(() => {})
        .then(() => {
          started.pending = false;
          changed();
          retry();
        });
      return false;
    },
  };
}
const NO_ACCESS = "You don’t have access to this community";
const SIGN_IN = "Sign in to open this community";
/** What a page that the refusal left empty says; its notice says what fixes it. */
export const communityRefusalTitle = (refusal?: CommunityRefusal) =>
  refusal === "sign-in" ? SIGN_IN : NO_ACCESS;

/** The one report of a community's refusal, in the toast stack on every page.
 * The relay's reason and this device's sign-in for the community decide what
 * it offers; Check again only where someone else (an admin) can fix it. */
export function CommunityRefusalNotice({
  refusal,
  identity,
  retry,
  relay,
  memberships = [],
  attempt,
}: {
  refusal: CommunityRefusal;
  /** The sign-in session of the refusing community's own server. */
  identity?: FederatedIdentity | undefined;
  retry: () => void;
  relay?: string | undefined;
  memberships?: readonly Membership[] | undefined;
  /** The connection attempt that was refused; a new one is a fresh
   * refusal. Without it, each notice that appears is one. */
  attempt?: unknown;
}) {
  const state = useSyncExternalStore(
    identity?.subscribe ?? noSubscription,
    () => identity?.snapshot(),
    () => identity?.snapshot(),
  );
  // As in `Action`: sign-out ends the state that offered the switch.
  const [switching, setSwitching] = useState<Switching | null>(null);
  const shown = useRef({}).current;
  const check = useSavedSignInCheck(
    identity,
    state?.revision ?? "",
    relay,
    attempt ?? shown,
    retry,
  );
  const authority = state?.authority;
  const checkAgain = <Button onClick={retry}>Check again</Button>;
  if (!identity || !state || !authority)
    return refusal === "sign-in" ? (
      <ToastNotice
        title="This community needs a sign-in Buzz doesn’t support yet"
        description="Ask the community’s admin which Buzz version or server to use."
      />
    ) : (
      <ToastNotice
        title={NO_ACCESS}
        description="Ask the community’s admin to add you."
      >
        {checkAgain}
      </ToastNotice>
    );
  const server = serverName(authority);
  const signedIn = state.status === "signed-in";
  // A switch signs out first, so its progress and recovery come before the
  // signed-out answer.
  if (refusal === "access" && !signedIn && !switching)
    return (
      <ToastNotice
        title={NO_ACCESS}
        description="Ask the community’s admin to add you."
      >
        {checkAgain}
      </ToastNotice>
    );
  // Signing in again where Buzz still holds the refused session, or as
  // another account, both sign out of this server first.
  const action = switching ? (
    <SwitchProgress
      identity={identity}
      state={state}
      switching={switching}
      onChange={setSwitching}
      retry={retry}
    />
  ) : refusal === "sign-in" && !signedIn ? (
    <SignInButton identity={identity} state={state} retry={retry} />
  ) : (
    <>
      {refusal === "access" && (
        <SwitchAffects
          identity={identity}
          authority={authority}
          relay={relay}
          memberships={memberships}
        />
      )}
      <Button
        disabled={refusal === "sign-in" && check.waiting}
        onClick={() => {
          if (refusal === "sign-in" && !check.run()) return;
          setSwitching(
            runSwitch(identity, authority, "sign-out", setSwitching, retry),
          );
        }}
      >
        {refusal !== "sign-in"
          ? "Switch account"
          : check.waiting
            ? "Checking your sign-in…"
            : "Sign in again"}
      </Button>
      {refusal === "access" && checkAgain}
    </>
  );
  return refusal === "sign-in" ? (
    <ToastNotice
      title={SIGN_IN}
      description={`This community needs your ${server} sign-in.`}
    >
      {action}
    </ToastNotice>
  ) : (
    <ToastNotice
      title={NO_ACCESS}
      description={`This community didn’t accept ${state.email ?? `your ${server} account`}.`}
    >
      {action}
    </ToastNotice>
  );
}
