/**
 * Shadow comparison between NIP-RS local unread state and the relay's
 * `/buzz/v1` activity rows. Outputs counts only (no conversation or message
 * identifiers) to the plugin-facing report, debounced with a 2 s max wait on
 * store/base changes, counting a mismatch only after it persists for 30 s and
 * survives a `since` read.
 */

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { freezeArray } from "../../shared/freeze-array";
import type { ActivityRow } from "./activity-api";
import type { ActivityV1Mode } from "./activity-flag";
import type {
  ActivityHealthSnapshot,
  ActivityState,
  ActivityStatus,
  ActivityStore,
} from "./activity-store";
import {
  rowUnread,
  type ShadowChannelState,
  type UnreadCapability,
} from "./unread";

export const SHADOW_SCOPES = [
  "channel",
  "dm",
  "solo",
  "attention",
  "thread",
  "badge",
] as const;

export type ShadowScope = (typeof SHADOW_SCOPES)[number];
export type ShadowDirection = "relayOnly" | "nipRsOnly";

export const SHADOW_MISMATCH_KINDS = [
  "device-mark",
  "muted",
  "quiet-agents",
  "other-device-read",
  "pending-write",
  "unexplained",
] as const;

export type ShadowMismatchKind = (typeof SHADOW_MISMATCH_KINDS)[number];

export type ShadowMismatchCounts = Readonly<Record<ShadowDirection, number>>;
export type ShadowKindCounts = Readonly<Record<ShadowMismatchKind, number>>;

export type ShadowSkippedCounts = Readonly<{
  noEvidence: number;
}>;

export type ShadowSummary = Readonly<{
  compared: Readonly<Record<ShadowScope, number>>;
  mismatch: Readonly<Record<ShadowScope, ShadowMismatchCounts>>;
  skipped: ShadowSkippedCounts;
  kinds: ShadowKindCounts;
}>;

export type ShadowMember = Readonly<{
  id: string;
  kind: "channel" | "dm" | "solo";
  muted: boolean;
  /** Local display name, kept host-side only for developer diagnostics. */
  name?: string;
  quietAgents?: boolean;
  otherDeviceRead?: boolean;
  pendingWrite?: boolean;
}>;

export type ShadowCompareContext = Readonly<{
  quietAgents?: (channelId: string, rootId?: string) => boolean;
  otherDeviceRead?: (channelId: string, rootId?: string) => boolean;
  pendingWrite?: (channelId: string, rootId?: string) => boolean;
  hasAnyPendingWrite?: () => boolean;
}>;

/** Host-only diagnostic record for the Developer settings panel. Never exposed
 * on `ShadowSummary` or `ShadowReport`. */
export type ShadowDiagnosticMismatch = Readonly<{
  at: number;
  scope: ShadowScope;
  direction: ShadowDirection;
  kind: ShadowMismatchKind;
  channelId?: string;
  rootId?: string;
  name?: string;
}>;

/** Formats a shadow diagnostic report as JSON with per-export salted SHA-256
 * hashed identifiers (salt omitted from output) and no local conversation
 * names, preserving within-report grouping while preventing reversal and
 * cross-report correlation. */
export function formatShadowReportForCopy(
  report: ShadowReport | undefined,
  recent: readonly ShadowDiagnosticMismatch[],
  salt: Uint8Array = randomBytes(16),
): string {
  const hashId = (value: string) => {
    const encoded = utf8ToBytes(value);
    const input = new Uint8Array(salt.length + encoded.length);
    input.set(salt, 0);
    input.set(encoded, salt.length);
    return bytesToHex(sha256(input)).slice(0, 16);
  };
  return JSON.stringify(
    {
      report: report ?? null,
      recentMismatches: recent.map((entry) => ({
        at: entry.at,
        scope: entry.scope,
        direction: entry.direction,
        kind: entry.kind,
        ...(entry.channelId ? { channelHash: hashId(entry.channelId) } : {}),
        ...(entry.rootId ? { rootHash: hashId(entry.rootId) } : {}),
      })),
    },
    null,
    2,
  );
}

export type ShadowBase = Pick<UnreadCapability, "snapshot" | "activity"> &
  Readonly<{
    /** Passive no-fetch, no-refold read returning `undefined` when a channel
     * has no local evidence yet. Preferred over `snapshot`/`activity`. */
    shadowState?: (channelId: string) => ShadowChannelState | undefined;
  }>;
export type ShadowRelayState = Pick<ActivityState, "rows" | "totals">;

export const SHADOW_DEBOUNCE_MS = 2_000;
export const SHADOW_PERSISTENCE_MS = 30_000;
export const SHADOW_RECENT_MAX = 50;

type DiffEntry = Readonly<{
  key: string;
  scope: ShadowScope;
  direction: ShadowDirection;
  kind: ShadowMismatchKind;
  channelId?: string;
  rootId?: string;
  name?: string;
}>;

type MutableCounts = Record<ShadowScope, number>;
type MutableMismatch = Record<ShadowScope, Record<ShadowDirection, number>>;
type MutableKinds = Record<ShadowMismatchKind, number>;

function zeroCompared(): MutableCounts {
  return { channel: 0, dm: 0, solo: 0, attention: 0, thread: 0, badge: 0 };
}

function zeroMismatch(): MutableMismatch {
  return {
    channel: { relayOnly: 0, nipRsOnly: 0 },
    dm: { relayOnly: 0, nipRsOnly: 0 },
    solo: { relayOnly: 0, nipRsOnly: 0 },
    attention: { relayOnly: 0, nipRsOnly: 0 },
    thread: { relayOnly: 0, nipRsOnly: 0 },
    badge: { relayOnly: 0, nipRsOnly: 0 },
  };
}

function zeroKinds(): MutableKinds {
  return {
    "device-mark": 0,
    muted: 0,
    "quiet-agents": 0,
    "other-device-read": 0,
    "pending-write": 0,
    unexplained: 0,
  };
}

export function freezeShadowSummary(
  compared: Record<ShadowScope, number>,
  mismatch: Record<ShadowScope, Record<ShadowDirection, number>>,
  kinds: Record<ShadowMismatchKind, number> = zeroKinds(),
  skipped: ShadowSkippedCounts = { noEvidence: 0 },
): ShadowSummary {
  return Object.freeze({
    compared: Object.freeze({ ...compared }),
    mismatch: Object.freeze({
      channel: Object.freeze({ ...mismatch.channel }),
      dm: Object.freeze({ ...mismatch.dm }),
      solo: Object.freeze({ ...mismatch.solo }),
      attention: Object.freeze({ ...mismatch.attention }),
      thread: Object.freeze({ ...mismatch.thread }),
      badge: Object.freeze({ ...mismatch.badge }),
    }),
    skipped: Object.freeze({ noEvidence: skipped.noEvidence }),
    kinds: Object.freeze({ ...kinds }),
  });
}

const EMPTY_SUMMARY = freezeShadowSummary(
  zeroCompared(),
  zeroMismatch(),
  zeroKinds(),
  { noEvidence: 0 },
);

export const emptyShadowSummary = (): ShadowSummary => EMPTY_SUMMARY;

export function equalShadowSummary(
  a: ShadowSummary,
  b: ShadowSummary,
): boolean {
  if (a.skipped.noEvidence !== b.skipped.noEvidence) return false;
  for (const scope of SHADOW_SCOPES) {
    if (
      a.compared[scope] !== b.compared[scope] ||
      a.mismatch[scope].relayOnly !== b.mismatch[scope].relayOnly ||
      a.mismatch[scope].nipRsOnly !== b.mismatch[scope].nipRsOnly
    )
      return false;
  }
  for (const kind of SHADOW_MISMATCH_KINDS) {
    if (a.kinds[kind] !== b.kinds[kind]) return false;
  }
  return true;
}

export function sumShadowSummaries(
  summaries: Iterable<ShadowSummary>,
): ShadowSummary {
  const compared = zeroCompared();
  const mismatch = zeroMismatch();
  const kinds = zeroKinds();
  let noEvidence = 0;
  for (const summary of summaries) {
    noEvidence += summary.skipped.noEvidence;
    for (const scope of SHADOW_SCOPES) {
      compared[scope] += summary.compared[scope];
      mismatch[scope].relayOnly += summary.mismatch[scope].relayOnly;
      mismatch[scope].nipRsOnly += summary.mismatch[scope].nipRsOnly;
    }
    for (const kind of SHADOW_MISMATCH_KINDS) {
      kinds[kind] += summary.kinds[kind];
    }
  }
  return freezeShadowSummary(compared, mismatch, kinds, { noEvidence });
}

export type ShadowRelayStatus = "unsupported" | ActivityStatus;
export type ShadowCarryoverStatus = "held" | "done";

export type ShadowHealth = Readonly<{
  writes: Readonly<{
    applied: number;
    blocked: number;
    invalid: number;
    unknown: number;
    held: number;
    dropped: number;
  }>;
  reads: Readonly<{
    since: number;
    fill: number;
    reset: number;
    failures: number;
    retryAfter: number;
  }>;
  settleMs: Readonly<{
    count: number;
    p50: number;
    p95: number;
  }>;
}>;

const EMPTY_HEALTH: ShadowHealth = Object.freeze({
  writes: Object.freeze({
    applied: 0,
    blocked: 0,
    invalid: 0,
    unknown: 0,
    held: 0,
    dropped: 0,
  }),
  reads: Object.freeze({
    since: 0,
    fill: 0,
    reset: 0,
    failures: 0,
    retryAfter: 0,
  }),
  settleMs: Object.freeze({ count: 0, p50: 0, p95: 0 }),
});

export const emptyShadowHealth = (): ShadowHealth => EMPTY_HEALTH;

function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx] as number;
}

type CumulativeHealthBaseline = Readonly<{
  writes: Readonly<{
    applied: number;
    blocked: number;
    invalid: number;
    unknown: number;
    dropped: number;
  }>;
  reads: Readonly<{
    since: number;
    fill: number;
    reset: number;
    failures: number;
    retryAfter: number;
  }>;
}>;

export function aggregateShadowHealth(
  snapshots: Iterable<ActivityHealthSnapshot>,
  departed?: CumulativeHealthBaseline,
): ShadowHealth {
  const writes = {
    applied: departed?.writes.applied ?? 0,
    blocked: departed?.writes.blocked ?? 0,
    invalid: departed?.writes.invalid ?? 0,
    unknown: departed?.writes.unknown ?? 0,
    held: 0,
    dropped: departed?.writes.dropped ?? 0,
  };
  const reads = {
    since: departed?.reads.since ?? 0,
    fill: departed?.reads.fill ?? 0,
    reset: departed?.reads.reset ?? 0,
    failures: departed?.reads.failures ?? 0,
    retryAfter: departed?.reads.retryAfter ?? 0,
  };
  const samples: number[] = [];
  for (const snap of snapshots) {
    writes.applied += snap.writes.applied;
    writes.blocked += snap.writes.blocked;
    writes.invalid += snap.writes.invalid;
    writes.unknown += snap.writes.unknown;
    writes.held += snap.writes.held;
    writes.dropped += snap.writes.dropped;
    reads.since += snap.reads.since;
    reads.fill += snap.reads.fill;
    reads.reset += snap.reads.reset;
    reads.failures += snap.reads.failures;
    reads.retryAfter += snap.reads.retryAfter;
    for (const ms of snap.settleSamples) samples.push(ms);
  }
  samples.sort((a, b) => a - b);
  return Object.freeze({
    writes: Object.freeze(writes),
    reads: Object.freeze(reads),
    settleMs: Object.freeze({
      count: samples.length,
      p50: percentile(samples, 50),
      p95: percentile(samples, 95),
    }),
  });
}

function equalShadowHealth(a: ShadowHealth, b: ShadowHealth): boolean {
  return (
    a.writes.applied === b.writes.applied &&
    a.writes.blocked === b.writes.blocked &&
    a.writes.invalid === b.writes.invalid &&
    a.writes.unknown === b.writes.unknown &&
    a.writes.held === b.writes.held &&
    a.writes.dropped === b.writes.dropped &&
    a.reads.since === b.reads.since &&
    a.reads.fill === b.reads.fill &&
    a.reads.reset === b.reads.reset &&
    a.reads.failures === b.reads.failures &&
    a.reads.retryAfter === b.reads.retryAfter &&
    a.settleMs.count === b.settleMs.count &&
    a.settleMs.p50 === b.settleMs.p50 &&
    a.settleMs.p95 === b.settleMs.p95
  );
}

export type ShadowReport = Readonly<{
  mode: Exclude<ActivityV1Mode, "off">;
  relay: ShadowRelayStatus;
  carryover: ShadowCarryoverStatus;
  compared: ShadowSummary["compared"];
  mismatch: ShadowSummary["mismatch"];
  skipped: ShadowSkippedCounts;
  kinds: ShadowSummary["kinds"];
  health: ShadowHealth;
}>;

export type ShadowSessionReport = Readonly<{
  mode: Exclude<ActivityV1Mode, "off">;
  relay: ShadowRelayStatus;
  carryover: ShadowCarryoverStatus;
  summary: ShadowSummary;
  health?: ActivityHealthSnapshot;
  recentMismatches?: readonly ShadowDiagnosticMismatch[];
}>;

export type ShadowSessionSource = Readonly<{
  snapshot: () => ShadowSessionReport;
  subscribe: (listener: () => void) => () => void;
}>;

export type ShadowReportRegistry = Readonly<{
  register(source: ShadowSessionSource): () => void;
  snapshot(): ShadowReport | undefined;
  /** Host-only last 50 confirmed mismatches across sessions with local names. */
  recentMismatches(): readonly ShadowDiagnosticMismatch[];
  subscribe(listener: () => void): () => void;
  dispose(): void;
}>;

const RELAY_PRIORITY: readonly ShadowRelayStatus[] = [
  "unsupported",
  "empty",
  "loading",
  "stale",
  "ready",
];

function equalShadowReport(
  a: ShadowReport | undefined,
  b: ShadowReport | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.mode === b.mode &&
    a.relay === b.relay &&
    a.carryover === b.carryover &&
    equalShadowSummary(a, b) &&
    equalShadowHealth(a.health, b.health)
  );
}

/** Host-side registry aggregating shadow reports across active sessions. */
export function createShadowReportRegistry(): ShadowReportRegistry {
  let closed = false;
  const sources = new Map<ShadowSessionSource, () => void>();
  const lastHealth = new Map<ShadowSessionSource, ActivityHealthSnapshot>();
  /** Cumulative write/read counters banked from unregistered sessions so
   * multi-session totals stay strictly monotonic across disconnects/evictions. */
  const departed = {
    writes: { applied: 0, blocked: 0, invalid: 0, unknown: 0, dropped: 0 },
    reads: { since: 0, fill: 0, reset: 0, failures: 0, retryAfter: 0 },
  };
  const listeners = new Set<() => void>();
  let current: ShadowReport | undefined;
  let recent: readonly ShadowDiagnosticMismatch[] = freezeArray([]);

  const recompute = () => {
    if (closed) return;
    let next: ShadowReport | undefined;
    const combinedRecent: ShadowDiagnosticMismatch[] = [];
    if (sources.size > 0) {
      let mode: Exclude<ActivityV1Mode, "off"> = "shadow";
      let relayRank = 0;
      let supportedCount = 0;
      let doneCount = 0;
      const summaries: ShadowSummary[] = [];
      const healthSnapshots: ActivityHealthSnapshot[] = [];
      for (const source of sources.keys()) {
        const entry = source.snapshot();
        if (entry.mode === "on") mode = "on";
        const rank = RELAY_PRIORITY.indexOf(entry.relay);
        if (rank > relayRank) relayRank = rank;
        if (entry.relay !== "unsupported") {
          supportedCount++;
          if (entry.carryover === "done") doneCount++;
        }
        summaries.push(entry.summary);
        if (entry.health) {
          lastHealth.set(source, entry.health);
          healthSnapshots.push(entry.health);
        }
        if (entry.recentMismatches?.length)
          combinedRecent.push(...entry.recentMismatches);
      }
      const summary = sumShadowSummaries(summaries);
      const hasDeparted =
        departed.writes.applied > 0 ||
        departed.writes.blocked > 0 ||
        departed.writes.invalid > 0 ||
        departed.writes.unknown > 0 ||
        departed.writes.dropped > 0 ||
        departed.reads.since > 0 ||
        departed.reads.fill > 0 ||
        departed.reads.reset > 0 ||
        departed.reads.failures > 0 ||
        departed.reads.retryAfter > 0;
      const health =
        healthSnapshots.length || hasDeparted
          ? aggregateShadowHealth(healthSnapshots, departed)
          : emptyShadowHealth();
      next = Object.freeze({
        mode,
        relay: RELAY_PRIORITY[relayRank] as ShadowRelayStatus,
        carryover:
          supportedCount > 0 && doneCount === supportedCount ? "done" : "held",
        compared: summary.compared,
        mismatch: summary.mismatch,
        skipped: summary.skipped,
        kinds: summary.kinds,
        health,
      });
    }
    combinedRecent.sort((a, b) => b.at - a.at);
    const nextRecent = freezeArray(combinedRecent.slice(0, SHADOW_RECENT_MAX));
    const recentChanged =
      nextRecent.length !== recent.length ||
      nextRecent.some((item, index) => item !== recent[index]);
    recent = nextRecent;
    if (equalShadowReport(current, next) && !recentChanged) return;
    current = next;
    for (const listener of [...listeners]) listener();
  };

  return {
    register(source) {
      if (closed) return () => {};
      const stop = source.subscribe(recompute);
      sources.set(source, stop);
      recompute();
      return () => {
        const unsubscribe = sources.get(source);
        if (!unsubscribe) return;
        const banked = lastHealth.get(source);
        if (banked) {
          departed.writes.applied += banked.writes.applied;
          departed.writes.blocked += banked.writes.blocked;
          departed.writes.invalid += banked.writes.invalid;
          departed.writes.unknown += banked.writes.unknown;
          departed.writes.dropped += banked.writes.dropped;
          departed.reads.since += banked.reads.since;
          departed.reads.fill += banked.reads.fill;
          departed.reads.reset += banked.reads.reset;
          departed.reads.failures += banked.reads.failures;
          departed.reads.retryAfter += banked.reads.retryAfter;
          lastHealth.delete(source);
        }
        sources.delete(source);
        unsubscribe();
        recompute();
      };
    },
    snapshot: () => current,
    recentMismatches: () => recent,
    subscribe(listener) {
      if (closed) return () => {};
      const call = () => {
        try {
          listener();
        } catch (error) {
          (globalThis.reportError ?? console.error)(error);
        }
      };
      listeners.add(call);
      return () => void listeners.delete(call);
    },
    dispose() {
      if (closed) return;
      closed = true;
      for (const stop of sources.values()) stop();
      sources.clear();
      lastHealth.clear();
      listeners.clear();
      current = undefined;
      recent = freezeArray([]);
    },
  };
}

export type ShadowBadgeGates = Readonly<{
  allows: (target: {
    version: 1;
    kind: "conversation";
    scope: { viewer: string; communityOrigin: string };
    channelId: string;
  }) => boolean;
  subscribe: (listener: () => void) => () => void;
}>;

function classifyMismatch(params: {
  direction: ShadowDirection;
  deviceMark: boolean;
  pendingWrite: boolean;
  mutedDisagrees: boolean;
  quietAgents: boolean;
  otherDeviceRead: boolean;
}): ShadowMismatchKind {
  if (params.deviceMark) return "device-mark";
  if (params.pendingWrite) return "pending-write";
  if (params.mutedDisagrees) return "muted";
  if (params.quietAgents) return "quiet-agents";
  if (params.direction === "relayOnly" && params.otherDeviceRead)
    return "other-device-read";
  return "unexplained";
}

function diffUnread(
  base: ShadowBase,
  relayRows: ShadowRelayState,
  members: readonly ShadowMember[],
  context?: ShadowCompareContext,
  badgeAllows?: (channelId: string) => boolean,
  cachedLocal?: ReadonlyMap<string, ShadowChannelState | undefined>,
  badgeReady = true,
): {
  compared: MutableCounts;
  entries: DiffEntry[];
  skipped: ShadowSkippedCounts;
} {
  const compared = zeroCompared();
  const entries: DiffEntry[] = [];
  let noEvidence = 0;

  const conversations = new Map<string, ActivityRow>();
  const relayThreadsByChannel = new Map<string, Map<string, ActivityRow>>();
  for (const row of relayRows.rows.values()) {
    if (row.kind === "thread") {
      let byRoot = relayThreadsByChannel.get(row.channelId);
      if (!byRoot) {
        byRoot = new Map();
        relayThreadsByChannel.set(row.channelId, byRoot);
      }
      byRoot.set(row.id, row);
    } else {
      conversations.set(row.channelId, row);
    }
  }

  let baseBadgeUnread = false;
  let baseBadgeAttention = 0;
  let baseBadgeUnreadWithoutMarks = false;
  let baseBadgeAttentionWithoutMarks = 0;
  let badgeHasMarks = false;
  const badgeNonMarkKinds = new Set<ShadowMismatchKind>();
  let deferBadge = !badgeReady;
  const localStates = new Map<string, ShadowChannelState>();
  const relayHasUnreadFor = (channelId: string) => {
    const conversation = conversations.get(channelId);
    if (conversation?.unread) return true;
    const hasMentionTotal =
      relayRows.totals !== null && relayRows.totals.mention > 0;
    if (conversation?.muted && hasMentionTotal) return true;
    const threads = relayThreadsByChannel.get(channelId);
    if (!threads) return false;
    for (const row of threads.values()) {
      if (!row.muted && row.unread) return true;
      if (row.muted && hasMentionTotal) return true;
    }
    return false;
  };

  for (const member of members) {
    let snap: ReturnType<ShadowBase["snapshot"]>;
    const includedInBadge = !badgeAllows || badgeAllows(member.id);
    if (cachedLocal || base.shadowState) {
      const local = cachedLocal
        ? cachedLocal.get(member.id)
        : base.shadowState?.(member.id);
      if (!local) {
        noEvidence++;
        if (includedInBadge && relayHasUnreadFor(member.id)) deferBadge = true;
        continue;
      }
      localStates.set(member.id, local);
      snap = local.snapshot;
    } else {
      snap = base.snapshot({ kind: "channel", channelId: member.id });
    }
    const row = conversations.get(member.id);
    // An unknown-coverage channel with only a saved `thread:` mark (manual === "none")
    // has no channel-level evidence yet: skip row/attention comparison, count it
    // under `skipped.noEvidence`, and defer badge comparison when it could affect the badge.
    if (snap.coverage === "unknown" && snap.manual === "none") {
      noEvidence++;
      if (includedInBadge && relayHasUnreadFor(member.id)) deferBadge = true;
      continue;
    }
    const localUnread = rowUnread(snap, member.kind === "dm", member.muted);
    const rowOrBase = snap.row ?? snap;
    const localAttentionCount = rowOrBase.attentionCount ?? 0;
    const localAttention = localAttentionCount > 0;

    // Compute local state with device-only message marks removed so
    // `device-mark` is attributed only when removing marks resolves the diff.
    const sharedRow = localStates.get(member.id)?.sharedRow;
    const markedCount = Math.max(
      snap.marked?.count ?? 0,
      snap.row?.markedCount ?? 0,
    );
    const markedAttention = snap.marked?.attention ?? 0;
    const observedWithoutMarks = sharedRow
      ? sharedRow.observedCount
      : Math.max(0, (rowOrBase.observedCount ?? 0) - markedCount);
    const attentionWithoutMarks = sharedRow
      ? sharedRow.attentionCount
      : Math.max(0, localAttentionCount - markedAttention);
    const localUnreadWithoutMarks =
      snap.manual !== "none" ||
      (observedWithoutMarks > 0 &&
        (member.kind === "dm" || !member.muted || attentionWithoutMarks > 0));
    const localAttentionWithoutMarks = attentionWithoutMarks > 0;

    if (includedInBadge) {
      if (localUnread) baseBadgeUnread = true;
      baseBadgeAttention += localAttentionCount;
      if (localUnreadWithoutMarks) baseBadgeUnreadWithoutMarks = true;
      baseBadgeAttentionWithoutMarks += attentionWithoutMarks;
      if (markedCount > 0 || markedAttention > 0) badgeHasMarks = true;
    }

    const relayUnread = row ? (row.muted ? localAttention : row.unread) : false;
    const relayAttention =
      member.kind === "dm" || member.kind === "solo"
        ? row
          ? row.muted
            ? localAttention
            : row.unread
          : false
        : row
          ? (row.unread || row.muted) && localAttention
          : false;

    const unreadMismatch = relayUnread !== localUnread;
    const attentionMismatch = relayAttention !== localAttention;

    compared[member.kind]++;
    const compareAttention = snap.coverage === "observed";
    if (compareAttention) compared.attention++;
    else if (includedInBadge && relayHasUnreadFor(member.id)) deferBadge = true;

    if (unreadMismatch || (compareAttention && attentionMismatch)) {
      const pendingWrite =
        !!member.pendingWrite || !!context?.pendingWrite?.(member.id);
      const mutedDisagrees = member.muted !== !!row?.muted;
      const quietAgents =
        !!member.quietAgents || !!context?.quietAgents?.(member.id);
      const otherDeviceRead = () =>
        !!member.otherDeviceRead || !!context?.otherDeviceRead?.(member.id);

      if (unreadMismatch) {
        const direction: ShadowDirection = relayUnread
          ? "relayOnly"
          : "nipRsOnly";
        const kind = classifyMismatch({
          direction,
          deviceMark:
            markedCount > 0 && localUnreadWithoutMarks === relayUnread,
          pendingWrite,
          mutedDisagrees,
          quietAgents,
          otherDeviceRead: direction === "relayOnly" && otherDeviceRead(),
        });
        if (includedInBadge && kind !== "device-mark")
          badgeNonMarkKinds.add(kind);
        entries.push({
          key: `${member.kind}:${member.id}`,
          scope: member.kind,
          direction,
          kind,
          channelId: member.id,
          ...(member.name ? { name: member.name } : {}),
        });
      }

      if (compareAttention && attentionMismatch) {
        const direction: ShadowDirection = relayAttention
          ? "relayOnly"
          : "nipRsOnly";
        const kind = classifyMismatch({
          direction,
          deviceMark:
            markedAttention > 0 &&
            localAttentionWithoutMarks === relayAttention,
          pendingWrite,
          mutedDisagrees,
          quietAgents,
          otherDeviceRead: direction === "relayOnly" && otherDeviceRead(),
        });
        if (includedInBadge && kind !== "device-mark")
          badgeNonMarkKinds.add(kind);
        entries.push({
          key: `attention:${member.id}`,
          scope: "attention",
          direction,
          kind,
          channelId: member.id,
          ...(member.name ? { name: member.name } : {}),
        });
      }
    }
  }

  for (const member of members) {
    if ((cachedLocal || base.shadowState) && !localStates.has(member.id))
      continue;
    const relayThreads = relayThreadsByChannel.get(member.id);
    const localState = localStates.get(member.id);
    const unknownChannel = localState?.snapshot.coverage === "unknown";
    const localInfo = localState
      ? localState.threads
      : new Map(
          (base.activity(member.id).items ?? []).map((item) => [
            item.rootId,
            {
              unread: item.unreadCount > 0 || !!item.marked,
              marked: !!item.marked,
              unmarkedUnread: item.unreadCount > (item.marked ?? 0),
            },
          ]),
        );
    const roots = new Set<string>();
    for (const [rootId, info] of localInfo) {
      if (info.unread) roots.add(rootId);
    }
    if (relayThreads && !unknownChannel) {
      for (const rootId of relayThreads.keys()) roots.add(rootId);
    }
    const parentRow = conversations.get(member.id);
    for (const rootId of roots) {
      compared.thread++;
      const row = relayThreads?.get(rootId);
      const info = localInfo.get(rootId);
      const localThreadUnread = info?.unread ?? false;
      const relayThreadUnread = row ? !row.muted && row.unread : false;
      if (relayThreadUnread !== localThreadUnread) {
        const direction: ShadowDirection = relayThreadUnread
          ? "relayOnly"
          : "nipRsOnly";
        const kind = classifyMismatch({
          direction,
          deviceMark:
            Boolean(info?.marked) &&
            !info?.unmarkedUnread &&
            !relayThreadUnread,
          pendingWrite:
            !!member.pendingWrite ||
            !!context?.pendingWrite?.(member.id, rootId),
          mutedDisagrees:
            Boolean(row?.muted) || member.muted !== !!parentRow?.muted,
          quietAgents:
            !!member.quietAgents || !!context?.quietAgents?.(member.id, rootId),
          otherDeviceRead:
            !!member.otherDeviceRead ||
            !!context?.otherDeviceRead?.(member.id, rootId),
        });
        if ((!badgeAllows || badgeAllows(member.id)) && kind !== "device-mark")
          badgeNonMarkKinds.add(kind);
        entries.push({
          key: `thread:${member.id}:${rootId}`,
          scope: "thread",
          direction,
          kind,
          channelId: member.id,
          rootId,
          ...(member.name ? { name: member.name } : {}),
        });
      }
    }
  }

  if (relayRows.totals !== null && !deferBadge) {
    compared.badge = 1;
    const { totals } = relayRows;
    const relayBadgeAttention =
      totals.dm + totals.solo + totals.thread + totals.mention;
    const relayBadgeUnread = relayBadgeAttention + totals.channel > 0;
    if (
      relayBadgeUnread !== baseBadgeUnread ||
      relayBadgeAttention !== baseBadgeAttention
    ) {
      const direction: ShadowDirection =
        relayBadgeUnread && !baseBadgeUnread
          ? "relayOnly"
          : baseBadgeUnread && !relayBadgeUnread
            ? "nipRsOnly"
            : relayBadgeAttention > baseBadgeAttention
              ? "relayOnly"
              : "nipRsOnly";
      const badgeDeviceMark =
        badgeHasMarks &&
        baseBadgeUnreadWithoutMarks === relayBadgeUnread &&
        baseBadgeAttentionWithoutMarks === relayBadgeAttention;
      const badgeKind = classifyMismatch({
        direction,
        deviceMark: badgeDeviceMark,
        pendingWrite:
          !!context?.hasAnyPendingWrite?.() ||
          badgeNonMarkKinds.has("pending-write"),
        mutedDisagrees: badgeNonMarkKinds.has("muted"),
        quietAgents: badgeNonMarkKinds.has("quiet-agents"),
        otherDeviceRead: badgeNonMarkKinds.has("other-device-read"),
      });
      entries.push({
        key: "badge",
        scope: "badge",
        direction,
        kind: badgeKind,
      });
    }
  }

  return { compared, entries, skipped: { noEvidence } };
}

/** Pure point-in-time comparison between NIP-RS base unread state and relay
 * `/buzz/v1` activity rows for `members`. Returns counts only, with no IDs. */
export function compareUnread(
  base: ShadowBase,
  relayRows: ShadowRelayState,
  members: readonly ShadowMember[],
  context?: ShadowCompareContext,
  badgeAllows?: (channelId: string) => boolean,
): ShadowSummary {
  const { compared, entries, skipped } = diffUnread(
    base,
    relayRows,
    members,
    context,
    badgeAllows,
  );
  const mismatch = zeroMismatch();
  const kinds = zeroKinds();
  for (const entry of entries) {
    mismatch[entry.scope][entry.direction]++;
    kinds[entry.kind]++;
  }
  return freezeShadowSummary(compared, mismatch, kinds, skipped);
}

export type ShadowComparerOptions = Readonly<{
  base: ShadowBase &
    Partial<Pick<UnreadCapability, "subscribe" | "subscribeActivity">> &
    Readonly<{
      /** Passive O(1) dirty signal; passes affected channel IDs when known so
       * unchanged members are cached instead of re-derived every 2 s. */
      subscribeShadowDirty?: (
        listener: (channelIds?: ReadonlySet<string>) => void,
      ) => () => void;
    }>;
  store: Pick<
    ActivityStore,
    | "snapshot"
    | "subscribe"
    | "sinceReadStarted"
    | "sinceReadCompleted"
    | "pendingWriteKeys"
    | "hasAnyPendingWrite"
  >;
  members: () => readonly ShadowMember[];
  subscribeMembers: (listener: () => void) => () => void;
  subscribePreferences?: (listener: () => void) => () => void;
  badgeAllows?: (channelId: string) => boolean;
  subscribeBadgeGates?: (listener: () => void) => () => void;
  /** Whether roster, member metadata, and mute preferences are ready to
   * compare the community badge against relay totals. */
  badgeReady?: () => boolean;
  quietAgents?: (channelId: string, rootId?: string) => boolean;
  otherDeviceRead?: (channelId: string, rootId?: string) => boolean;
  now?: () => number;
}>;

export type ShadowComparer = Readonly<{
  snapshot: () => ShadowSummary;
  recentMismatches: () => readonly ShadowDiagnosticMismatch[];
  subscribe: (listener: () => void) => () => void;
  dispose: () => void;
}>;

type TrackedMismatch = {
  scope: ShadowScope;
  direction: ShadowDirection;
  kind: ShadowMismatchKind;
  firstSeenAt: number;
  seenAtRead: number;
  confirmed: boolean;
};

/** Debounced (2 s max wait) shadow comparer that counts a mismatch only once
 * it lasts 30 s and survives a `since` read started after it was first seen. */
export function createShadowComparer({
  base,
  store,
  members,
  subscribeMembers,
  subscribePreferences,
  badgeAllows,
  subscribeBadgeGates,
  badgeReady,
  quietAgents,
  otherDeviceRead,
  now = Date.now,
}: ShadowComparerOptions): ShadowComparer {
  let closed = false;
  let summary: ShadowSummary = emptyShadowSummary();
  const pending = new Map<string, TrackedMismatch>();
  let recent: ShadowDiagnosticMismatch[] = [];
  const listeners = new Set<() => void>();
  const channelStops = new Map<string, () => void>();
  const activityStops = new Map<string, () => void>();
  const cachedLocal = new Map<string, ShadowChannelState | undefined>();
  let memberIds = new Set<string>();
  let dirtyChannels: Set<string> | true = true;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let persistTimer: ReturnType<typeof setTimeout> | undefined;

  const refreshLocalCache = (currentMembers: readonly ShadowMember[]) => {
    if (!base.shadowState) return undefined;
    const activeIds = new Set<string>();
    for (const member of currentMembers) {
      activeIds.add(member.id);
      if (
        dirtyChannels === true ||
        dirtyChannels.has(member.id) ||
        !cachedLocal.has(member.id)
      ) {
        cachedLocal.set(member.id, base.shadowState(member.id));
      }
    }
    for (const id of cachedLocal.keys()) {
      if (!activeIds.has(id)) cachedLocal.delete(id);
    }
    memberIds = activeIds;
    dirtyChannels = new Set();
    return cachedLocal;
  };

  const publish = (next: ShadowSummary, recentAdded: boolean) => {
    if (equalShadowSummary(summary, next) && !recentAdded) return;
    summary = next;
    for (const listener of [...listeners]) listener();
  };

  const evaluate = () => {
    clearTimeout(debounceTimer);
    debounceTimer = undefined;
    if (closed) return;
    const state = store.snapshot();
    if (state.status !== "ready" && state.status !== "stale") {
      pending.clear();
      clearTimeout(persistTimer);
      persistTimer = undefined;
      publish(emptyShadowSummary(), false);
      return;
    }

    const currentMembers = members();
    const localCache = refreshLocalCache(currentMembers);
    const pendingKeys = store.pendingWriteKeys();
    const { compared, entries, skipped } = diffUnread(
      base,
      state,
      currentMembers,
      {
        pendingWrite: (channelId, rootId) =>
          pendingKeys.has(channelId) ||
          (rootId !== undefined && pendingKeys.has(`${channelId}/${rootId}`)),
        hasAnyPendingWrite: () => pendingKeys.size > 0,
        ...(quietAgents ? { quietAgents } : {}),
        ...(otherDeviceRead ? { otherDeviceRead } : {}),
      },
      badgeAllows,
      localCache,
      badgeReady ? badgeReady() : true,
    );
    const t = now();
    const started = store.sinceReadStarted;
    const completed = store.sinceReadCompleted;

    let recentAdded = false;
    const active = new Set<string>();
    for (const entry of entries) {
      active.add(entry.key);
      const existing = pending.get(entry.key);
      if (!existing || existing.direction !== entry.direction) {
        pending.set(entry.key, {
          scope: entry.scope,
          direction: entry.direction,
          kind: entry.kind,
          firstSeenAt: t,
          seenAtRead: started,
          confirmed: false,
        });
      } else {
        existing.kind = entry.kind;
        if (
          !existing.confirmed &&
          t - existing.firstSeenAt >= SHADOW_PERSISTENCE_MS &&
          completed > existing.seenAtRead
        ) {
          existing.confirmed = true;
          recent = [
            Object.freeze({
              at: t,
              scope: entry.scope,
              direction: entry.direction,
              kind: entry.kind,
              ...(entry.channelId ? { channelId: entry.channelId } : {}),
              ...(entry.rootId ? { rootId: entry.rootId } : {}),
              ...(entry.name ? { name: entry.name } : {}),
            }),
            ...recent,
          ].slice(0, SHADOW_RECENT_MAX);
          recentAdded = true;
        }
      }
    }
    for (const key of pending.keys()) {
      if (!active.has(key)) pending.delete(key);
    }

    const mismatch = zeroMismatch();
    const kinds = zeroKinds();
    let nextWait: number | undefined;
    for (const tracked of pending.values()) {
      if (tracked.confirmed) {
        mismatch[tracked.scope][tracked.direction]++;
        kinds[tracked.kind]++;
      } else if (completed > tracked.seenAtRead) {
        const remaining = Math.max(
          1,
          tracked.firstSeenAt + SHADOW_PERSISTENCE_MS - t,
        );
        nextWait =
          nextWait === undefined ? remaining : Math.min(nextWait, remaining);
      }
    }

    clearTimeout(persistTimer);
    persistTimer =
      nextWait !== undefined
        ? setTimeout(() => {
            persistTimer = undefined;
            evaluate();
          }, nextWait)
        : undefined;

    publish(
      freezeShadowSummary(compared, mismatch, kinds, skipped),
      recentAdded,
    );
  };

  const schedule = () => {
    if (closed || debounceTimer !== undefined) return;
    debounceTimer = setTimeout(evaluate, SHADOW_DEBOUNCE_MS);
  };

  const syncChannels = () => {
    if (closed) return;
    const current = new Set(members().map((member) => member.id));
    for (const id of cachedLocal.keys()) {
      if (!current.has(id)) cachedLocal.delete(id);
    }
    memberIds = current;
    if (base.subscribeShadowDirty) {
      schedule();
      return;
    }
    for (const [id, stop] of channelStops) {
      if (current.has(id)) continue;
      stop();
      channelStops.delete(id);
    }
    for (const [id, stop] of activityStops) {
      if (current.has(id)) continue;
      stop();
      activityStops.delete(id);
    }
    for (const channelId of current) {
      if (!channelStops.has(channelId) && base.subscribe) {
        channelStops.set(
          channelId,
          base.subscribe({ kind: "channel", channelId }, schedule),
        );
      }
      if (!activityStops.has(channelId) && base.subscribeActivity) {
        activityStops.set(
          channelId,
          base.subscribeActivity(channelId, schedule),
        );
      }
    }
    schedule();
  };

  const onDirty = (channelIds?: ReadonlySet<string>) => {
    if (closed) return;
    if (!channelIds) {
      dirtyChannels = true;
      schedule();
      return;
    }
    let relevant = false;
    for (const id of channelIds) {
      if (!memberIds.has(id)) continue;
      relevant = true;
      if (dirtyChannels !== true) dirtyChannels.add(id);
    }
    if (relevant) schedule();
  };

  const stopDirty = base.subscribeShadowDirty?.(onDirty) ?? (() => {});
  const stopStore = store.subscribe(schedule);
  const stopPreferences = subscribePreferences?.(schedule) ?? (() => {});
  const stopBadgeGates = subscribeBadgeGates?.(schedule) ?? (() => {});
  const stopMembers = subscribeMembers(syncChannels);
  syncChannels();

  return {
    snapshot: () => summary,
    recentMismatches: () => recent,
    subscribe(listener) {
      if (closed) return () => {};
      const call = () => {
        try {
          listener();
        } catch (error) {
          (globalThis.reportError ?? console.error)(error);
        }
      };
      listeners.add(call);
      return () => void listeners.delete(call);
    },
    dispose() {
      if (closed) return;
      closed = true;
      clearTimeout(debounceTimer);
      clearTimeout(persistTimer);
      stopDirty();
      stopStore();
      stopPreferences();
      stopBadgeGates();
      stopMembers();
      for (const stop of channelStops.values()) stop();
      channelStops.clear();
      for (const stop of activityStops.values()) stop();
      activityStops.clear();
      cachedLocal.clear();
      pending.clear();
      recent = [];
      listeners.clear();
    },
  };
}
