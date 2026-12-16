import { parseBuzzLink } from "../navigation/buzz-links";
import { scanMarkdown } from "../relay/message-content";
import { labeledAddress } from "./link-forms";
import { preparedMarkdown, recentResults } from "./markdown-preparation";
import { messageLinkParts } from "./message-link-parts";

type Node = {
  type: string;
  url?: string;
  identifier?: string;
  value?: string;
  children?: Node[] | undefined;
  position?: { start: { offset?: number }; end: { offset?: number } };
};

const skipped = new Set([
  "code",
  "inlineCode",
  "html",
  "definition",
  "image",
  "imageReference",
]);

export const httpsUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
};

/** The address a link's card gets: its HTTPS URL, or a `buzz://plugin` link
 * as written. Dismissing a card finds its link by this address. */
export const previewUrl = (raw: string) =>
  httpsUrl(raw) ?? (parseBuzzLink(raw)?.format === "plugin" ? raw : undefined);

/** Whether `text` may name a link that gets a card; false skips parsing it. */
export const mayHavePreviewLinks = (text: string) =>
  /https:\/\/|buzz:\/\/plugin/i.test(text);

export type PreviewLink = Readonly<{
  url: string;
  /** Where in `content` the link that earned the card begins, when it is
   * written so that putting its address in `<…>` keeps all the author wrote:
   * `<url>`, or `[label](<url>)` for a link with a label of its own. */
  at?: number | undefined;
}>;

/** The HTTPS and `buzz://plugin` links a message's prose names, in order,
 * once each: bare, labeled and reference links, but not `<url>` or
 * `[label](<url>)`, which ask for no preview, nor links in code or spoilers,
 * nor ones naming one of `exclude`. Other Buzz links never get a card; a
 * plugin link gets one only from the plugin it names, as `resolveLink` decides. */
export function previewLinks(
  content: string,
  exclude: readonly string[] = [],
  communityOrigin?: string,
): readonly string[] {
  return previewCards(content, exclude, communityOrigin).map(
    (link) => link.url,
  );
}

export function previewCards(
  content: string,
  exclude: readonly string[] = [],
  communityOrigin?: string,
): readonly PreviewLink[] {
  if (!mayHavePreviewLinks(content)) return [];
  const key = JSON.stringify([content, exclude, communityOrigin ?? ""]);
  return recentLinks(key, () =>
    findPreviewLinks(content, exclude, communityOrigin),
  );
}

// Rows remount on every channel switch and scroll; a revisit reuses its links.
const recentLinks = recentResults<readonly PreviewLink[]>(
  200_000,
  (key, links) =>
    100 + key.length + links.reduce((sum, link) => sum + link.url.length, 0),
);

function findPreviewLinks(
  content: string,
  exclude: readonly string[],
  communityOrigin?: string,
): readonly PreviewLink[] {
  // A fresh preparation hands over its scan, so the body is parsed once.
  let made: ReturnType<typeof scanMarkdown> | undefined;
  const prepared = preparedMarkdown(content, (scan) => {
    made = scan;
  });
  if (prepared.kind === "plain") return [];
  const scan = made ?? scanMarkdown(prepared.content);
  if (scan.tooDeep) return [];
  const source = prepared.content;
  const delimiters = prepared.spoilerDelimiters;
  const excluded = new Set(exclude.map((url) => httpsUrl(url) ?? url));
  const found: PreviewLink[] = [];
  // A web address of this community's own pages is a Buzz link: no card.
  const previewable = (raw: string) => {
    const url = previewUrl(raw);
    return url?.startsWith("https:") && parseBuzzLink(url, communityOrigin)
      ? undefined
      : url;
  };
  const add = (raw: string | undefined, at?: number) => {
    const url = raw && previewable(raw);
    if (url && !excluded.has(url) && !found.some((link) => link.url === url))
      found.push({ url, at: source === content ? at : undefined });
  };
  const span = (node: Node) => [
    node.position?.start.offset,
    node.position?.end.offset,
  ];
  // Spoilers pair `||` among one parent's text children, as remarkSpoilers does.
  const hiddenRanges = (children: readonly Node[]) => {
    const own = children.flatMap((child) => {
      const [start, end] = span(child);
      return child.type === "text" && start !== undefined && end !== undefined
        ? delimiters.filter((at) => at >= start && at + 2 <= end)
        : [];
    });
    const ranges: [number, number][] = [];
    for (let i = 0; i + 1 < own.length; i += 2)
      ranges.push([own[i] ?? 0, (own[i + 1] ?? 0) + 2]);
    return ranges;
  };
  const visit = (node: Node, hidden: readonly [number, number][]) => {
    if (skipped.has(node.type)) return;
    const [start, end] = span(node);
    const inside = (at: number) =>
      hidden.some(([from, to]) => at >= from && at < to);
    if (node.type === "link" || node.type === "linkReference") {
      if (start === undefined || source[start] === "<" || inside(start)) return;
      if (node.type === "linkReference") {
        add(scan.definitions.get(node.identifier?.toLowerCase() ?? ""));
        return;
      }
      const [label] = node.children ?? [];
      const address =
        source[start] === "[" && end !== undefined
          ? labeledAddress(node, source, start, end)
          : undefined;
      if (address?.angle) return;
      add(
        node.url,
        address ||
          (node.children?.length === 1 &&
            label?.type === "text" &&
            label.value === node.url)
          ? start
          : undefined,
      );
      return;
    }
    if (node.type === "text") {
      if (start === undefined || end === undefined || !node.value) return;
      const text = hidden.length ? source.slice(start, end) : node.value;
      const exact = text === source.slice(start, end);
      messageLinkParts(text, undefined, (from, to, url) => {
        if (text[from] !== "<" && to > from && !inside(start + from))
          add(url, exact ? start + from : undefined);
      });
      return;
    }
    const children = node.children ?? [];
    const own = hiddenRanges(children);
    for (const child of children) visit(child, own);
  };
  visit(scan.tree as Node, []);
  return Object.freeze(found);
}
