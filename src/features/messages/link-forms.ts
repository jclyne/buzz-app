import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

import type { LinkWritten } from "../conversation/contracts";
import { messageLinkParts } from "./message-link-parts";

type LinkNode = {
  type: string;
  value?: string;
  url?: string;
  children?: LinkNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
  data?: { hProperties?: Record<string, string> };
};

/** One link occurrence by its address as written in the message source, which
 * may differ from the address the host opens, and its place among the links
 * that share that written address, in reading order. */
export type LinkTarget = Readonly<{
  url: string;
  written: LinkWritten;
  occurrence: number;
}>;

export type WrittenLink = LinkTarget &
  Readonly<{
    node: LinkNode;
    start: number;
    end: number;
  }>;

/** Links the Markdown parser found in `source`, the string it parsed, and the
 * bare links Buzz draws in its text, such as `buzz://` links, which Markdown
 * has no node for. Code spans and blocks hold no link nodes or text, so they
 * are never listed. */
export function writtenLinks(tree: LinkNode, source: string): WrittenLink[] {
  const seen = new Map<string, number>();
  const links: WrittenLink[] = [];
  const add = (node: LinkNode, url: string, start: number, end: number) => {
    const occurrence = seen.get(url) ?? 0;
    seen.set(url, occurrence + 1);
    const first = source[start];
    const written =
      first === "<" ? "angle" : first === "[" ? "labeled" : "bare";
    links.push({ node, url, written, occurrence, start, end });
  };
  const visit = (node: LinkNode) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) {
      for (const child of node.children ?? []) visit(child);
      return;
    }
    if (node.type === "link" && node.url !== undefined) {
      add(node, node.url, start, end);
      return;
    }
    if (node.type === "text") {
      const text = source.slice(start, end);
      if (text.includes("://"))
        messageLinkParts(text, undefined, (from, to, url) => {
          if (text[from] !== "<" && to > from)
            add(node, url, start + from, start + to);
        });
      return;
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return links;
}

/** Hands each link's written address, form and position to the anchor renderer
 * as `data-link-*`. */
export function remarkLinkForms(source: string) {
  return (tree: LinkNode) => {
    for (const { node, url, written, occurrence } of writtenLinks(
      tree,
      source,
    )) {
      if (node.type !== "link") continue;
      node.data = {
        ...node.data,
        hProperties: {
          ...node.data?.hProperties,
          "data-link-source": url,
          "data-link-written": written,
          "data-link-occurrence": String(occurrence),
        },
      };
    }
  };
}

function parsedLinks(source: string): WrittenLink[] {
  let tree: LinkNode | undefined;
  Markdown({
    remarkPlugins: [
      remarkGfm,
      () => (root: LinkNode) => {
        tree = root;
      },
    ],
    skipHtml: true,
    urlTransform: (value) => value,
    children: source,
  });
  return tree ? writtenLinks(tree, source) : [];
}

/** Where the address of a `[label](url)` link without a title is written in
 * `source`, without the space around it, and whether it is in angle brackets,
 * which keeps its label and asks for no preview. */
export function labeledAddress(
  node: Readonly<{
    title?: string | null | undefined;
    children?: readonly Pick<LinkNode, "position">[] | undefined;
  }>,
  source: string,
  start: number,
  end: number,
): Readonly<{ start: number; text: string; angle: boolean }> | undefined {
  if (node.title != null || source[end - 1] !== ")") return undefined;
  const from = (node.children?.at(-1)?.position?.end.offset ?? start + 1) + 1;
  if (source.slice(from - 1, from + 1) !== "](") return undefined;
  const raw = source.slice(from + 1, end - 1);
  const text = raw.trim();
  return {
    start: from + 1 + raw.indexOf(text),
    text,
    angle: text.startsWith("<"),
  };
}

/** `source` with exactly one occurrence of a link rewritten to `<url>`, or to
 * `[label](<url>)` when it has a label of its own, which asks for no preview,
 * or undefined when it is not there as described or
 * cannot be written that way. */
export function angleLink(
  source: string,
  link: LinkTarget,
): string | undefined {
  const edit = angleLinkEdit(source, link);
  return (
    edit &&
    `${source.slice(0, edit.start)}${edit.text}${source.slice(edit.end)}`
  );
}

/** The one replacement `angleLink` makes, for an editor that applies it in place. */
export function angleLinkEdit(
  source: string,
  link: LinkTarget,
): Readonly<{ start: number; end: number; text: string }> | undefined {
  const match = parsedLinks(source).find(
    (item) =>
      item.url === link.url &&
      item.occurrence === link.occurrence &&
      item.written === link.written,
  );
  if (!match || match.written === "angle") return undefined;
  const [label] = match.node.children ?? [];
  if (
    match.written === "labeled" &&
    (match.node.children?.length !== 1 ||
      label?.type !== "text" ||
      label.value !== match.url)
  ) {
    const address = labeledAddress(match.node, source, match.start, match.end);
    return address && !address.angle && !/[\s<>]/.test(address.text)
      ? {
          start: match.start,
          end: match.end,
          text: `${source.slice(match.start, address.start)}<${address.text}>${source.slice(address.start + address.text.length, match.end)}`,
        }
      : undefined;
  }
  const text = source.slice(match.start, match.end);
  const target = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : match.url;
  return /[\s<>]/.test(target)
    ? undefined
    : { start: match.start, end: match.end, text: `<${target}>` };
}

/** The link in `source` that begins at `at` and opens `url`, as `angleLink`
 * names it. */
export function linkAt(
  source: string,
  at: number,
  opens: (url: string) => boolean,
): LinkTarget | undefined {
  const match = parsedLinks(source).find(
    (item) => item.start === at && opens(item.url),
  );
  return (
    match && {
      url: match.url,
      written: match.written,
      occurrence: match.occurrence,
    }
  );
}
