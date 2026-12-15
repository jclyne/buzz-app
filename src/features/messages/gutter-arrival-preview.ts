import { plainText, shortText } from "../markdown/plain-text";
import type { Attachment, ChannelMessage } from "../relay/contracts";
import { withoutRelayNotice } from "../relay/relayed-from";
import type { MediaSize } from "../relay/transport";
import { threadTitleText } from "./thread-title-line";

export const ARRIVAL_FULL_MAX_CHARS = 96;
export const ARRIVAL_HOLD_FULL_MS = 3400;
export const ARRIVAL_HOLD_BOUNDED_MS = 4800;
export const ARRIVAL_BURST_EXTEND_MS = 1800;
export const ARRIVAL_HOLD_MAX_MS = 7000;
export const ARRIVAL_RESUME_FLOOR_MS = 600;
export const ARRIVAL_ENTER_MS = 180;
export const ARRIVAL_EXIT_MS = 400;
export const ARRIVAL_PROMPT_SETTLE_MS = 220;
export const ARRIVAL_REDUCED_ENTER_MS = 120;
export const ARRIVAL_REDUCED_EXIT_MS = 150;
export const ARRIVAL_SETTLE_PULSE_MS = 320;
export const ARRIVAL_VISIBLE_BURST_ITEMS = 2;

const TITLE_LIMIT = 280;
const ATTACHMENT_NAME_LIMIT = 28;

export type GutterArrivalSide = "left" | "right";
export type GutterArrivalPhase = "enter" | "hold" | "exit" | "settling";

export type GutterArrivalState = Readonly<{
  /** First row ID of the gutter run (`run.ids[0]`). */
  runId: string;
  side: GutterArrivalSide;
  /** Newly arrived row IDs coalesced into this callout, in chronological order. */
  rowIds: readonly string[];
  phase: GutterArrivalPhase;
  holdMs: number;
  remainingMs: number;
  paused: boolean;
  version: number;
}>;

export type ArrivalPreviewContent = Readonly<{
  /** Single-line, no attachments, and <= 96 plain characters: render untruncated. */
  full: boolean;
  title: string;
  excerpt: string;
  attachmentLabel: string;
  holdMs: number;
}>;

function attachmentKindNoun(kind: Attachment["kind"]) {
  if (kind === "image") return "image";
  if (kind === "video") return "video";
  return "file";
}

function compactAttachmentLabel(attachments: readonly Attachment[]): string {
  const count = attachments.length;
  if (!count) return "";
  const [first] = attachments;
  if (count === 1 && first) {
    if (first.voiceNote) return "Voice note";
    if (first.name) return shortText(first.name, ATTACHMENT_NAME_LIMIT);
    return `1 ${attachmentKindNoun(first.kind)}`;
  }
  if (attachments.every((item) => item.voiceNote))
    return `${count} voice notes`;
  const kind = attachments.every((item) => item.kind === first?.kind)
    ? first?.kind
    : undefined;
  const noun = kind ? attachmentKindNoun(kind) : "attachment";
  return `${count} ${noun}s`;
}

/** Classifies an arriving gutter message into Full vs Bounded Preview and
 * extracts its display title, optional body excerpt, and attachment label. */
export function describeArrivalPreview(
  row: ChannelMessage,
): ArrivalPreviewContent {
  const content = row.relayedFrom?.verified
    ? withoutRelayNotice(row.content, row.relayedFrom.notice)
    : row.content;
  const trimmed = content.trim();
  const hasNewline = /[\r\n]/.test(trimmed);
  // Splitting Markdown before spoiler redaction can break a `||...||` pair
  // across a soft line break and expose hidden text; redact intact instead.
  const mayContainSpoiler = trimmed.includes("||");
  const lines =
    hasNewline && !mayContainSpoiler
      ? trimmed
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      : [];
  const multiline = lines.length >= 2;
  const title = multiline
    ? plainText(lines[0] ?? "", { limit: TITLE_LIMIT }) ||
      threadTitleText(content, row.attachments)
    : threadTitleText(content, row.attachments);
  const excerpt = multiline
    ? plainText(lines.slice(1).join(" "), { limit: TITLE_LIMIT })
    : "";
  const full =
    !row.threadTitleFromEdit &&
    !hasNewline &&
    row.attachments.length === 0 &&
    Array.from(title).length <= ARRIVAL_FULL_MAX_CHARS;
  return {
    full,
    title,
    excerpt,
    attachmentLabel: compactAttachmentLabel(row.attachments),
    holdMs: full ? ARRIVAL_HOLD_FULL_MS : ARRIVAL_HOLD_BOUNDED_MS,
  };
}

/** Resolves a small thumbnail URL for the first image/preview attachment, if any. */
export function arrivalThumbnailUrl(
  row: ChannelMessage,
  media: (
    url: string,
    size?: MediaSize,
    channel?: string | null,
  ) => string | undefined,
): string | undefined {
  for (const attachment of row.attachments) {
    const candidate =
      attachment.kind === "image" ? attachment.url : attachment.previewUrl;
    if (!candidate) continue;
    const resolved = media(candidate, "small", row.channelId);
    if (resolved) return resolved;
  }
  return undefined;
}

/** Closed rounded-rectangle perimeter path starting and ending at the
 * mark-facing hinge point `(x0, hy)` (left mark) or `(x1, hy)` (right mark).
 * Paired with SVG `pathLength="1000"` so the rim unwinds at constant linear
 * arc-length speed around straight edges and corners alike. */
export function buildRoundedPerimeterPath(
  width: number,
  height: number,
  radius: number,
  side: GutterArrivalSide,
  hingeY: number,
): string {
  const ins = 0.85;
  const x0 = ins;
  const y0 = ins;
  const x1 = Math.max(x0 + 1, width - ins);
  const y1 = Math.max(y0 + 1, height - ins);
  const rad = Math.max(
    0,
    Math.min(Math.max(0, radius - ins), (x1 - x0) / 2, (y1 - y0) / 2),
  );
  const minY = y0 + rad;
  const maxY = y1 - rad;
  const hy =
    minY <= maxY ? Math.max(minY, Math.min(maxY, hingeY)) : (y0 + y1) / 2;

  if (side === "left") {
    return [
      `M ${x0} ${hy}`,
      `L ${x0} ${y0 + rad}`,
      `A ${rad} ${rad} 0 0 1 ${x0 + rad} ${y0}`,
      `L ${x1 - rad} ${y0}`,
      `A ${rad} ${rad} 0 0 1 ${x1} ${y0 + rad}`,
      `L ${x1} ${y1 - rad}`,
      `A ${rad} ${rad} 0 0 1 ${x1 - rad} ${y1}`,
      `L ${x0 + rad} ${y1}`,
      `A ${rad} ${rad} 0 0 1 ${x0} ${y1 - rad}`,
      `L ${x0} ${hy}`,
    ].join(" ");
  }

  return [
    `M ${x1} ${hy}`,
    `L ${x1} ${y0 + rad}`,
    `A ${rad} ${rad} 0 0 0 ${x1 - rad} ${y0}`,
    `L ${x0 + rad} ${y0}`,
    `A ${rad} ${rad} 0 0 0 ${x0} ${y0 + rad}`,
    `L ${x0} ${y1 - rad}`,
    `A ${rad} ${rad} 0 0 0 ${x0 + rad} ${y1}`,
    `L ${x1 - rad} ${y1}`,
    `A ${rad} ${rad} 0 0 0 ${x1} ${y1 - rad}`,
    `L ${x1} ${hy}`,
  ].join(" ");
}

/** Stroke dash attributes for a normalized `pathLength="1000"` perimeter path,
 * unwinding clockwise (or counter-clockwise on right marks) into the hinge. */
export function rimStrokeDash(progress: number): {
  dasharray: string;
  dashoffset: string;
  visible: boolean;
} {
  const clamped = Math.max(0, Math.min(1, progress));
  return {
    dasharray: `${(clamped * 1000).toFixed(1)} 1200`,
    dashoffset: `${(-(1 - clamped) * 1000).toFixed(1)}`,
    visible: clamped > 0.001,
  };
}
