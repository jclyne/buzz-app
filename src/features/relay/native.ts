import {
  artifactIncrementalCapability,
  artifactIncrementalFailure,
  createArtifactIncrementalReader,
} from "./artifact-incremental-reader";
import {
  artifactSummaryCapability,
  createArtifactSummaryReader,
} from "./artifact-summaries";
import {
  ArtifactFrameTooLarge,
  artifactFrameLimit,
  signArtifactWithinFrame,
} from "./artifact-event-limits";
import {
  verifiedProfileAuthority,
  verifiedProfileDiscovery,
} from "./verified-profile";
import { nativeSocket } from "./native-socket";
import { nativeIdentityEnabled } from "../identity/service";
import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { EventTemplate } from "nostr-tools";
import { communityDestination, relayOrigin } from "../communities/destination";
import {
  audioUploadDemuxer,
  isHeic,
  isVoiceNote,
  preparedAudioName,
  videoDemuxer,
} from "./video-preparation";
import {
  hostUpload,
  readUploadResponse,
  UPLOAD_TIMEOUT_MS,
  UploadError,
  UPLOAD_MAX_BYTES,
  validateUploadResult,
  type UploadProgress,
  type UploadUsage,
} from "./attachments";
import {
  createEventVerifier,
  eventDto,
  type RelayEvent,
  type SignatureVerifier,
} from "./events";
import {
  privateTag,
  privateCoordinate,
  parsePrivateRecord,
  type PrivateRecord,
} from "../channel-templates/model";
import { parseEvents, type RelayWriter } from "./transport";
import type { ChannelMedia } from "./store";
import { communityGitRepository } from "../repos/git";
import { validateLifecycleTemplate } from "./channel-lifecycle-protocol";
import {
  isAdminAddition,
  validateMemberAdministrationTemplate,
} from "../channel-members/administration-protocol";
import { validateDetailsTemplate } from "./channel-details-protocol";
import { validateArchiveRequestTemplate } from "./identity-archive-protocol";
import { workflowHost, workflowRunsPath } from "../workflows/http";
import { WORKFLOW_KINDS } from "../workflows/protocol";
import { repoGitHost } from "../repos/git";

import { OLD_EVENT_NOT_FOUND, PublishNotSent, PublishRejected } from "./outbox";

import { readCoordinate, parseReadBlob } from "./read-state-model";
import {
  ACTIVITY_API_BASE,
  activityApiSupported,
  activityFailure,
  intentBody,
} from "./activity-api";
import {
  followCoordinate,
  readStateRefusal,
  type ReadStateSigning,
  type ThreadFollowsSigning,
} from "./read-state-host";
import {
  readSnapshotCommunity,
  readSnapshotFilter,
  parseReadSnapshot,
  readSnapshotText,
} from "./read-state-snapshot";
import {
  memoryAgent,
  memoryListing,
  type MemoryListing,
} from "../agents/memory";
import type { AgentLibrary } from "../agents/library";
import { OBSERVER_KIND, observerFrame } from "../agents/observer";
import { ARTIFACT_KIND } from "../agents/agent-config-artifacts";
import {
  acceptPublish,
  acceptReadStatePublish,
  admitSignedRequest,
  connectSignedTransport,
  type ReadTransport,
  type Signer,
} from "./transport";
import { nativeSidebar } from "./native-sidebar";
import { liveReplayLag } from "./live";
import { scheduledSendLimits as readScheduledSendLimits } from "./scheduled-sends-protocol";
import { readApiFailure, type CommunityRefusal } from "./http-admission";

async function nativeReadInvoke<T>(
  command: string,
  args: Record<string, unknown>,
) {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    // Tauri commands reject with a string; domain health expects an Error.
    throw typeof error === "string" ? new Error(error) : error;
  }
}

export const nativeWriteKinds = [
  48103,
  30078,
  7,
  9,
  1984,
  9000,
  9001,
  30030,
  30175,
  30177,
  30178,
  30315,
  40003,
  // Pin commands: NIP-PM is not advertised; a relay without it refuses them.
  40010,
  40011,
  40100,
  42000,
  45010,
  ...WORKFLOW_KINDS,
] as const;

/** The signed list read, which native also lets a caller cancel. */
const ACTIVITY_READ = `${ACTIVITY_API_BASE}/me/activity?`;
/** Searches and reads native code may abandon. Mirrors `cancellable_read` in
 * `src-tauri/src/relay.rs`. */
const CANCELLABLE_READS = new Set([
  "/query",
  "/profiles/search",
  "/gifs/search",
]);

/** Cancellation stops a native read at once; a dispatched native write may
 * still complete, so it only fences the JS result. */
export async function nativeRelayRequest(
  community: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  const bounded = AbortSignal.any([
    ...(signal ? [signal] : []),
    AbortSignal.timeout(30_000),
  ]);
  bounded.throwIfAborted();
  const activityRead = body === undefined && path.startsWith(ACTIVITY_READ);
  const id =
    (body !== undefined && CANCELLABLE_READS.has(path)) || activityRead
      ? crypto.randomUUID()
      : undefined;
  const cancel = () => {
    invoke("relay_http_cancel", { id }).catch(() => {});
  };
  if (id) bounded.addEventListener("abort", cancel, { once: true });
  try {
    const result = await invoke<{
      status: number;
      headers: Record<string, string>;
      body: string;
    }>("relay_http", {
      community: communityDestination(community).url,
      path,
      method: body === undefined ? "GET" : "POST",
      body: body === undefined ? null : JSON.stringify(body),
      ...(id ? { id } : {}),
    });
    // The shared admission slot stays held until native work settles: at
    // once for a cancelled read, otherwise within its timeout.
    bounded.throwIfAborted();
    const response = nativeResponse(result);
    // Only a signed request speaks for the session, as native decides
    // (`signed_http` in relay.rs): every POST and the viewer's own activity
    // read. A refused unsigned GET says nothing about it.
    const signed = body !== undefined || activityRead;
    if (signed && (response.status === 401 || response.status === 403))
      await announceRefusal(community, response);
    return response;
  } finally {
    if (id) bounded.removeEventListener("abort", cancel);
  }
}

function nativeResponse(result: {
  status: number;
  headers: Record<string, string>;
  body: string;
}): Response {
  return new Response(
    [204, 205, 304].includes(result.status) ? null : result.body,
    { status: result.status, headers: result.headers },
  );
}

/** Relay media through the native `buzz-media` scheme (`src-tauri/src/relay.rs`),
 * which signs each Blossom `get`, including every `Range` request. An image is
 * saved with its `channel`, which forgets it when the channel's messages go.
 * A variant names its `original`, so a copy an older build saved still shows
 * offline. */
export function nativeMediaUrl(
  url: string,
  channel?: string | null,
  original?: string,
): string {
  const query = new URLSearchParams();
  if (channel === null) query.set("cache", "no-store");
  else if (channel) query.set("channel", channel);
  if (original) query.set("original", original);
  const search = query.toString();
  return `${convertFileSrc(url, "buzz-media")}${search ? `?${search}` : ""}`;
}

/** Forgets the images the native `buzz-media` scheme saved for a community. */
export async function clearNativeMedia(community: string) {
  if (!nativeIdentityEnabled()) return;
  await nativeReadInvoke("media_cache_clear", { community });
}

/** Forgets the images the native `buzz-media` scheme saved from a community's
 * channels; undefined where images are not saved. */
export function nativeChannelMedia(
  community: string,
): ChannelMedia | undefined {
  if (!nativeIdentityEnabled()) return undefined;
  const forget = (
    channels: { only: readonly string[] } | { allExcept: readonly string[] },
  ) => nativeReadInvoke<void>("media_cache_forget", { community, channels });
  return {
    forget: (only) => forget({ only }),
    retain: (allExcept) => forget({ allExcept }),
  };
}

/** Bytes of images saved for one community. Undefined where images aren't
 * saved by the app. */
export async function nativeMediaUsage(community: string) {
  if (!nativeIdentityEnabled()) return undefined;
  return nativeReadInvoke<number>("media_cache_usage", {
    community,
  });
}

/** Bounded IPC chunks; native code spools, hashes, signs and streams to `PUT /upload`.
 * Aborting settles at once and tells native code to drop the request. */
async function nativeUpload(
  origin: string,
  file: File,
  signal: AbortSignal,
  preparation?: string,
  progress?: UploadProgress,
  usage?: UploadUsage,
) {
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  let abort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    abort = () => {
      invoke("relay_upload_cancel", { id }).catch(() => {});
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    const send = async () => {
      await invoke("relay_upload_begin", { id, size: file.size });
      signal.throwIfAborted();
      // Acknowledgement supplies backpressure on every platform, including
      // WebKit's JSON IPC fallback. Never read the complete File into JS.
      const chunkSize = 64 * 1024;
      for (let offset = 0; offset < file.size; offset += chunkSize) {
        signal.throwIfAborted();
        const bytes = await file
          .slice(offset, offset + chunkSize)
          .arrayBuffer();
        signal.throwIfAborted();
        await invoke("relay_upload_chunk", bytes, {
          headers: {
            "x-buzz-upload-id": id,
            "x-buzz-upload-offset": String(offset),
          },
        });
      }
      signal.throwIfAborted();
      return invoke<{
        status: number;
        headers: Record<string, string>;
        body: string;
      }>(
        "relay_upload",
        {},
        {
          headers: {
            "x-buzz-upload-id": id,
            "x-buzz-community": origin,
            "x-buzz-content-type": file.type || "application/octet-stream",
            ...(preparation ? { "x-buzz-preparation": preparation } : {}),
            ...(usage ? { "x-buzz-upload-usage": usage } : {}),
            ...(progress && {
              "x-buzz-upload-progress": new Channel<{
                sent: number;
                total: number;
              }>(({ sent, total }) => {
                if (!signal.aborted) progress(sent, total);
              }).toJSON(),
            }),
          },
        },
      );
    };
    const result = await Promise.race([send(), aborted]);
    return new Response(result.body, {
      status: result.status,
      headers: result.headers,
    });
  } catch (error) {
    if (!signal.aborted)
      void invoke("relay_upload_cancel", { id }).catch(() => {});
    if (typeof error === "string" && /temporary storage/.test(error))
      throw new UploadError("io");
    if (error === "Uploads are busy") throw new UploadError("capacity");
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/** Preparation is performed and uploaded inside the host. Converted bytes never
 * cross back into JS; only the validated relay descriptor does. */
async function nativeAttachmentUpload(
  origin: string,
  file: File,
  signal: AbortSignal,
  progress?: UploadProgress,
  usage?: UploadUsage,
) {
  signal.throwIfAborted();
  if (!file.size || file.size > UPLOAD_MAX_BYTES) throw new UploadError("size");
  const header = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  signal.throwIfAborted();
  const audio = audioUploadDemuxer(file.name, header);
  const voice = isVoiceNote(file.name) || !!audio;
  const heic = !voice && isHeic(header, file.name);
  const demuxer = voice ? audio : heic ? "mov" : videoDemuxer(header);
  if (!demuxer) {
    if (voice || file.type.startsWith("video/")) throw new UploadError("video");
    return hostUpload(
      (item, bounded, report) =>
        nativeUpload(origin, item, bounded, undefined, report, usage),
      origin,
    )(file, signal, progress);
  }
  // Native preparation has its own 600 s deadline; leave a separate upload
  // budget, as broker prepareMedia + hostUpload do.
  const bounded = AbortSignal.any([
    signal,
    AbortSignal.timeout(600_000 + UPLOAD_TIMEOUT_MS),
  ]);
  const response = await nativeUpload(
    origin,
    file,
    bounded,
    `${heic ? "image" : voice ? "voice" : "video"}:${demuxer}`,
    progress,
    usage,
  );
  bounded.throwIfAborted();
  const body = await readUploadResponse(response);
  const type = heic ? "image/jpeg" : "video/mp4";
  const name = voice
    ? preparedAudioName(file.name)
    : `${file.name.replace(/\.[^.]+$/, "") || "Attachment"}.${heic ? "jpg" : "mp4"}`;
  bounded.throwIfAborted();
  const size = (body as { size?: number } | null)?.size;
  if (
    typeof size !== "number" ||
    (body as { type?: string } | null)?.type !== type
  )
    throw new UploadError("invalid");
  return validateUploadResult(body, origin, size, name);
}

export function nativeRelaySigner(community: string): Signer {
  const origin = communityDestination(community).url;
  return {
    async getPublicKey() {
      const viewer = await invoke<string | null>("identity_restore");
      if (!viewer || !/^[a-f0-9]{64}$/.test(viewer))
        throw new Error("Set up your identity first");
      return viewer;
    },
    async signEvent(event: EventTemplate) {
      const { kind, created_at, tags, content } = event;
      return eventDto(
        await invoke(kind === 30078 ? "relay_kit_sign" : "relay_sign", {
          community: origin,
          event: { kind, created_at, tags, content },
        }),
      );
    },
    request(url, body, signal) {
      const target = new URL(url);
      if (target.origin !== origin || target.search || target.hash)
        throw new Error("Relay request changed community");
      return nativeRelayRequest(
        origin,
        target.pathname,
        JSON.parse(body),
        signal,
      );
    },
    upload: (file, signal, progress, usage) =>
      nativeUpload(origin, file, signal, undefined, progress, usage),
    media: nativeMediaUrl,
    verifySignatures: verifyNativeSignatures,
  };
}

export const verifyNativeSignatures: SignatureVerifier = (claims) =>
  nativeReadInvoke<boolean[]>("relay_verify_signatures", { claims });

/** Device evidence can be verified before any relay connection exists. */
export function verifyNativeStored(values: readonly unknown[]) {
  return parseEvents(values, createEventVerifier(verifyNativeSignatures));
}

export const NOT_A_COMMUNITY_ERROR =
  "That URL didn't look like a Buzz community. Enter a community URL like wss://communities.buzz.xyz.";

export async function nativeRelayInfo(community: string, signal?: AbortSignal) {
  const response = await nativeRelayRequest(community, "/", undefined, signal);
  if (!response.ok) throw new Error("Community discovery failed");
  // A website's HTML would otherwise surface WebKit's opaque JSON parse error.
  const info: unknown = await response.json().catch(() => undefined);
  if (!info || typeof info !== "object" || Array.isArray(info))
    throw new Error(NOT_A_COMMUNITY_ERROR);
  return info as Record<string, unknown>;
}

/** The relay's own key as NIP-11 `self` publishes it: 64 lowercase hex, else absent. */
export function relaySelf(info: Record<string, unknown>): string | undefined {
  const self = info.self;
  return typeof self === "string" && /^[a-f0-9]{64}$/.test(self)
    ? self
    : undefined;
}

type RefusalListener = (kind: CommunityRefusal) => void;
const refusalListeners = new Map<string, Set<RefusalListener>>();
let refusalEvents: Promise<unknown> | undefined;
function notifyRefusal(community: string, kind: CommunityRefusal) {
  for (const listener of [...(refusalListeners.get(community) ?? [])])
    listener(kind);
}
/** The response itself also reports a refusal, so the community's owner hears
 * it even when the window event never arrives (its listener failed to
 * install). The owner takes the first report; a repeat changes nothing. */
async function announceRefusal(community: string, response: Response) {
  const { admission } = await readApiFailure(response.clone());
  if (admission)
    notifyRefusal(
      new URL(communityDestination(community).url).origin,
      admission,
    );
}
/** Native reports a community's refusal from whichever signed request met it
 * (`observe_refusal` in relay.rs), so no command needs its own check. One
 * window listener serves every connection; it is ready before any connects. */
async function nativeRefusals(origin: string) {
  refusalEvents ??= listen<{ community: string; refusal: string }>(
    "relay-refusal",
    ({ payload }) => {
      const kind = payload.refusal;
      if (kind !== "sign-in" && kind !== "access") return;
      notifyRefusal(payload.community, kind);
    },
  ).catch(() => {
    // Without it the failed response still reports the refusal (see
    // announceRefusal); the next connect retries the listener.
    refusalEvents = undefined;
  });
  await refusalEvents;
  const community = new URL(origin).origin;
  return (listener: RefusalListener) => {
    const listeners = refusalListeners.get(community) ?? new Set();
    refusalListeners.set(community, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size && refusalListeners.get(community) === listeners)
        refusalListeners.delete(community);
    };
  };
}

export async function connectNativeTransport(
  community: string,
  signal?: AbortSignal,
): Promise<ReadTransport> {
  const origin = communityDestination(community).url;
  const observeRefusal = await nativeRefusals(origin);
  const info = await nativeRelayInfo(origin, signal);
  const author = relaySelf(info);
  if (!author) throw new Error("Relay did not advertise its identity");
  const creation =
    Array.isArray(info.supported_nips) && info.supported_nips.includes(29);
  // NIP-CL: the relay keeps channel labels and answers label lookups.
  const channelIdentity =
    Array.isArray(info.supported_extensions) &&
    info.supported_extensions.includes("nip-cl");
  const soloMemberRoleUpdates =
    Array.isArray(info.supported_extensions) &&
    info.supported_extensions.includes("buzz-solo-member-role");
  const artifactSupport =
    Array.isArray(info.supported_extensions) &&
    info.supported_extensions.includes("nip-ar");
  const groups =
    Array.isArray(info.supported_extensions) &&
    info.supported_extensions.includes("buzz-groups");
  const searchSort =
    Array.isArray(info.supported_extensions) &&
    info.supported_extensions.includes("buzz-search-sort");
  const directMessageAgents =
    Array.isArray(info.supported_extensions) &&
    info.supported_extensions.includes("buzz-dm-agents");
  const searchFrom =
    Array.isArray(info.supported_extensions) &&
    info.supported_extensions.includes("buzz-search-from");
  const artifacts = info.artifacts as
    | { sync?: { version?: unknown } }
    | undefined;
  const artifactSync = artifacts?.sync?.version === 1;
  const artifactFrameBytes = artifactFrameLimit(info);
  const scheduledSendLimits = readScheduledSendLimits(info);
  const transport = await connectSignedTransport(
    nativeRelaySigner(origin),
    origin,
    author,
    nativeSocket,
    liveReplayLag(info),
  );
  signal?.throwIfAborted();
  const writer = transport.writer;
  const readCommunity = readSnapshotCommunity(info.read_state_snapshot);
  const activityApi = activityApiSupported(info);
  if (!writer) throw new Error("Native relay writer is unavailable");
  const commandWriter = (
    route:
      | "channel-details"
      | "channel-lifecycle"
      | "identity-archive"
      | "member-administration",
    validate: (event: EventTemplate) => void,
  ): RelayWriter => ({
    async sign(event, signal) {
      signal.throwIfAborted();
      validate(event);
      const result = eventDto(
        await invoke("relay_channel_sign", {
          community: origin,
          route,
          event,
        }),
      );
      signal.throwIfAborted();
      validate(result);
      if (result.pubkey !== transport.viewer)
        throw new Error("Invalid channel lifecycle command");
      return result;
    },
    async publish(event, signal) {
      signal.throwIfAborted();
      validate(event);
      if (event.pubkey !== transport.viewer)
        throw new Error("Invalid channel lifecycle command");
      const result = await invoke<{
        status: number;
        headers: Record<string, string>;
        body: string;
      }>("relay_channel_publish", { community: origin, route, event });
      signal.throwIfAborted();
      return acceptPublish(
        new Response(result.body, {
          status: result.status,
          headers: result.headers,
        }),
        event.id,
      );
    },
  });
  const memberAdministrationWriter = commandWriter(
    "member-administration",
    (event) => {
      if (!isAdminAddition(event, transport.viewer ?? ""))
        validateMemberAdministrationTemplate(event, transport.viewer ?? "");
    },
  );
  // Capabilities describe implemented host operations, not everything this key can sign.
  return {
    ...transport,
    observeRefusal,
    ...(activityApi
      ? {
          activityApi: {
            request: (path: string, body: unknown, signal: AbortSignal) => {
              const signed = body === undefined ? undefined : intentBody(body);
              if (body !== undefined && !signed)
                return Promise.reject(
                  new Error("Read state intents are malformed"),
                );
              return admitSignedRequest(
                origin,
                transport.viewer,
                () =>
                  nativeRelayRequest(
                    origin,
                    `${ACTIVITY_API_BASE}${path}`,
                    signed,
                    signal,
                  ),
                signal,
                activityFailure,
                signed ? "request" : "read",
              );
            },
          },
        }
      : {}),
    ...(artifactSummaryCapability(info)
      ? {
          artifactSummaries: createArtifactSummaryReader((filter, signal) =>
            admitSignedRequest(
              origin,
              transport.viewer,
              () => nativeRelayRequest(origin, "/query", [filter], signal),
              signal,
              undefined,
              "read",
            ),
          ),
        }
      : {}),
    ...(artifactIncrementalCapability(info)
      ? {
          artifactIncremental: createArtifactIncrementalReader(
            (filter, signal) =>
              admitSignedRequest(
                origin,
                transport.viewer,
                () => nativeRelayRequest(origin, "/query", [filter], signal),
                signal,
                artifactIncrementalFailure,
                "read",
              ),
            verifyNativeSignatures,
          ),
        }
      : {}),
    workflows: workflowHost(async (route, body, signal) => {
      if (route !== "workflow-runs") throw new Error("Invalid workflow read");
      workflowRunsPath(body);
      signal.throwIfAborted();
      const response = await admitSignedRequest(
        origin,
        transport.viewer,
        async () => {
          const result = await invoke<{
            status: number;
            headers: Record<string, string>;
            body: string;
          }>("relay_workflow_runs", {
            community: origin,
            id: (body as { id: string }).id,
            cursor:
              (body as { cursor?: { before: string; beforeId: string } })
                .cursor ?? null,
          });
          return nativeResponse(result);
        },
        signal,
        undefined,
        "read",
      );
      signal.throwIfAborted();
      return response;
    }),
    projectGit: repoGitHost(async (read, signal) => {
      const response = await admitSignedRequest(
        origin,
        transport.viewer,
        async () => {
          // Admission stays held until native code has stopped and reaped Git.
          const id = crypto.randomUUID();
          const cancel = () => {
            invoke("relay_project_git_cancel", { id }).catch(() => {});
          };
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
          try {
            return nativeResponse(
              await invoke<{
                status: number;
                headers: Record<string, string>;
                body: string;
              }>("relay_project_git", { community: origin, id, read }),
            );
          } finally {
            signal.removeEventListener("abort", cancel);
          }
        },
        signal,
      );
      signal.throwIfAborted();
      return response;
    }),
    archiveAuthority: author,
    channelLifecycle: commandWriter(
      "channel-lifecycle",
      validateLifecycleTemplate,
    ),
    channelDetails: commandWriter("channel-details", validateDetailsTemplate),
    memberAdministration: {
      ...memberAdministrationWriter,
      ...(soloMemberRoleUpdates
        ? { soloMemberRoleUpdates: true as const }
        : {}),
    },
    identityArchive: commandWriter(
      "identity-archive",
      validateArchiveRequestTemplate,
    ),
    // Artifact saves go straight to the relay, which accepts a replay of an
    // already-accepted revision, so they skip `writer`'s 15-minute retry
    // block below. Signing applies the artifact size bound.
    ...(artifactSupport
      ? {
          configArtifacts: {
            kinds: [ARTIFACT_KIND],
            isNotSent: (error: unknown) => error instanceof PublishNotSent,
            async sign(event: EventTemplate, signal: AbortSignal) {
              if (event.kind !== ARTIFACT_KIND)
                throw new Error("Not an artifact");
              const signed = await signArtifactWithinFrame(
                event,
                artifactFrameBytes,
                async (candidate) => {
                  try {
                    return await writer.sign(candidate, signal);
                  } catch (error) {
                    if (error === "Relay event is too large")
                      throw new ArtifactFrameTooLarge();
                    throw error;
                  }
                },
              );
              if (
                signed.kind !== ARTIFACT_KIND ||
                signed.pubkey !== transport.viewer
              )
                throw new Error("Invalid artifact signature");
              return signed;
            },
            async publish(event: RelayEvent, signal: AbortSignal) {
              if (
                event.kind !== ARTIFACT_KIND ||
                event.pubkey !== transport.viewer
              )
                throw new Error("Not this viewer's artifact");
              return (await writer.publish(event, signal)) ?? "";
            },
          },
        }
      : {}),
    async openDirectMessage(pubkeys, signal, history) {
      signal.throwIfAborted();
      const id = await invoke<string>("relay_direct_message", {
        community: origin,
        pubkeys,
        ...(history
          ? {
              channel: history.channelId,
              history:
                history.includeHistory === true
                  ? "include"
                  : history.includeHistory || undefined,
            }
          : {}),
      }).catch((error: unknown) => {
        // The command rejects with its refusal's words; callers expect an Error.
        throw typeof error === "string" ? new Error(error) : error;
      });
      signal.throwIfAborted();
      if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))
        throw new Error("The relay returned an invalid direct message.");
      return id;
    },
    channelKit: {
      async prepare(record: PrivateRecord, signal) {
        signal.throwIfAborted();
        const valid = parsePrivateRecord(record, origin);
        const content = await invoke<string>("relay_kit_prepare", {
          community: origin,
          record: valid,
        });
        signal.throwIfAborted();
        if (typeof content !== "string" || content.length > 64 * 1024)
          throw new Error("Invalid encrypted recipe");
        return content;
      },
      async decode(events: readonly RelayEvent[], signal) {
        signal.throwIfAborted();
        if (events.length > 16)
          throw new Error("Recipe decode capacity exceeded");
        const owned = events.map(eventDto);
        const decoded = await invoke<
          { eventId: string; record: PrivateRecord }[]
        >("relay_kit_decode", {
          community: origin,
          events: owned,
        });
        signal.throwIfAborted();
        if (!Array.isArray(decoded) || decoded.length !== owned.length)
          throw new Error("Incomplete private recipe decode");
        return decoded.map((row, index) => {
          const event = owned[index];
          if (
            !event ||
            row.eventId !== event.id ||
            event.pubkey !== transport.viewer ||
            event.kind !== 30078 ||
            event.tags.filter(([key]) => key === "d").length !== 1 ||
            event.tags.filter(([key]) => key === "t").length !== 1 ||
            event.tags.some(
              ([key]) => !["d", "t", "client-id"].includes(key ?? ""),
            )
          )
            throw new Error("Recipe decode mismatch");
          const record = parsePrivateRecord(row.record, origin);
          if (
            !event.tags.some(
              ([key, value]) =>
                key === "d" && value === privateCoordinate(record),
            ) ||
            !event.tags.some(
              ([key, value]) => key === "t" && value === privateTag(record),
            )
          )
            throw new Error("Recipe decode mismatch");
          return { eventId: row.eventId, record };
        });
      },
    },

    agentActivity: true,
    async signAgentControl(agent, payload, signal) {
      signal.throwIfAborted();
      const event = eventDto(
        await invoke("relay_agent_control", {
          community: origin,
          agent,
          payload,
        }),
      );
      signal.throwIfAborted();
      if (
        event.kind !== OBSERVER_KIND ||
        event.pubkey !== transport.viewer ||
        JSON.stringify(event.tags) !==
          JSON.stringify([
            ["p", agent],
            ["agent", agent],
            ["frame", "control"],
          ])
      )
        throw new Error("Invalid agent control");
      return event;
    },
    subscribe(callbacks) {
      let active = true;
      let observerGeneration: number | null = null;
      let observerEpoch = 0;
      let listening = false;
      const traffic = transport.subscribe?.({
        ...callbacks,
        state(snapshot) {
          const route = snapshot.routes.find((item) => item.id === "observer");
          const next =
            snapshot.status === "connected" && route?.status === "live";
          if (listening && !next) observerEpoch++;
          listening = next;
          callbacks.state(snapshot);
        },
        telemetry(event, generation, stale) {
          if (generation !== observerGeneration || !listening) return;
          const epoch = observerEpoch;
          void invoke("relay_agent_observer", { community: origin, event })
            .then((value) => {
              if (
                active &&
                listening &&
                observerEpoch === epoch &&
                observerGeneration === generation
              )
                callbacks.observer?.(observerFrame(value), generation, stale);
            })
            .catch(() => {
              /* Invalid encrypted telemetry is not chat traffic. */
            });
        },
      });
      if (!traffic) throw new Error("Native relay stream is unavailable");
      return {
        ...traffic,
        observe(generation) {
          observerEpoch++;
          observerGeneration = generation;
          traffic.observe?.(generation);
        },
        dispose() {
          active = false;
          observerEpoch++;
          traffic.dispose();
        },
      };
    },
    async readAgentLibrary(signal) {
      signal.throwIfAborted();
      const result = await invoke<AgentLibrary>("relay_agent_library", {
        community: origin,
      });
      signal.throwIfAborted();
      return result;
    },
    async readAgentMemories(
      agent: string,
      signal: AbortSignal,
      slug?: string,
      onPage?: (page: MemoryListing) => void,
      strong?: boolean,
    ): Promise<MemoryListing> {
      if (!memoryAgent(agent, transport.viewer))
        throw new Error("Invalid memory target");
      // A streamed read has no overall deadline: its pages arrive as they
      // decode, and native code bounds each one.
      const bounded = onPage
        ? signal
        : AbortSignal.any([signal, AbortSignal.timeout(10000)]);
      bounded.throwIfAborted();
      // Aborting stops native paging and drops what it decoded.
      const id = crypto.randomUUID();
      const cancel = () => {
        invoke("relay_http_cancel", { id }).catch(() => {});
      };
      bounded.addEventListener("abort", cancel, { once: true });
      let result: unknown;
      try {
        result = await invoke<unknown>("relay_agent_memories_read", {
          community: origin,
          agent,
          slug: slug ?? null,
          strong: strong ?? false,
          id,
          onPage: onPage
            ? new Channel<unknown>((page) => {
                if (bounded.aborted) return;
                let listing: MemoryListing;
                try {
                  listing = memoryListing(page);
                } catch {
                  // The result is validated in full; an invalid page only
                  // goes unshown.
                  return;
                }
                onPage(listing);
              })
            : null,
        });
      } catch (reason) {
        bounded.throwIfAborted();
        if (reason === "MemoryDenied") {
          const denied = new Error("Memory read failed");
          denied.name = "MemoryDenied";
          throw denied;
        }
        throw reason;
      } finally {
        bounded.removeEventListener("abort", cancel);
      }
      bounded.throwIfAborted();
      return memoryListing(result);
    },
    async authorizeAgentLog(target, nonce) {
      if (relayOrigin(target.relayUrl) !== origin)
        throw new Error("Log authorization unavailable");
      const signature = await invoke<string>("relay_agent_log_proof", {
        community: origin,
        target: { ...target, nonce },
      });
      if (!/^[0-9a-f]{128}$/.test(signature))
        throw new Error("Log authorization unavailable");
      return signature;
    },
    async authorizeGit(input) {
      const repository = communityGitRepository(origin, input);
      if (!repository) return null;
      const token = await invoke<string>("relay_git_authorization", {
        community: origin,
        repository,
      });
      return { repository, token };
    },
    ...nativeSidebar(transport),
    ...(scheduledSendLimits
      ? {
          scheduledSends: {
            limits: scheduledSendLimits,
            async readLimits(readSignal: AbortSignal) {
              return readScheduledSendLimits(
                await nativeRelayInfo(origin, readSignal),
              );
            },
          },
        }
      : {}),
    reminders: {
      async decode(events, signal) {
        signal.throwIfAborted();
        const decoded = await invoke<{ eventId: string; content: unknown }[]>(
          "relay_decode_reminders",
          { events },
        );
        signal.throwIfAborted();
        return decoded;
      },
      async sign(intent, signal) {
        signal.throwIfAborted();
        const event = eventDto(
          await invoke<unknown>("relay_sign_reminder", { intent }),
        );
        signal.throwIfAborted();
        if (event.pubkey !== transport.viewer || event.kind !== 30300)
          throw new Error("Invalid reminder event");
        return event;
      },
    },
    readState: {
      ...(readCommunity ? { communityId: readCommunity } : {}),
      async decode(events: readonly RelayEvent[], signal: AbortSignal) {
        signal.throwIfAborted();
        const decoded = await nativeReadInvoke<
          { eventId: string; blob: unknown }[]
        >("relay_decode_read_state", {
          community: origin,
          events,
        });
        signal.throwIfAborted();
        for (const item of decoded) parseReadBlob(item.blob);
        return decoded;
      },
      async sign(intent: ReadStateSigning, signal: AbortSignal) {
        signal.throwIfAborted();
        parseReadBlob(intent.blob);
        const event = eventDto(
          await nativeReadInvoke("relay_sign_read_state", {
            community: origin,
            intent,
          }),
        );
        signal.throwIfAborted();
        if (event.pubkey !== transport.viewer || !readCoordinate(event))
          throw new Error("Invalid read-state event");
        return event;
      },
      async publish(event: RelayEvent, signal: AbortSignal) {
        signal.throwIfAborted();
        if (event.pubkey !== transport.viewer || !readCoordinate(event))
          throw new Error("Invalid read-state event");
        const response = await admitSignedRequest(
          origin,
          transport.viewer,
          async () => {
            // Tauri IPC cannot abort the underlying request. Keep admission until
            // it settles even if the caller no longer needs the receipt.
            const result = await nativeReadInvoke<{
              status: number;
              headers: Record<string, string>;
              body: string;
            }>("relay_publish_read_state", { community: origin, event });
            return nativeResponse(result);
          },
          signal,
          readStateRefusal,
        );
        signal.throwIfAborted();
        await acceptReadStatePublish(response, event.id);
      },
      async decodeFollows(events: readonly RelayEvent[], signal: AbortSignal) {
        signal.throwIfAborted();
        const decoded = await nativeReadInvoke<
          { eventId: string; payload: unknown }[]
        >("relay_decode_thread_follows", { community: origin, events });
        signal.throwIfAborted();
        return decoded;
      },
      async signFollows(intent: ThreadFollowsSigning, signal: AbortSignal) {
        signal.throwIfAborted();
        const event = eventDto(
          await nativeReadInvoke("relay_sign_thread_follows", {
            community: origin,
            intent,
          }),
        );
        signal.throwIfAborted();
        if (event.pubkey !== transport.viewer || !followCoordinate(event))
          throw new Error("Invalid thread-follows event");
        return event;
      },
      async publishFollows(event: RelayEvent, signal: AbortSignal) {
        signal.throwIfAborted();
        if (event.pubkey !== transport.viewer || !followCoordinate(event))
          throw new Error("Invalid thread-follows event");
        const response = await admitSignedRequest(
          origin,
          transport.viewer,
          async () => {
            const result = await nativeReadInvoke<{
              status: number;
              headers: Record<string, string>;
              body: string;
            }>("relay_publish_thread_follows", { community: origin, event });
            return nativeResponse(result);
          },
          signal,
          readStateRefusal,
        );
        signal.throwIfAborted();
        await acceptReadStatePublish(response, event.id);
      },
    },
    ...(readCommunity
      ? {
          async readStateSnapshot(signal: AbortSignal) {
            const response = await admitSignedRequest(
              origin,
              transport.viewer,
              () =>
                nativeRelayRequest(
                  origin,
                  "/query",
                  readSnapshotFilter(transport.viewer),
                  signal,
                ),
              signal,
              undefined,
              "read",
            );
            signal.throwIfAborted();
            if (!response.ok)
              throw new Error((await readApiFailure(response)).error);
            return parseReadSnapshot(
              JSON.parse(await readSnapshotText(response)),
              transport.viewer,
              readCommunity,
              signal,
            );
          },
        }
      : {}),
    async channelActivity(channelIds, signal) {
      if (
        channelIds.length < 1 ||
        channelIds.length > 128 ||
        channelIds.some((id) => !/^[a-zA-Z0-9_-]{1,128}$/.test(id))
      )
        throw new Error("Activity filter rejected");
      return transport.query(
        channelIds.map((channelId) => ({
          kinds: [9, 40002, 40008, 45001, 45003],
          "#h": [channelId],
          limit: 1,
        })),
        signal,
        "channel-activity",
        "background",
      );
    },
    uploadAttachment: (file, signal, progress, usage) =>
      nativeAttachmentUpload(origin, file, signal, progress, usage),
    ...(channelIdentity ? { channelIdentity: true as const } : {}),
    ...(groups ? { groups: true as const } : {}),
    ...(searchSort ? { searchSort: true as const } : {}),
    ...(directMessageAgents ? { directMessageAgents: true as const } : {}),
    ...(searchFrom ? { searchFrom: true as const } : {}),
    ...(artifactSync ? { artifactSync: true as const } : {}),
    verifiedProfiles: verifiedProfileAuthority(info),
    async readVerifiedProfileAuthority(signal) {
      return verifiedProfileDiscovery(await nativeRelayInfo(origin, signal));
    },
    writer: {
      ...writer,
      kinds: [...nativeWriteKinds, ...(creation ? [9007] : [])],
      async sign(event, signal) {
        if (isAdminAddition(event, transport.viewer ?? ""))
          return memberAdministrationWriter.sign(event, signal);
        return writer.sign(event, signal);
      },
      async publish(event, signal) {
        // The relay rejects old events before deduplication. An explicit retry
        // can confirm the original ID, but must never silently re-date it.
        if (event.created_at < Math.floor(Date.now() / 1000) - 15 * 60) {
          const found = await transport.query(
            [
              {
                kinds: [event.kind],
                ids: [event.id],
                authors: [event.pubkey],
                limit: 1,
                consistency: "strong",
              },
            ],
            signal,
          );
          if (found.some((value) => value.id === event.id)) return "";
          throw new PublishRejected(OLD_EVENT_NOT_FOUND);
        }
        if (isAdminAddition(event, transport.viewer ?? ""))
          return (
            (await memberAdministrationWriter.publish(event, signal)) ?? ""
          );
        return (await writer.publish(event, signal)) ?? "";
      },
    },
  };
}
