// @vitest-environment jsdom
import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { act, render } from "@testing-library/react";
import { TableIcon } from "../../shared/design-system/icons/index";
import styles from "../../shared/InlineReference.module.css";
import { LinkLabel, linkKind } from "./InlineLink";
import { apply } from "./index";
import type { LinkRenderer } from "../../features/conversation/contracts";
import {
  LinkLabelContext,
  LinkContentContext,
  LinkChannelKindContext,
  LinkCommunityOriginContext,
} from "../../features/conversation/LinkLabelContext";

function textOf(markup: string) {
  const container = document.createElement("div");
  container.innerHTML = markup;
  return container.textContent;
}

const docHref =
  "buzz://plugin?id=com.squareup.docs&page=docs&route.view=doc&route.community=https%3A%2F%2Fexample.com&route.channel=11111111-1111-4111-8111-111111111111&route.id=22222222-2222-4222-8222-222222222222";

it("claims recognised services and Buzz entities by default and unknown websites as a catch-all", () => {
  let renderer: LinkRenderer | undefined;
  apply({
    conversation: { registerLink: (value: LinkRenderer) => (renderer = value) },
  } as never);
  const order = renderer?.order;
  if (typeof order !== "function")
    throw new Error("expected an order function");
  expect(order("https://github.com/block/buzz")).toBe(0);
  expect(order("https://docs.google.com/document/d/1")).toBe(0);
  expect(order("buzz://channel/general")).toBe(0);
  expect(order("https://example.com/")).toBe(100);
});

it("identifies exact GitHub hosts, ordinary websites, and Buzz entity links", () => {
  expect(linkKind("https://github.com/block/buzz")).toBe("github");
  expect(linkKind("https://github.com.example.com/block/buzz")).toBe("web");
  expect(linkKind("https://example.com/github.com")).toBe("web");
  expect(linkKind(`buzz://repo?owner=${"a".repeat(64)}&d=buzz`)).toBe("buzz");
});

it.each([
  ["buzz://channel/general", "channel", "Channel", "hash"],
  [
    `buzz://message?channel=general&id=${"a".repeat(64)}`,
    "message",
    "Message",
    "message-2",
  ],
  [
    `buzz://message?channel=general&id=${"a".repeat(64)}&thread=${"b".repeat(64)}`,
    "thread",
    "Thread",
    "message-2",
  ],
  [
    "buzz://plugin-install?repository=example-org%2Fexample-plugin&ref=main",
    "plugin",
    "Plugin",
    "layout-grid",
  ],
  [docHref, "doc", "Docs", "note"],
  [
    "buzz://plugin?id=com.example.catalog&page=detail",
    "page",
    "Plugin",
    "layout-grid",
  ],
  ["buzz://settings?section=agents", "settings", "Settings", "settings"],
  [
    "buzz://settings?section=plugins&pluginId=com.example.catalog",
    "settings",
    "Plugin settings",
    "settings",
  ],
])(
  "renders semantic Buzz labels and icons for %s",
  (href, kind, label, icon) => {
    const html = renderToStaticMarkup(<LinkLabel href={href} />);
    expect(html).toContain(`data-link-kind="${kind}"`);
    expect(html).toContain(`tabler-icon-${icon}`);
    expect(textOf(html)).toBe(label);
  },
);

it("names the plugin a plugin link opens while that plugin is on", () => {
  const listeners = new Set<() => void>();
  const plugins = {
    names: new Map<string, string>(),
    name(id: string) {
      return this.names.get(id);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const page = "buzz://plugin?id=com.example.catalog&page=detail&route.slug=a";
  const settings =
    "buzz://settings?section=plugins&pluginId=com.example.catalog";
  const { container } = render(
    <>
      <LinkLabel href={page} plugins={plugins} />
      <LinkLabel href={settings} plugins={plugins} />
    </>,
  );
  expect(container.textContent).toBe("PluginPlugin settings");
  plugins.names.set("com.example.catalog", "Catalog");
  act(() => {
    for (const listener of listeners) listener();
  });
  expect(container.textContent).toBe("CatalogCatalog settings");
});

it.each([
  [
    "buzz://plugin-install?repository=example-org%2Fexample-plugin&ref=main",
    "Click to install",
    "layout-grid",
  ],
  [docHref, "Meeting notes", "note"],
])("keeps the authored label beside the icon for %s", (href, label, icon) => {
  const markup = renderToStaticMarkup(<LinkLabel href={href} label={label} />);
  expect(markup).toContain(`tabler-icon-${icon}`);
  expect(textOf(markup)).toBe(label);
});

it("renders private channel links with the design-system lock icon", () => {
  const markup = renderToStaticMarkup(
    <LinkChannelKindContext value="private">
      <LinkLabel href="buzz://channel/private" label="#private" />
    </LinkChannelKindContext>,
  );
  expect(markup).toContain("tabler-icon-lock");
  expect(textOf(markup)).toBe("private");
});

it("uses the Solo bubble and keeps the full authored chat title", () => {
  const markup = renderToStaticMarkup(
    <LinkChannelKindContext value="chat">
      <LinkLabel href="buzz://channel/solo" label="#Design notes" />
    </LinkChannelKindContext>,
  );
  expect(markup).toContain('data-link-kind="chat"');
  expect(markup).toContain("tabler-icon-message-circle");
  expect(textOf(markup)).toBe("#Design notes");
});

it("renders public channel links with the hash icon", () => {
  const markup = renderToStaticMarkup(
    <LinkLabel href="buzz://channel/public" label="#public" />,
  );
  expect(markup).toContain("tabler-icon-hash");
  expect(textOf(markup)).toBe("public");
});

it("shows a supplied icon in place of the service's, with the label intact", () => {
  const href = "https://github.com/block/buzz/pull/1234";
  const icon = <TableIcon data-supplied="" className={styles.icon} />;
  const markup = renderToStaticMarkup(
    <LinkLabel href={href} label="Fix the lab" icon={icon} />,
  );
  expect(markup).toContain(renderToStaticMarkup(icon));
  expect(markup).not.toContain("tabler-icon-brand-github");
  expect(textOf(markup)).toBe("Fix the lab");
  // Authored formatting takes the supplied icon too.
  const formatted = renderToStaticMarkup(
    <LinkContentContext value={<em>Fix</em>}>
      <LinkLabel href={href} label="Fix" icon={icon} />
    </LinkContentContext>,
  );
  expect(formatted).toContain(renderToStaticMarkup(icon));
  expect(formatted).toContain("<em>Fix</em>");
});

it.each([
  "javascript:alert(1)",
  "JaVaScRiPt:alert(1)",
  "java\tscript:alert(1)",
  "data:text/html,hello",
  "//github.com/block/buzz",
  "buzz://unknown",
  "not a URL",
])("leaves unsupported destinations as plain text: %s", (href) => {
  expect(linkKind(href)).toBeNull();
  expect(
    renderToStaticMarkup(<LinkLabel href={href} label="Reference" />),
  ).toBe("Reference");
});

it("preserves the readable full label with a decorative service icon", () => {
  const href = "https://github.com/block/buzz/issues/1234";
  const markup = renderToStaticMarkup(<LinkLabel href={href} />);
  expect(markup).toContain('data-link-kind="github"');
  expect(markup).toContain('aria-hidden="true"');
  expect(textOf(markup)).toBe(href);
});

it.each([
  ["https://drive.google.com/drive/folders/example", "drive"],
  ["https://docs.google.com/document/d/example/edit", "document"],
  ["https://docs.google.com/spreadsheets/d/example/edit", "spreadsheet"],
  ["https://docs.google.com/presentation/d/example/edit", "presentation"],
  ["https://docs.google.com/forms/d/example/edit", "drive"],
])("recognizes Google Drive file types: %s", (url, kind) => {
  expect(linkKind(url)).toBe(kind);
});

it.each([
  ["https://www.figma.com/design/example", "figma"],
  ["https://www.notion.so/example", "notion"],
  ["https://team.notion.site/example", "notion"],
  ["https://workspace.slack.com/archives/example", "slack"],
  ["https://www.dropbox.com/scl/fi/example", "dropbox"],
  ["https://db.tt/example", "dropbox"],
  ["https://onedrive.live.com/?id=example", "onedrive"],
  ["https://1drv.ms/w/example", "onedrive"],
  ["https://example-my.sharepoint.com/personal/example", "onedrive"],
  ["https://example.sharepoint.com/sites/example", "web"],
  ["https://example-my.sharepoint.com.evil.test/personal/example", "web"],
  ["https://gitlab.com/example/project", "gitlab"],
  ["https://www.youtube.com/watch?v=example", "youtube"],
  ["https://youtu.be/example", "youtube"],
  ["https://www.loom.com/share/example", "loom"],
  ["https://us02web.zoom.us/j/example", "zoom"],
  ["https://zoom.com/j/example", "zoom"],
  ["https://teams.microsoft.com/l/meetup-join/example", "teams"],
  ["https://teams.live.com/meet/example", "teams"],
  ["https://teams.cloud.microsoft/l/meetup-join/example", "teams"],
])("renders the service icon for %s", (href, kind) => {
  expect(linkKind(href)).toBe(kind);
  const markup = renderToStaticMarkup(<LinkLabel href={href} />);
  expect(markup).toContain(`data-link-kind="${kind}"`);
});

it.each([45, 46])(
  "caps raw URL labels at 45 characters (source length %i)",
  (length) => {
    const href = "https://figma.com/design/".padEnd(length, "a");
    const markup = renderToStaticMarkup(<LinkLabel href={href} />);
    const text = textOf(markup);
    expect(text).toBe(
      length <= 45 ? href : `${href.slice(0, 34)}…${href.slice(-10)}`,
    );
  },
);

it("distinguishes long raw URLs by their final ten characters", () => {
  const prefix = "https://example.test/appsecreporter/dashboard/bundles/";
  const suffixes = ["0123456789", "abcdefghij", "klmnopqrst"];
  const labels = suffixes.map((suffix) => {
    const href = `${prefix}${"a".repeat(48)}${suffix}`;
    const markup = renderToStaticMarkup(<LinkLabel href={href} />);
    const text = textOf(markup) ?? "";
    expect(Array.from(text)).toHaveLength(45);
    expect(text).toBe(`https://example.test/appsecreporte…${suffix}`);
    return text;
  });
  expect(new Set(labels).size).toBe(3);
});

it("keeps whole Unicode code points at both ends of a shortened URL", () => {
  const href = `https://example.test/${"a".repeat(12)}😀${"b".repeat(20)}😀123456789`;
  const markup = renderToStaticMarkup(<LinkLabel href={href} />);
  expect(textOf(markup)).toBe(
    `https://example.test/${"a".repeat(12)}😀…😀123456789`,
  );
  expect(Array.from(textOf(markup) ?? "")).toHaveLength(45);
});

it("preserves authored labels on long URLs", () => {
  const href = `https://figma.com/design/${"a".repeat(100)}`;
  const label = "View the full design and all of the discussion notes";
  const markup = renderToStaticMarkup(<LinkLabel href={href} label={label} />);
  expect(textOf(markup)).toBe(label);
});

it("truncates a Unicode URL when Markdown encodes its destination", () => {
  const label =
    "https://www.figma.com/design/example/Builderlab-Café-Branding?node-id=1119-21207";
  const href = new URL(label).href;
  const markup = renderToStaticMarkup(
    <LinkLabelContext value={label}>
      <LinkContentContext value={[label]}>
        <LinkLabel href={href} />
      </LinkContentContext>
    </LinkLabelContext>,
  );
  expect(textOf(markup)).toBe(`${label.slice(0, 34)}…${label.slice(-10)}`);
});

it.each(["figma.com", "teams.microsoft.com"])(
  "does not brand lookalike destinations for %s",
  (host) => {
    expect(linkKind(`https://${host}.example.com/file`)).toBe("web");
    expect(linkKind(`https://fake${host}/file`)).toBe("web");
    expect(linkKind(`https://example.com/${host}`)).toBe("web");
    expect(linkKind(`https://${host}@example.com/file`)).toBe("web");
  },
);
it("does not mistake lookalike hosts or URL paths for Google Drive", () => {
  expect(linkKind("https://drive.google.com.example.com/file")).toBe("web");
  expect(linkKind("https://example.com/drive.google.com")).toBe("web");
});

it.each([false, true])(
  "renders a neutral table glyph for Google Sheets, including rich labels (%s)",
  (rich) => {
    const href = "https://docs.google.com/spreadsheets/d/example/edit";
    const markup = renderToStaticMarkup(
      <LinkContentContext
        value={rich ? <strong>the tracker</strong> : undefined}
      >
        <LinkLabel href={href} label="the tracker" />
      </LinkContentContext>,
    );
    expect(markup).toContain("tabler-icon-table");
    expect(textOf(markup)).toBe("the tracker");
  },
);

it("keeps the icon with the whole first character of a label", () => {
  const markup = renderToStaticMarkup(
    <LinkLabelContext value="👩🏽‍💻-builders">
      <LinkLabel href="buzz://channel/builders" />
    </LinkLabelContext>,
  );
  const container = document.createElement("div");
  container.innerHTML = markup;
  expect(container.querySelector(`.${styles.lead}`)?.textContent).toBe(
    "👩🏽‍💻",
  );
  expect(container.textContent).toBe("👩🏽‍💻-builders");
});

it("renders same-community HTTPS /open/ links as Buzz links and leaves other origins as web", () => {
  const origin = "https://community.example";
  const event = "a".repeat(64);
  const root = "b".repeat(64);
  const sameThread = `${origin}/open/message?channel=general&id=${event}&thread=${root}`;
  const otherThread = `https://other.example/open/message?channel=general&id=${event}&thread=${root}`;

  expect(linkKind(sameThread, origin)).toBe("thread");
  expect(linkKind(sameThread, "https://other.example")).toBe("web");
  expect(linkKind(sameThread)).toBe("web");

  const sameMarkup = renderToStaticMarkup(
    <LinkCommunityOriginContext value={origin}>
      <LinkLabelContext value="Alice in #general">
        <LinkLabel href={sameThread} />
      </LinkLabelContext>
    </LinkCommunityOriginContext>,
  );
  expect(sameMarkup).toContain('data-link-kind="thread"');
  expect(sameMarkup).toContain("tabler-icon-message-2");
  expect(textOf(sameMarkup)).toBe("Alice in #general");

  const otherMarkup = renderToStaticMarkup(
    <LinkCommunityOriginContext value={origin}>
      <LinkLabel href={otherThread} />
    </LinkCommunityOriginContext>,
  );
  expect(otherMarkup).toContain('data-link-kind="web"');
  expect(otherMarkup).toContain("tabler-icon-world");
});
