/**
 * The one-time move from NIP-RS to the relay's read state, per
 * `docs/buzz-v1-activity.md` "Moving over from NIP-RS" in block/buzz: mutes
 * first (one `set_state` each), then one `carry_unread` for every channel and
 * listed thread NIP-RS shows as unread. Every other intent waits in the store
 * until both have a known outcome for every scope.
 */

import {
  isValidActivityChannelId,
  type ActivityRow,
  type ActivityTarget,
  type IntentOutcome,
  type ReadIntent,
} from "./activity-api";
import type { ActivityState, ActivityStore } from "./activity-store";
import type { ReadSyncSnapshot } from "./read-state";
import {
  effectiveFrontier,
  overrideActive,
  ownValue,
  type ReadState,
} from "./read-state-model";
import type { UnreadCapability, UnreadSnapshot } from "./unread";

/** Each request is retried this many times before the move waits for the
 * next trigger to try again. */
const ATTEMPTS = 3;

export type CarryoverSource = Readonly<{
  /** The NIP-RS capability itself, never the relay overlay. */
  base: UnreadCapability;
  /** NIP-RS read positions and channel unread overrides as loaded. */
  readState(): ReadState;
  /** Current NIP-RS retention floor: messages at or before this timestamp count
   * as read even when their channel's stored frontier is older. */
  readFloor(): number;
  /** Channels the viewer is a member of and the sidebar lists. */
  channels(): readonly Readonly<{ id: string; dm: boolean }>[];
  /** A complete roster read has committed, so `channels` is membership the
   * repair reads, not a saved copy it cannot. */
  confirmed(): boolean;
  /** Channels muted in synced sidebar preferences; undefined until known. */
  muted(): ReadonlySet<string> | undefined;
  /** The viewer's pubkey: their own newest message is read. */
  viewer: string;
  /** Host-only helper: whether a repair batch completed (even with zero
   * observed channels). Kept off public `UnreadCapability`. */
  sampled(): boolean;
  /** Host-only helper: whether the channel's local evidence is incomplete
   * (repair batch cap or capacity narrowing). Kept off public `UnreadCapability`. */
  cutOff(channelId: string): boolean;
  /** Host-only helper: whether `channelId`'s row is unread from shared NIP-RS
   * state (preserving genuinely unread messages that also carry a device mark). */
  sharedChannelUnread(channelId: string, dm: boolean, muted: boolean): boolean;
  /** Host-only helper: per-message shared unread decision for a retained relay
   * preview (channel row with `rowCut`/`seen:`, or thread eligibility when
   * `rootId` is given), or `undefined` when the preview is not retained locally. */
  sharedPreviewUnread(
    channelId: string,
    messageId: string,
    rootId?: string,
    muted?: boolean,
  ): boolean | undefined;
  /** Host-only helper: fetches ambiguous unretained relay previews (and optional
   * thread roots) by ID in one batch so `sharedPreviewUnread` can decide
   * `seen:` cuts, quiet replies, and unretained DM roots. Returns `false` if
   * the relay read failed so carryover can retry. */
  resolvePreviews(
    targets: readonly Readonly<{
      channelId: string;
      messageId: string;
      rootId?: string;
    }>[],
  ): Promise<boolean>;
  /** Host-only helper: checks whether a cut-off channel whose broadcast preview
   * was read in its thread has any other unread post after `since`. Returns
   * `undefined` if the relay read failed so carryover can retry. */
  hasUnreadAfter(
    channelId: string,
    since: number,
    excludeMessageId: string,
    muted: boolean,
  ): Promise<boolean | undefined>;
  /** Host-only helper: whether NIP-RS stores at least one per-message receipt
   * (`msg:<id>` or `seen:msg:<id>`) attributable to `channelId`. */
  hasChannelReceipt(channelId: string): boolean;
  /** Host-only helper: thread roots with at least one non-device-marked unread
   * reply (ignores device-marked roots/replies). Kept off public `UnreadCapability`. */
  sharedUnreadThreads(channelId: string): ReadonlySet<string>;
  /** Host-only helper: thread roots explicitly marked unread as whole threads
   * (local `thread:` mark or active NIP-RS override). */
  manualThreads(channelId: string): ReadonlySet<string>;
  /** Host-only helper: single-pass index of channels with in-flight (`pending`)
   * or ended-with-error (`failed`) parent/structure thread lookups. */
  lookupState(channelIds: readonly string[]): Readonly<{
    pending: ReadonlySet<string>;
    failed: ReadonlySet<string>;
  }>;
  /** Host-only signal fired when repair or a thread lookup batch finishes or
   * fails, so carryover waits on the engine instead of a polling timer. */
  subscribeEvidence(listener: () => void): () => void;
}>;

/** NIP-RS has fetched and decrypted its state, or confirmed it has none: a
 * fetch has enumerated it (`completeness`). A failed or timed-out fetch is
 * not "none", and neither is `pending` from a local mark made before any
 * fetch landed: keep holding until a fetch succeeds. */
export function nipRsSettled(sync: ReadSyncSnapshot) {
  return sync.capability === "unsupported" || sync.completeness !== "unknown";
}

/** The relay's row for this conversation, if it lists one. */
const conversationRow = (rows: ActivityState["rows"], id: string) =>
  ["channel", "dm", "solo"]
    .map((name) => rows.get(`${name}:${id}`))
    .find((row) => row !== undefined);

/** Whether NIP-RS stores any read position or unread override at all. With
 * none, nothing can be carried, whatever the evidence shows. */
const storesAny = (state: ReadState) =>
  Object.keys(state.frontiers).length > 0 ||
  Object.keys(state.overrides).length > 0;

type Listed = Readonly<{
  id: string;
  dm: boolean;
  /** The cached relay row if present; absent for channels past the row cap or
   * not yet listed, which still carry NIP-RS unreads and listed threads. */
  row: ActivityRow | undefined;
  /** The threads the relay lists in this channel. */
  threads: readonly ActivityRow[];
  snapshot: UnreadSnapshot;
}>;

/** Every active member channel from `source.channels()` (already excluding
 * archived, hidden, huddle, and non-member channels), paired with its optional
 * cached relay row, listed threads and NIP-RS evidence. */
function listedEvidence(source: CarryoverSource, store: ActivityStore) {
  const rows = store.snapshot().rows;
  const threads = new Map<string, ActivityRow[]>();
  for (const row of rows.values()) {
    if (row.kind !== "thread") continue;
    let list = threads.get(row.channelId);
    if (!list) {
      list = [];
      threads.set(row.channelId, list);
    }
    list.push(row);
  }
  const listed: Listed[] = [];
  for (const { id, dm } of source.channels()) {
    listed.push({
      id,
      dm,
      row: conversationRow(rows, id),
      threads: threads.get(id) ?? [],
      snapshot: source.base.snapshot({ kind: "channel", channelId: id }),
    });
  }
  return listed;
}

type LookupIndex = Readonly<{
  pending: ReadonlySet<string>;
  failed: ReadonlySet<string>;
}>;

/** What the evidence shows for this channel is all there is to know: it is
 * not stale, a repair sampled it or sampled others and found nothing here,
 * no thread lookup is pending or failed, and its local history is complete
 * (`!cutOff`). */
const evidenceDecides = (
  source: CarryoverSource,
  { id, snapshot }: Listed,
  sampled: boolean,
  lookups: LookupIndex,
) =>
  snapshot.freshness !== "stale" &&
  !source.cutOff(id) &&
  !lookups.pending.has(id) &&
  !lookups.failed.has(id) &&
  (snapshot.sampled || (sampled && snapshot.coverage === "unknown"));

/** The newest of the read positions that are known, if any. */
const newest = (...times: (number | undefined)[]) => {
  const known = times.filter((time) => time !== undefined);
  return known.length ? Math.max(...known) : undefined;
};

const afterFrontierKey = (
  channelId: string,
  since: number,
  previewId: string,
  muted: boolean,
) => `${channelId}:${since}:${previewId}:${muted ? 1 : 0}`;

/** Whether `row.preview` is covered ONLY individually (by its matching thread's
 * read position or a per-message `msg:` / `seen:msg:` receipt) while the
 * channel's own frontier/floor is older, so an older unread channel post may
 * sit behind the covered preview. */
function previewCoveredIndividually(
  state: ReadState,
  { id, row, threads }: Pick<Listed, "id" | "row" | "threads">,
  floor: number,
) {
  const preview = row?.preview;
  if (!preview) {
    return {
      channelThrough: undefined as number | undefined,
      coveredIndividually: false,
    };
  }
  const channelThrough = newest(ownValue(state.frontiers, id), floor);
  if (channelThrough !== undefined && preview.createdAt <= channelThrough) {
    return { channelThrough, coveredIndividually: false };
  }
  const matchingThread = threads.find(
    (thread) => thread.preview?.id === preview.id,
  );
  const threadThrough = matchingThread
    ? newest(
        effectiveFrontier(state, `msg:${preview.id}`, id, matchingThread.id),
        ownValue(state.frontiers, `thread-activity:${matchingThread.id}`),
      )
    : undefined;
  const msgFrontier = ownValue(state.frontiers, `msg:${preview.id}`);
  const coveredByMsg =
    msgFrontier !== undefined && preview.createdAt <= msgFrontier;
  const coveredBySeenMsg =
    ownValue(state.frontiers, `seen:msg:${preview.id}`) !== undefined;
  const coveredByThread =
    matchingThread !== undefined &&
    threadThrough !== undefined &&
    preview.createdAt <= threadThrough;
  return {
    channelThrough,
    coveredIndividually: coveredByThread || coveredByMsg || coveredBySeenMsg,
  };
}

/** Consecutive successful empty preview reads before a missing preview ID
 * settles conservatively as not unread (preventing infinite retries on a
 * deleted preview). */
const EMPTY_PREVIEW_LIMIT = 3;

const previewTargetKey = (
  channelId: string,
  messageId: string,
  rootId?: string,
) => `${channelId}:${messageId}:${rootId ?? ""}`;

/** The relay row decides a channel the evidence cannot; returns `undefined`
 * whenever unretained evidence or an individually covered preview must be
 * read from the relay before deciding. */
function timelineUnread(
  source: CarryoverSource,
  state: ReadState,
  { id, dm, row, threads }: Listed,
  muted: ReadonlySet<string>,
  afterFrontier?: ReadonlyMap<string, boolean>,
  missingPreviews?: ReadonlySet<string>,
): boolean | undefined {
  const frontier = ownValue(state.frontiers, id);
  if (overrideActive(ownValue(state.overrides, id), frontier)) return true;
  if (!row) return undefined;
  const { preview } = row;
  if (!preview) return false;
  if (preview.pubkey === source.viewer) return false;
  const channelMuted = muted.has(id);
  const floor = source.readFloor();
  const { channelThrough, coveredIndividually } = previewCoveredIndividually(
    state,
    { id, row, threads },
    floor,
  );
  const retained = source.sharedPreviewUnread(
    id,
    preview.id,
    undefined,
    channelMuted,
  );
  if (retained === true) return true;
  if (coveredIndividually) {
    const key = afterFrontierKey(
      id,
      channelThrough ?? 0,
      preview.id,
      channelMuted,
    );
    return afterFrontier?.get(key);
  }
  if (retained === false) return false;
  if (missingPreviews?.has(previewTargetKey(id, preview.id))) return false;
  if (channelThrough !== undefined && preview.createdAt <= channelThrough)
    return false;
  // Muted stream channels and `seen:`/`activity:` cuts need the actual preview
  // event to distinguish mentions from ordinary posts; leave undecided instead
  // of falling back to timestamps or the mute guard.
  if (!dm && channelMuted) return undefined;
  const ordinaryCut = newest(
    ownValue(state.frontiers, `seen:${id}`),
    ownValue(state.frontiers, `activity:${id}`),
  );
  if (ordinaryCut !== undefined && preview.createdAt <= ordinaryCut)
    return undefined;
  return true;
}

/** A listed thread's newest reply against NIP-RS; returns `undefined` when an
 * unretained preview (or DM root) must be read before deciding. */
function threadUnread(
  source: CarryoverSource,
  state: ReadState,
  row: ActivityRow,
  missingPreviews?: ReadonlySet<string>,
): boolean | undefined {
  const { preview } = row;
  if (!preview) return false;
  if (preview.pubkey === source.viewer) return false;
  const retained = source.sharedPreviewUnread(
    row.channelId,
    preview.id,
    row.id,
  );
  if (retained !== undefined) return retained;
  if (missingPreviews?.has(previewTargetKey(row.channelId, preview.id, row.id)))
    return false;
  const channelOverride = overrideActive(
    ownValue(state.overrides, row.channelId),
    ownValue(state.frontiers, row.channelId),
  );
  if (channelOverride) return undefined;
  const floor = source.readFloor();
  const through = newest(
    effectiveFrontier(state, `msg:${preview.id}`, row.channelId, row.id),
    ownValue(state.frontiers, `thread-activity:${row.id}`),
    floor,
  );
  if (through !== undefined && preview.createdAt <= through) return false;
  return undefined;
}

/** The channel's timeline when evidence cannot decide it. */
function timelineVerdict(
  source: CarryoverSource,
  state: ReadState,
  channel: Listed,
  muted: ReadonlySet<string>,
  precomputedSharedUnread?: boolean,
  afterFrontier?: ReadonlyMap<string, boolean>,
  missingPreviews?: ReadonlySet<string>,
) {
  if (channel.snapshot.manual !== "none") return true;
  if (!channelStored(source, state, channel)) return false;
  const { id, dm } = channel;
  const sharedUnread =
    precomputedSharedUnread ??
    source.sharedChannelUnread(id, dm, muted.has(id));
  return sharedUnread
    ? true
    : timelineUnread(
        source,
        state,
        channel,
        muted,
        afterFrontier,
        missingPreviews,
      );
}

/** The listed threads NIP-RS holds state for and shows no unread reply in,
 * when evidence cannot decide them. */
function threadVerdicts(
  source: CarryoverSource,
  state: ReadState,
  { id, threads }: Listed,
  missingPreviews?: ReadonlySet<string>,
) {
  const unread = source.sharedUnreadThreads(id);
  return threads
    .filter((row) => !unread.has(row.id) && threadStored(state, id, row.id))
    .map((row) => ({
      row,
      unread: threadUnread(source, state, row, missingPreviews),
    }));
}

/** Whether repair and thread lookups have settled enough to evaluate channels
 * (and fetch any cut-off previews / post-frontier messages). */
function repairAndLookupsReady(source: CarryoverSource, store: ActivityStore) {
  const state = source.readState();
  if (!storesAny(state)) return true;
  const channels = listedEvidence(source, store);
  if (channels.some(({ snapshot }) => snapshot.freshness === "stale"))
    return false;
  const sampled = source.sampled();
  const lookups = source.lookupState(channels.map((channel) => channel.id));
  return channels.every((channel) => {
    if (lookups.pending.has(channel.id) || lookups.failed.has(channel.id))
      return false;
    return (
      evidenceDecides(source, channel, sampled, lookups) ||
      source.cutOff(channel.id)
    );
  });
}

/** Every channel the relay lists can be decided: mutes are confirmed, none is
 * stale, no thread lookup is pending or failed, and a repair has sampled (or a
 * cut-off channel has resolved all ambiguous previews / after-frontier reads). */
export function evidenceReady(
  source: CarryoverSource,
  store: ActivityStore,
  muted: ReadonlySet<string> | undefined = source.muted(),
  afterFrontier?: ReadonlyMap<string, boolean>,
  missingPreviews?: ReadonlySet<string>,
) {
  const state = source.readState();
  if (!storesAny(state)) return true;
  if (!muted) return false;
  const channels = listedEvidence(source, store);
  if (channels.some(({ snapshot }) => snapshot.freshness === "stale"))
    return false;
  const sampled = source.sampled();
  const lookups = source.lookupState(channels.map((channel) => channel.id));
  return channels.every((channel) => {
    if (lookups.pending.has(channel.id) || lookups.failed.has(channel.id))
      return false;
    if (evidenceDecides(source, channel, sampled, lookups)) return true;
    return (
      source.cutOff(channel.id) &&
      // An evicted/unlisted cut-off channel has no relay row to provide a
      // preview after the fill completes; proceed with positive local evidence
      // instead of holding all read marks indefinitely.
      (channel.row === undefined ||
        timelineVerdict(
          source,
          state,
          channel,
          muted,
          undefined,
          afterFrontier,
          missingPreviews,
        ) !== undefined) &&
      threadVerdicts(source, state, channel, missingPreviews).every(
        ({ unread }) => unread !== undefined,
      )
    );
  });
}

/** Whether NIP-RS stores anything for this channel (channel frontier, legacy
 * `activity:<channelId>`, `seen:<channelId>`, active override, or any
 * per-message `msg:<id>` / `seen:msg:<id>` receipt for one of its messages). */
function channelStored(
  source: CarryoverSource,
  state: ReadState,
  channel: Listed,
) {
  const { id: channelId, row, threads } = channel;
  const frontier = ownValue(state.frontiers, channelId);
  if (
    frontier !== undefined ||
    ownValue(state.frontiers, `activity:${channelId}`) !== undefined ||
    ownValue(state.frontiers, `seen:${channelId}`) !== undefined ||
    overrideActive(ownValue(state.overrides, channelId), frontier) ||
    source.hasChannelReceipt(channelId)
  )
    return true;
  const hasReceipt = (messageId: string | undefined) =>
    messageId !== undefined &&
    (ownValue(state.frontiers, `msg:${messageId}`) !== undefined ||
      ownValue(state.frontiers, `seen:msg:${messageId}`) !== undefined);
  return (
    hasReceipt(row?.preview?.id) ||
    threads.some((thread) => hasReceipt(thread.preview?.id))
  );
}

/** The `carry_unread` intents for what NIP-RS shows as unread now: listed
 * channels, and listed threads, that have stored state or explicit marks. */
export function carryIntents(
  source: CarryoverSource,
  store: ActivityStore,
  muted: ReadonlySet<string> | undefined = source.muted(),
  afterFrontier?: ReadonlyMap<string, boolean>,
  missingPreviews?: ReadonlySet<string>,
): ReadIntent[] {
  if (!muted) return [];
  const state = source.readState();
  const channels = listedEvidence(source, store);
  const sampled = source.sampled();
  const lookups = source.lookupState(channels.map((channel) => channel.id));
  return channels.flatMap((channel) => {
    const { id: channelId } = channel;
    if (!isValidActivityChannelId(channelId)) return [];
    const decided = evidenceDecides(source, channel, sampled, lookups);
    const channelMuted = muted.has(channelId);
    const explicitMark = channel.snapshot.manual !== "none";
    const hasStored = channelStored(source, state, channel);
    const sharedUnread =
      explicitMark ||
      (hasStored &&
        source.sharedChannelUnread(channelId, channel.dm, channelMuted));
    const timeline = explicitMark
      ? true
      : decided
        ? hasStored && sharedUnread
        : timelineVerdict(
            source,
            state,
            channel,
            muted,
            sharedUnread,
            afterFrontier,
            missingPreviews,
          ) === true;
    const rowThreads = decided
      ? []
      : threadVerdicts(source, state, channel, missingPreviews)
          .filter(({ unread }) => unread === true)
          .map(({ row }) => row.id);
    const sharedThreadRoots = [...source.sharedUnreadThreads(channelId)];
    const carriedThreads = new Set<string>([
      ...sharedThreadRoots.filter((rootId) =>
        threadStored(state, channelId, rootId),
      ),
      ...source.manualThreads(channelId),
      ...rowThreads,
    ]);
    return [
      ...(timeline ? [carryUnread({ channelId })] : []),
      ...[...carriedThreads].map((rootId) =>
        carryUnread({ channelId, rootId }),
      ),
    ];
  });
}

/** Unretained relay previews (and unretained thread roots) that timestamps
 * alone cannot decide: muted channels newer than frontier, channel previews at
 * or under `seen:`/`activity:`, and thread previews newer than read position or
 * under an active channel override. */
function ambiguousPreviews(
  source: CarryoverSource,
  store: ActivityStore,
  muted: ReadonlySet<string> | undefined,
  missingPreviews?: ReadonlySet<string>,
): { channelId: string; messageId: string; rootId?: string }[] {
  if (!muted) return [];
  const state = source.readState();
  if (!storesAny(state)) return [];
  const floor = source.readFloor();
  const channels = listedEvidence(source, store);
  const sampled = source.sampled();
  const lookups = source.lookupState(channels.map((channel) => channel.id));
  const targets: { channelId: string; messageId: string; rootId?: string }[] =
    [];
  const seenKeys = new Set<string>();
  const add = (channelId: string, messageId: string, rootId?: string) => {
    if (missingPreviews?.has(previewTargetKey(channelId, messageId, rootId)))
      return;
    const key = `${messageId}:${rootId ?? ""}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    targets.push(
      rootId ? { channelId, messageId, rootId } : { channelId, messageId },
    );
  };
  for (const channel of channels) {
    const { id: channelId, row, threads } = channel;
    if (!isValidActivityChannelId(channelId)) continue;
    if (evidenceDecides(source, channel, sampled, lookups)) continue;
    const channelMuted = muted.has(channelId);
    if (
      row?.preview &&
      row.preview.pubkey !== source.viewer &&
      channel.snapshot.manual === "none" &&
      channelStored(source, state, channel) &&
      !overrideActive(
        ownValue(state.overrides, channelId),
        ownValue(state.frontiers, channelId),
      ) &&
      ownValue(state.frontiers, `seen:msg:${row.preview.id}`) === undefined &&
      !source.sharedChannelUnread(channelId, channel.dm, channelMuted) &&
      source.sharedPreviewUnread(
        channelId,
        row.preview.id,
        undefined,
        channelMuted,
      ) === undefined
    ) {
      const { channelThrough, coveredIndividually } =
        previewCoveredIndividually(
          state,
          { id: channelId, row, threads },
          floor,
        );
      if (!coveredIndividually) {
        const ordinaryCut = newest(
          ownValue(state.frontiers, `seen:${channelId}`),
          ownValue(state.frontiers, `activity:${channelId}`),
        );
        const mutedStream = !channel.dm && channelMuted;
        if (
          (channelThrough === undefined ||
            row.preview.createdAt > channelThrough) &&
          (mutedStream ||
            (ordinaryCut !== undefined && row.preview.createdAt <= ordinaryCut))
        ) {
          add(channelId, row.preview.id);
        }
      }
    }
    const unread = source.sharedUnreadThreads(channelId);
    for (const thread of threads) {
      if (
        unread.has(thread.id) ||
        !threadStored(state, channelId, thread.id) ||
        !thread.preview ||
        thread.preview.pubkey === source.viewer ||
        source.sharedPreviewUnread(channelId, thread.preview.id, thread.id) !==
          undefined
      )
        continue;
      const through = newest(
        effectiveFrontier(
          state,
          `msg:${thread.preview.id}`,
          channelId,
          thread.id,
        ),
        ownValue(state.frontiers, `thread-activity:${thread.id}`),
        floor,
      );
      const channelOverride = overrideActive(
        ownValue(state.overrides, channelId),
        ownValue(state.frontiers, channelId),
      );
      if (
        channelOverride ||
        through === undefined ||
        thread.preview.createdAt > through
      ) {
        add(channelId, thread.preview.id, thread.id);
      }
    }
  }
  return targets;
}

/** Cut-off channels whose broadcast preview is covered only by its matching
 * thread's read position while the channel frontier is older, needing one read
 * after the channel frontier via `hasUnreadAfter`. */
function afterFrontierTargets(
  source: CarryoverSource,
  store: ActivityStore,
  muted: ReadonlySet<string> | undefined,
  cached: ReadonlyMap<string, boolean>,
): {
  channelId: string;
  since: number;
  excludeMessageId: string;
  muted: boolean;
  key: string;
}[] {
  if (!muted) return [];
  const state = source.readState();
  if (!storesAny(state)) return [];
  const floor = source.readFloor();
  const channels = listedEvidence(source, store);
  const sampled = source.sampled();
  const lookups = source.lookupState(channels.map((channel) => channel.id));
  const targets: {
    channelId: string;
    since: number;
    excludeMessageId: string;
    muted: boolean;
    key: string;
  }[] = [];
  for (const channel of channels) {
    const { id: channelId, row, threads } = channel;
    if (!isValidActivityChannelId(channelId)) continue;
    if (evidenceDecides(source, channel, sampled, lookups)) continue;
    if (!source.cutOff(channelId)) continue;
    if (
      !row?.preview ||
      row.preview.pubkey === source.viewer ||
      channel.snapshot.manual !== "none" ||
      !channelStored(source, state, channel) ||
      overrideActive(
        ownValue(state.overrides, channelId),
        ownValue(state.frontiers, channelId),
      )
    )
      continue;
    const channelMuted = muted.has(channelId);
    if (source.sharedChannelUnread(channelId, channel.dm, channelMuted))
      continue;
    if (
      source.sharedPreviewUnread(
        channelId,
        row.preview.id,
        undefined,
        channelMuted,
      ) === true
    )
      continue;
    const { channelThrough, coveredIndividually } = previewCoveredIndividually(
      state,
      { id: channelId, row, threads },
      floor,
    );
    if (!coveredIndividually) continue;
    const since = channelThrough ?? 0;
    const key = afterFrontierKey(
      channelId,
      since,
      row.preview.id,
      channelMuted,
    );
    if (cached.has(key)) continue;
    targets.push({
      channelId,
      since,
      excludeMessageId: row.preview.id,
      muted: channelMuted,
      key,
    });
  }
  return targets;
}

const carryUnread = (target: ActivityTarget): ReadIntent => ({
  type: "carry_unread",
  target,
});

const threadStored = (state: ReadState, channelId: string, rootId: string) =>
  effectiveFrontier(state, `thread:${rootId}`, channelId) !== undefined ||
  ownValue(state.frontiers, `thread-activity:${rootId}`) !== undefined ||
  overrideActive(
    ownValue(state.overrides, channelId),
    ownValue(state.frontiers, channelId),
  );

type SetState = Extract<ReadIntent, { type: "set_state" }>;

/** `set_state` muted for every channel in sidebar `muted` preferences unless a
 * cached relay row already shows it muted, so channels past the 5,000-row cap
 * or still loading are moved too. Never sends `default`: a mute the relay
 * holds that preferences lack was set elsewhere and the move must not undo it. */
export function muteIntents(
  muted: ReadonlySet<string>,
  store: ActivityStore,
): SetState[] {
  const rows = store.snapshot().rows;
  const intents: SetState[] = [];
  for (const channelId of muted) {
    if (!isValidActivityChannelId(channelId)) continue;
    const row = conversationRow(rows, channelId);
    if (row?.muted) continue;
    intents.push({
      type: "set_state",
      target: { channelId },
      state: "muted",
    });
  }
  return intents;
}

/** Sends `intents`, re-sending only those whose outcome is unknown on a 200
 * response, and stopping immediately on any failed HTTP request or `Retry-After`
 * wait so the caller honours backoff and rate limits without replaying
 * already-applied batches. */
async function settle<T extends ReadIntent>(
  store: ActivityStore,
  intents: readonly T[],
): Promise<{
  done: boolean;
  remaining: readonly T[];
  applied: readonly T[];
  retryAfterMs: number;
}> {
  let left = intents;
  const applied: T[] = [];
  for (let attempt = 0; attempt < ATTEMPTS && left.length; attempt++) {
    const { outcomes, retryAfterMs, failed } = await store.carry(left);
    const next: T[] = [];
    left.forEach((intent, index) => {
      const outcome = outcomes[index];
      if (outcome === "applied") applied.push(intent);
      else if (!outcome || outcome === "unknown") next.push(intent);
    });
    left = next;
    if (failed || retryAfterMs > 0)
      return { done: false, remaining: left, applied, retryAfterMs };
  }
  return { done: !left.length, remaining: left, applied, retryAfterMs: 0 };
}

/** The sidebar mutes, once the move can run: a read of the relay list has
 * succeeded this session, NIP-RS has settled and the mutes are known. */
function readyMutes(
  source: CarryoverSource,
  store: ActivityStore,
  readConfirmedMuted: () => ReadonlySet<string> | undefined,
) {
  if (store.relayStatus !== "ready" || !store.isRefreshed) return;
  if (!nipRsSettled(source.base.sync())) return;
  store.setNipRsSettled(true);
  return readConfirmedMuted();
}

const CARRY_BACKOFF_MS = 2_000;
const CARRY_BACKOFF_MAX_MS = 5 * 60_000;

type MoveOutcome = { kind: "done" } | { kind: "retry"; retryAfterMs: number };

/*
 * Mute state records across the two phases (distinct lifecycles, no overlap):
 * - `store.pendingMutes` (persisted in ActivityFlagStorage): crash/restart
 *   safety net for mute changes not yet confirmed on the relay (survives quit
 *   during backoff, stale reads, or in-flight writes).
 * - `PendingMove.sentMutes` (ephemeral, one-time initial migration only):
 *   channels dispatched as `"muted"` before `settleMutes()`, so an unmute
 *   during backoff reverses them and already-applied unlisted channels are not
 *   replayed.
 * - `MuteFollower.unsettled` (ephemeral, post-migration only): maps channels
 *   with an `"unknown"` write outcome to the pre-sync `sinceReadStarted` so a
 *   stale cached row or pre-write read cannot prematurely settle them.
 * - `MuteFollower.written` (ephemeral, post-migration only): last `"applied"`
 *   state written in this session, preventing both premature settlement on an
 *   immediate reversal and duplicate writes after an empty `since` read.
 */
type PendingMove = {
  mutes: readonly SetState[] | undefined;
  /** Whether the initial confirmed sidebar mute baseline has been seeded into
   * `sentMutes` (captured on the first confirmed sidebar snapshot even before
   * activity/NIP-RS reads settle). */
  baselineSeeded: boolean;
  /** Channels already dispatched as `"muted"` (or present in the initial
   * confirmed sidebar mute baseline) during this move, so an unmute during
   * initial startup or backoff reverses them and persists across restart
   * without ever touching remote-only mutes. */
  sentMutes: Set<string>;
  carries: readonly ReadIntent[] | undefined;
  /** Scopes (`channelId/rootId`) carried as unread by this move, passed to
   * `store.settleCarryover()` so startup-restored `mark_through` intents never
   * undo a carried unread after restart. */
  carriedScopes: Set<string>;
  /** Cached `hasUnreadAfter` results for cut-off channels whose preview is
   * covered only individually while the channel frontier is older. */
  afterFrontier: Map<string, boolean>;
  /** Consecutive successful empty `resolvePreviews` counts per target key. */
  emptyPreviews: Map<string, number>;
  /** Targets absent after `EMPTY_PREVIEW_LIMIT` consecutive successful reads. */
  missingPreviews: Set<string>;
};

/** Reconciles in-progress carryover mute intents against current preferences
 * and persists any reversal (`"default"`) immediately so quitting mid-backoff
 * still reverses the mute after restart. */
function reconcilePendingMutes(
  muted: ReadonlySet<string>,
  store: ActivityStore,
  pending: PendingMove,
  includeNew = false,
): SetState[] | undefined {
  if (
    !includeNew &&
    !pending.mutes &&
    pending.sentMutes.size === 0 &&
    store.pendingMutes.size === 0
  )
    return undefined;
  const rows = store.snapshot().rows;
  const byChannel = new Map<string, SetState>();
  for (const intent of pending.mutes ?? []) {
    const id = intent.target.channelId;
    if (muted.has(id)) {
      byChannel.set(
        id,
        intent.state === "muted"
          ? intent
          : { type: "set_state", target: { channelId: id }, state: "muted" },
      );
      store.clearPendingMute(id);
    } else if (pending.sentMutes.has(id) || store.pendingMutes.has(id)) {
      byChannel.set(
        id,
        intent.state === "default"
          ? intent
          : { type: "set_state", target: { channelId: id }, state: "default" },
      );
      store.setPendingMute(id, "default");
    }
  }
  for (const id of pending.sentMutes) {
    if (muted.has(id) || byChannel.has(id)) continue;
    byChannel.set(id, {
      type: "set_state",
      target: { channelId: id },
      state: "default",
    });
    store.setPendingMute(id, "default");
  }
  for (const [id] of store.pendingMutes) {
    if (byChannel.has(id)) continue;
    const wantedState: SetState["state"] = muted.has(id) ? "muted" : "default";
    const row = conversationRow(rows, id);
    if (
      store.isRefreshed &&
      store.relayStatus === "ready" &&
      row &&
      row.muted === (wantedState === "muted")
    ) {
      store.clearPendingMute(id);
      continue;
    }
    byChannel.set(id, {
      type: "set_state",
      target: { channelId: id },
      state: wantedState,
    });
    store.setPendingMute(id, wantedState);
  }
  // Include any newly muted channel added while retrying or finishing the
  // initial mute move, skipping channels already dispatched in an earlier batch.
  if (pending.mutes || includeNew) {
    for (const intent of muteIntents(muted, store)) {
      const id = intent.target.channelId;
      if (!byChannel.has(id) && !pending.sentMutes.has(id))
        byChannel.set(id, intent);
    }
  }
  const reconciled = [...byChannel.values()];
  if (pending.mutes !== undefined) pending.mutes = reconciled;
  return reconciled;
}

async function move(
  source: CarryoverSource,
  store: ActivityStore,
  pending: PendingMove,
  isClosed: () => boolean,
  readConfirmedMuted: () => ReadonlySet<string> | undefined,
  onMutesApplied?: (applied: readonly SetState[]) => void,
): Promise<MoveOutcome> {
  await source.base.ensure().catch(() => {});
  if (isClosed()) return { kind: "done" };
  const initialMuted = readyMutes(source, store, readConfirmedMuted);
  if (!initialMuted) return { kind: "done" };
  if (!store.isMutesMoved && !pending.baselineSeeded) {
    pending.baselineSeeded = true;
    for (const id of initialMuted)
      if (isValidActivityChannelId(id)) pending.sentMutes.add(id);
  }
  while (!store.isMutesMoved && !isClosed()) {
    const muted = readConfirmedMuted();
    if (!muted) return { kind: "done" };
    const batch =
      pending.mutes !== undefined
        ? (reconcilePendingMutes(muted, store, pending) ?? [])
        : (() => {
            const initial = new Map<string, SetState>();
            for (const intent of muteIntents(muted, store))
              initial.set(intent.target.channelId, intent);
            for (const intent of reconcilePendingMutes(muted, store, pending) ??
              [])
              initial.set(intent.target.channelId, intent);
            return [...initial.values()];
          })();
    for (const intent of batch) {
      if (intent.state === "muted")
        pending.sentMutes.add(intent.target.channelId);
    }
    const res = await settle(store, batch);
    if (res.applied.length) {
      for (const intent of res.applied)
        store.clearPendingMute(intent.target.channelId, intent.state);
      onMutesApplied?.(res.applied);
    }
    // Clear persisted pendingMutes for every settled intent, and retire
    // settled reversals from `sentMutes` so they are never re-emitted.
    const remainingIds = new Set(res.remaining.map((i) => i.target.channelId));
    for (const intent of batch) {
      if (!remainingIds.has(intent.target.channelId)) {
        store.clearPendingMute(intent.target.channelId, intent.state);
        if (intent.state === "default")
          pending.sentMutes.delete(intent.target.channelId);
      }
    }
    if (!res.done) {
      pending.mutes = res.remaining;
      const latestMuted = readConfirmedMuted();
      if (latestMuted) reconcilePendingMutes(latestMuted, store, pending);
      return { kind: "retry", retryAfterMs: res.retryAfterMs };
    }
    // Preferences may have changed (either a reversal or a newly added mute)
    // while the final mute batch was in flight; settle them before finishing.
    pending.mutes = undefined;
    const latestMuted = readConfirmedMuted();
    if (!latestMuted) return { kind: "done" };
    const followUp = reconcilePendingMutes(latestMuted, store, pending, true);
    if (followUp?.length) {
      pending.mutes = followUp;
      continue;
    }
    pending.sentMutes.clear();
    store.settleMutes();
  }
  if (isClosed() || !source.confirmed()) return { kind: "done" };
  let carryBatch = pending.carries;
  if (!carryBatch) {
    const confirmedMutes = readConfirmedMuted();
    if (!confirmedMutes) return { kind: "done" };
    // Wait passively on engine signals (`subscribeEvidence`, `subscribeRoster`,
    // `subscribeSync`, `store.subscribe`) until repair and thread lookups settle.
    if (!repairAndLookupsReady(source, store)) return { kind: "done" };
    const needPreviews = ambiguousPreviews(
      source,
      store,
      confirmedMutes,
      pending.missingPreviews,
    );
    if (needPreviews.length) {
      const ok = await source.resolvePreviews(needPreviews).catch(() => false);
      if (isClosed()) return { kind: "done" };
      if (!ok) return { kind: "retry", retryAfterMs: 0 };
      const postMutes = readConfirmedMuted();
      for (const target of needPreviews) {
        const key = previewTargetKey(
          target.channelId,
          target.messageId,
          target.rootId,
        );
        const resolved = source.sharedPreviewUnread(
          target.channelId,
          target.messageId,
          target.rootId,
          postMutes?.has(target.channelId) ?? false,
        );
        if (resolved !== undefined) {
          pending.emptyPreviews.delete(key);
          pending.missingPreviews.delete(key);
        } else {
          const count = (pending.emptyPreviews.get(key) ?? 0) + 1;
          if (count >= EMPTY_PREVIEW_LIMIT) {
            pending.emptyPreviews.delete(key);
            pending.missingPreviews.add(key);
          } else {
            pending.emptyPreviews.set(key, count);
          }
        }
      }
    }
    const afterMutes = readConfirmedMuted();
    if (!afterMutes) return { kind: "done" };
    const needAfter = afterFrontierTargets(
      source,
      store,
      afterMutes,
      pending.afterFrontier,
    );
    for (const target of needAfter) {
      if (isClosed()) return { kind: "done" };
      const found = await source
        .hasUnreadAfter(
          target.channelId,
          target.since,
          target.excludeMessageId,
          target.muted,
        )
        .catch(() => undefined);
      if (isClosed()) return { kind: "done" };
      if (found === undefined) return { kind: "retry", retryAfterMs: 0 };
      pending.afterFrontier.set(target.key, found);
    }
    const finalMutes = readConfirmedMuted();
    if (!finalMutes) return { kind: "done" };
    if (
      !evidenceReady(
        source,
        store,
        finalMutes,
        pending.afterFrontier,
        pending.missingPreviews,
      )
    ) {
      // If a fresh repair/lookup is now pending, wait passively for its signal;
      // otherwise an empty preview read left a channel undecided — retry with backoff.
      return repairAndLookupsReady(source, store)
        ? { kind: "retry", retryAfterMs: 0 }
        : { kind: "done" };
    }
    carryBatch = carryIntents(
      source,
      store,
      finalMutes,
      pending.afterFrontier,
      pending.missingPreviews,
    );
    for (const intent of carryBatch) {
      pending.carriedScopes.add(
        `${intent.target.channelId}/${intent.target.rootId ?? ""}`,
      );
    }
  }
  const res = await settle(store, carryBatch);
  if (!res.done) {
    pending.carries = res.remaining;
    return { kind: "retry", retryAfterMs: res.retryAfterMs };
  }
  pending.carries = undefined;
  store.settleCarryover(pending.carriedScopes);
  return { kind: "done" };
}

export function carryBackoff(failures: number, random: () => number) {
  return (
    Math.min(CARRY_BACKOFF_MAX_MS, CARRY_BACKOFF_MS * 2 ** failures) *
    (0.5 + random() / 2)
  );
}

const due = (
  source: CarryoverSource,
  store: ActivityStore,
  readConfirmedMuted: () => ReadonlySet<string> | undefined,
) => !store.isCarried && !!readyMutes(source, store, readConfirmedMuted);

/** Runs the one-time NIP-RS carryover once ready: mutes first (`set_state`),
 * then `carry_unread` for every NIP-RS-unread channel and listed thread,
 * retrying unknowns (honouring `Retry-After`) until every outcome is known,
 * then opening the write hold via `store.settleCarryover()`. */
export function createCarryover(
  source: CarryoverSource,
  store: ActivityStore,
  random: () => number = Math.random,
  onMutesApplied?: (applied: readonly SetState[]) => void,
  confirmedMuted?: () => ReadonlySet<string> | undefined,
) {
  let running: Promise<void> | undefined;
  let again = false;
  let failures = 0;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const readConfirmedMuted = () => confirmedMuted?.() ?? source.muted();
  const pending: PendingMove = {
    mutes: undefined,
    baselineSeeded: false,
    sentMutes: new Set(),
    carries: undefined,
    carriedScopes: new Set(),
    afterFrontier: new Map(),
    emptyPreviews: new Map(),
    missingPreviews: new Set(),
  };
  const trackMutePreferences = () => {
    if (closed || store.isMutesMoved) return;
    const muted = readConfirmedMuted();
    if (!muted) return;
    if (!pending.baselineSeeded) {
      pending.baselineSeeded = true;
      for (const id of muted)
        if (isValidActivityChannelId(id)) pending.sentMutes.add(id);
    }
    reconcilePendingMutes(muted, store, pending);
  };
  // Seed baseline immediately if confirmed preferences are already loaded.
  trackMutePreferences();
  async function attempt() {
    if (!due(source, store, readConfirmedMuted)) return;
    const moved = await move(
      source,
      store,
      pending,
      () => closed,
      readConfirmedMuted,
      onMutesApplied,
    );
    if (moved.kind === "done" || closed) {
      failures = 0;
      return;
    }
    waiting = setTimeout(
      () => {
        waiting = undefined;
        void carryover.run();
      },
      Math.max(moved.retryAfterMs, carryBackoff(failures++, random)),
    );
  }
  const carryover = {
    trackMutePreferences,
    run() {
      if (closed) return Promise.resolve();
      // Even while waiting for initial reads or a retry backoff, reconcile
      // confirmed mute changes immediately so reversals survive any app quit.
      trackMutePreferences();
      if (waiting) return Promise.resolve();
      if (running) {
        again = true;
        return running;
      }
      running = attempt().finally(() => {
        running = undefined;
        if (!closed && again && !waiting && !store.isCarried) {
          again = false;
          void carryover.run();
        }
      });
      return running;
    },
    dispose() {
      closed = true;
      clearTimeout(waiting);
    },
  };
  return carryover;
}

/** After mutes have moved, only preference changes made after the baseline are
 * sent with `set_state`, so a mute set on another device is never undone by
 * stale preferences. An unknown outcome stays unsettled until either a resend
 * gets a known outcome or a post-write `since` read confirms the relay row. */
export function followMutes(
  store: ActivityStore,
  muted: () => ReadonlySet<string> | undefined,
  random: () => number = Math.random,
) {
  const follower = new MuteFollower(store, muted, random);
  return Object.assign(follower.follow, {
    hasUnsettled: () => follower.hasUnsettled(),
    seedApplied: (applied: readonly SetState[]) =>
      follower.seedApplied(applied),
    dispose: () => follower.dispose(),
  });
}

const relayListsMoved = (store: ActivityStore) =>
  store.isMutesMoved && store.isRefreshed && store.relayStatus === "ready";

class MuteFollower {
  private running = false;
  private again = false;
  private failures = 0;
  private baseline: Set<string> | undefined;
  /** Channels whose last write outcome was `"unknown"`, mapped to the
   * `sinceReadStarted` count when that unknown outcome arrived so neither a
   * stale cached row nor an overlapping pre-write read can prematurely settle
   * a reversed preference. */
  private readonly unsettled = new Map<string, number>();
  /** Last state confirmed written by an `"applied"` response, so a reversed
   * preference never settles against a stale cached row before the post-write
   * `since` read lands (e.g. when the write response omitted `rows`). */
  private readonly written = new Map<string, SetState["state"]>();
  /** Reused `set_state` intent objects per channel until settled or reversed,
   * so `ActivityStore.countedUnknown` counts an unresolved mute once across
   * backoff retries rather than once per retry attempt. */
  private readonly pendingIntents = new Map<string, SetState>();
  /** Channels whose pending mute was recorded in this session (not restored
   * from a prior session), so only in-session undispatched changes are cleared
   * if preferences revert to baseline before a write. */
  private readonly recordedThisSession = new Set<string>();
  private waiting: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(
    private readonly store: ActivityStore,
    private readonly muted: () => ReadonlySet<string> | undefined,
    private readonly random: () => number,
  ) {
    const initial = muted();
    if (initial) this.baseline = new Set(initial);
  }

  follow = () => {
    if (this.closed) return;
    if (this.waiting) {
      // Persist preference changes for other channels immediately so quitting
      // during a Retry-After backoff never loses them on restart.
      this.recordPendingChanges();
      return;
    }
    if (this.running) {
      this.again = true;
      this.recordPendingChanges();
      return;
    }
    const changes = this.changes();
    if (changes.length) this.start(changes);
    else this.failures = 0;
  };

  private recordPendingChanges() {
    const muted = this.muted();
    if (!muted) return;
    this.baseline ??= new Set(muted);
    if (!this.store.isMutesMoved) return;
    const candidates = new Set<string>([
      ...muted,
      ...this.baseline,
      ...this.unsettled.keys(),
      ...this.store.pendingMutes.keys(),
    ]);
    for (const channelId of candidates) {
      const wanted = muted.has(channelId);
      if (wanted === this.baseline.has(channelId)) {
        // If a write for this channel is already in flight, persist the
        // reversal immediately so quitting before its response arrives still
        // reverses it on restart. Only clear an undispatched in-session entry.
        if (this.pendingIntents.has(channelId)) {
          if (isValidActivityChannelId(channelId))
            this.store.setPendingMute(channelId, wanted ? "muted" : "default");
        } else if (
          this.recordedThisSession.has(channelId) &&
          !this.unsettled.has(channelId) &&
          this.store.pendingMutes.has(channelId)
        ) {
          this.recordedThisSession.delete(channelId);
          this.store.clearPendingMute(channelId);
        } else if (
          !this.recordedThisSession.has(channelId) &&
          this.store.pendingMutes.has(channelId) &&
          isValidActivityChannelId(channelId)
        ) {
          // Restored entry toggled away and back to baseline before first sync:
          // keep it persisted with the latest desired state.
          this.store.setPendingMute(channelId, wanted ? "muted" : "default");
        }
        continue;
      }
      if (!isValidActivityChannelId(channelId)) continue;
      if (!this.store.pendingMutes.has(channelId))
        this.recordedThisSession.add(channelId);
      this.store.setPendingMute(channelId, wanted ? "muted" : "default");
    }
  }

  hasUnsettled() {
    return this.unsettled.size > 0;
  }

  /** Seeds applied states from the initial one-time mute migration so an
   * immediate reversal before the post-write `since` read lands cannot settle
   * against a stale cached row. */
  seedApplied(applied: readonly SetState[]) {
    if (!applied.length) return;
    this.baseline ??= new Set(this.muted() ?? []);
    for (const { target, state } of applied) {
      this.written.set(target.channelId, state);
      if (state === "muted") this.baseline.add(target.channelId);
      else this.baseline.delete(target.channelId);
    }
  }

  dispose() {
    this.closed = true;
    clearTimeout(this.waiting);
  }

  private settle(
    channelId: string,
    state: SetState["state"],
    written?: SetState["state"],
    forceClearPending = false,
  ) {
    this.unsettled.delete(channelId);
    this.pendingIntents.delete(channelId);
    this.recordedThisSession.delete(channelId);
    this.store.clearPendingMute(
      channelId,
      forceClearPending ? undefined : state,
    );
    if (written) this.written.set(channelId, written);
    else this.written.delete(channelId);
    if (state === "muted") this.baseline?.add(channelId);
    else this.baseline?.delete(channelId);
  }

  private intentFor(channelId: string, state: SetState["state"]): SetState {
    this.store.setPendingMute(channelId, state);
    const existing = this.pendingIntents.get(channelId);
    if (existing && existing.state === state) return existing;
    const next: SetState = {
      type: "set_state",
      target: { channelId },
      state,
    };
    this.pendingIntents.set(channelId, next);
    return next;
  }

  private changes(): SetState[] {
    const muted = this.muted();
    if (!muted) return [];
    this.baseline ??= new Set(muted);
    if (!this.store.isMutesMoved) return [];
    if (!relayListsMoved(this.store)) {
      this.recordPendingChanges();
      return [];
    }
    const rows = this.store.snapshot().rows;
    const candidates = new Set<string>([
      ...muted,
      ...this.baseline,
      ...this.unsettled.keys(),
      ...this.store.pendingMutes.keys(),
    ]);
    const intents: SetState[] = [];
    for (const channelId of candidates) {
      const wanted = muted.has(channelId);
      const unsettledAt = this.unsettled.get(channelId);
      const persistedPending = this.store.pendingMutes.has(channelId);
      const changed =
        wanted !== this.baseline.has(channelId) ||
        unsettledAt !== undefined ||
        persistedPending;
      if (!changed) continue;
      const state: SetState["state"] = wanted ? "muted" : "default";
      if (!isValidActivityChannelId(channelId)) {
        this.settle(channelId, state, undefined, true);
        continue;
      }
      const postWriteConfirmed =
        unsettledAt === undefined ||
        this.store.sinceReadCompleted > unsettledAt;
      const lastWritten = this.written.get(channelId);
      const row = conversationRow(rows, channelId);
      if (
        lastWritten === state &&
        postWriteConfirmed &&
        (!row || row.muted === wanted)
      ) {
        this.settle(channelId, state, state, true);
        continue;
      }
      // Unlisted channels (newly joined, row still loading, or evicted past
      // the row cap) cannot settle against a cached row: send `set_state`.
      if (!row) {
        intents.push(this.intentFor(channelId, state));
        continue;
      }
      if (
        wanted !== row.muted ||
        !postWriteConfirmed ||
        (lastWritten !== undefined && lastWritten !== state)
      ) {
        intents.push(this.intentFor(channelId, state));
        continue;
      }
      this.settle(channelId, state, undefined, true);
    }
    return intents;
  }

  private start(changes: readonly SetState[]) {
    this.running = true;
    void this.send(changes).finally(() => {
      this.running = false;
      if (!this.again) return;
      this.again = false;
      this.follow();
    });
  }

  private async send(changes: readonly SetState[]) {
    const result = await this.store.carry(changes).catch(() => ({
      outcomes: [] as readonly IntentOutcome[],
      retryAfterMs: 0,
      failed: true,
      sinceReadStarted: this.store.sinceReadStarted,
    }));
    if (this.closed) return;
    let lost = false;
    const readSeq = result.sinceReadStarted;
    changes.forEach(({ target, state }, index) => {
      const outcome = result.outcomes[index];
      if (outcome && outcome !== "unknown")
        this.settle(
          target.channelId,
          state,
          outcome === "applied" ? state : undefined,
        );
      else {
        lost = true;
        this.written.delete(target.channelId);
        this.unsettled.set(target.channelId, readSeq);
      }
    });
    if (!lost) {
      this.failures = 0;
      return;
    }
    this.waiting = setTimeout(
      () => {
        this.waiting = undefined;
        this.follow();
      },
      Math.max(result.retryAfterMs, carryBackoff(this.failures++, this.random)),
    );
  }
}
