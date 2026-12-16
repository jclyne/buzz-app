import { useEffect, useState } from "react";
import type {
  ContributionReader,
  LinkPreviewRenderer,
  LinkPreviewSettings,
} from "../conversation/contracts";
import {
  type LinkDismissal,
  LinkDismissContext,
} from "../conversation/LinkLabelContext";
import { angleLinkEdit, linkAt } from "./link-forms";
import { LinkPreviews } from "./LinkPreviews";
import { mayHavePreviewLinks, previewCards, previewUrl } from "./preview-links";

/** Previews wait for typing to pause, so a half-typed address is never read. */
export const SETTLE_MS = 600;

type Edit = Readonly<{ start: number; end: number; text: string }>;

/** The draft's text once typing pauses, or "" while it has no links. Pass
 * `undefined` while the composer holds something else, such as an edit. A
 * draft that opens or comes back with links settles at once. */
export function useSettledLinks(text: string | undefined) {
  const linked = text && mayHavePreviewLinks(text) ? text : "";
  const [settled, setSettled] = useState(linked);
  const shown = text !== undefined;
  const [wasShown, setWasShown] = useState(shown);
  if (wasShown !== shown) {
    setWasShown(shown);
    setSettled(linked);
  }
  // A draft without links has nothing to wait for, and a link typed later
  // must not briefly show the cards of one deleted earlier.
  if (!linked && settled) setSettled("");
  useEffect(() => {
    if (!linked || linked === settled) return;
    const timer = setTimeout(() => setSettled(linked), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [linked, settled]);
  return [linked ? settled : "", setSettled] as const;
}

/** The cards a draft's links will get once sent, from renderers that set
 * `drafts`. A card's dismiss rewrites its link to `<url>` in the draft, so the
 * message goes out asking for no preview and no reader ever sees one. */
export function ComposerLinkPreviews({
  settled,
  settle,
  current,
  registry,
  settings,
  communityOrigin,
  onOpenLink,
  onDrawn,
  replace,
}: {
  /** The draft's text from {@link useSettledLinks}. */
  settled: string;
  /** Settles the draft's text at once, after an edit made here. */
  settle(text: string): void;
  /** The draft now, which may have moved on since it settled. */
  current(): string;
  registry: ContributionReader<LinkPreviewRenderer>;
  settings?: LinkPreviewSettings | undefined;
  communityOrigin?: string | undefined;
  onOpenLink(url: string): boolean;
  onDrawn(drawn: boolean): void;
  /** Applies one edit to the draft in place; false when it could not. */
  replace(edit: Edit): boolean;
}) {
  const dismiss = async (link: LinkDismissal) => {
    const target =
      "at" in link
        ? linkAt(settled, link.at, (url) => previewUrl(url) === link.url)
        : link;
    const latest = current();
    const edit = target && angleLinkEdit(latest, target);
    if (!edit || !replace(edit))
      throw new Error("This link can’t be changed here.");
    settle(
      `${latest.slice(0, edit.start)}${edit.text}${latest.slice(edit.end)}`,
    );
  };
  return (
    <LinkDismissContext.Provider value={dismiss}>
      <LinkPreviews
        links={previewCards(settled, [], communityOrigin)}
        registry={registry}
        settings={settings}
        onOpenLink={onOpenLink}
        onDrawn={onDrawn}
      />
    </LinkDismissContext.Provider>
  );
}
