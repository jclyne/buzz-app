// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { expect, it, vi } from "vitest";
import type { LinkRenderer } from "../../features/conversation/contracts";
import { MessageLink } from "../../features/conversation/MessageLink";
import { eventDto } from "../../features/relay/events";
import { signed } from "../../features/relay/testing";
import type { Contribution } from "../../plugins/contributions";
import { issuedContribution } from "../../plugins/provenance";
import { ToastProvider } from "../../shared/design-system/ui/Toast";
import { DocLink } from "./DocLink";
import { PLUGIN_ID } from "./links";
import { DOC_KIND, docUrl } from "./model";
import { advance, gate, workspaceFixture } from "./ui-testing";

function docLinks(f: Awaited<ReturnType<typeof workspaceFixture>>) {
  const entries: readonly Contribution<LinkRenderer>[] = [
    {
      key: `${PLUGIN_ID}/doc`,
      pluginId: PLUGIN_ID,
      revision: "bundled",
      id: "doc",
      title: "Doc links",
      matches: () => true,
      component: ({ url }) => (
        <DocLink url={url} getWorkspace={() => f.workspace} />
      ),
    },
  ];
  for (const entry of entries) issuedContribution(entry);
  const registry = { snapshot: () => entries, subscribe: () => () => {} };
  return (url: string, label?: string) => (
    <MessageLink
      url={url}
      label={label}
      registry={registry}
      onOpenLink={() => true}
      session={f.session}
    />
  );
}

it("resolves a cold Doc link after roster discovery interrupts its first read", async () => {
  vi.useFakeTimers();
  const interrupted = gate();
  let first = true;
  const f = await workspaceFixture({}, (session) => ({
    ...session,
    channels: {
      ...session.channels,
      async resolve(ids, options) {
        if (first) {
          first = false;
          interrupted.release();
          throw new DOMException("Stale channel resolution", "AbortError");
        }
        await session.channels.resolve?.(ids, options);
      },
    },
  }));
  const doc = f.seed("Meeting notes", "Signed doc content");
  const url = docUrl(doc, f.origin);
  render(<ToastProvider>{docLinks(f)(url)}</ToastProvider>);
  await act(async () => interrupted.promise);
  expect(screen.getByRole("link", { name: "Docs" })).toHaveAttribute(
    "href",
    url,
  );
  await advance(1_000);
  expect(screen.getByRole("link", { name: doc.title })).toHaveAttribute(
    "href",
    url,
  );
});

it("resolves a bare Doc link from metadata without fetching the body", async () => {
  const f = await workspaceFixture({ artifactReadMode: "compact" });
  const doc = f.seed("Meeting notes", "Signed doc content");
  const url = docUrl(doc, f.origin);
  render(<ToastProvider>{docLinks(f)(url)}</ToastProvider>);
  expect(await screen.findByRole("link", { name: doc.title })).toHaveAttribute(
    "href",
    url,
  );
  expect(f.artifactReads.snapshot()).toMatchObject({
    summaryReads: 1,
    fullRevisions: 0,
  });
});

it("names a bare link for the current reader, follows renames, and drops the title when access is revoked", async () => {
  const readFinished = gate();
  const releaseRead = gate();
  let holdTitleRead = false;
  const f = await workspaceFixture({ live: true }, (session) => ({
    ...session,
    async snapshotRead(filters, options) {
      if (!session.snapshotRead) throw new Error("Missing relay read");
      const result = await session.snapshotRead(filters, options);
      if (
        holdTitleRead &&
        filters.some((filter) => filter.kinds?.includes(DOC_KIND))
      ) {
        readFinished.release();
        await releaseRead.promise;
      }
      return result;
    },
  }));
  const doc = f.seed("Meeting notes", "Signed doc content");
  const storage = f.channels.get(doc.channel);
  if (!storage) throw new Error("Missing storage");
  storage.creator = f.carl.pubkey;
  storage.roles = { [f.carl.pubkey]: "owner", [f.viewer.pubkey]: "guest" };
  const url = docUrl(doc, f.origin);
  const link = docLinks(f);
  render(
    <ToastProvider>
      {link(url)}
      {link(url, "Read the notes")}
    </ToastProvider>,
  );
  expect(
    await screen.findByRole("link", { name: "Meeting notes" }),
  ).toHaveAttribute("href", url);
  expect(screen.getByRole("link", { name: "Read the notes" })).toHaveAttribute(
    "href",
    url,
  );
  await waitFor(() => expect(f.liveChannels()).toContain(doc.channel));
  const event = await f.edit(f.carl, doc, {
    title: "Updated notes",
    markdown: doc.markdown,
  });
  await act(async () => f.deliver(eventDto(event)));
  expect(
    await screen.findByRole("link", { name: "Updated notes" }),
  ).toBeVisible();
  holdTitleRead = true;
  const late = await f.edit(f.carl, doc, {
    title: "Late result",
    markdown: doc.markdown,
  });
  await act(async () => f.deliver(eventDto(late)));
  await readFinished.promise;
  delete storage.roles[f.viewer.pubkey];
  act(() =>
    f.deliver(
      eventDto(
        signed(f.relay, {
          kind: 39002,
          created_at: 2_000_000_000,
          content: "",
          tags: [
            ["d", doc.channel],
            ["t", "system"],
            ["p", f.carl.pubkey, "", "owner"],
          ],
        }),
      ),
    ),
  );
  try {
    expect(await screen.findByRole("link", { name: "Docs" })).toHaveAttribute(
      "href",
      url,
    );
  } finally {
    await act(async () => releaseRead.release());
  }
  expect(screen.queryByRole("link", { name: "Updated notes" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Late result" })).toBeNull();
  expect(screen.getByRole("link", { name: "Read the notes" })).toBeVisible();
});

it("uses the fallback for inaccessible and other-community Docs", async () => {
  const f = await workspaceFixture();
  const doc = f.seed("Private notes", "Private content");
  const inaccessible = f.seed("Other reader’s notes", "Private content");
  const storage = f.channels.get(inaccessible.channel);
  if (!storage) throw new Error("Missing storage");
  delete storage.roles[f.viewer.pubkey];
  storage.creator = f.carl.pubkey;
  storage.roles[f.carl.pubkey] = "owner";
  const local = docUrl(doc, f.origin);
  const foreign = docUrl(doc, "https://other.example");
  const privateUrl = docUrl(inaccessible, f.origin);
  const link = docLinks(f);
  render(
    <ToastProvider>
      {link(local)}
      {link(foreign)}
      {link(privateUrl)}
    </ToastProvider>,
  );
  expect(
    await screen.findByRole("link", { name: "Private notes" }),
  ).toHaveAttribute("href", local);
  expect(
    screen
      .getAllByRole("link", { name: "Docs" })
      .map((item) => item.getAttribute("href")),
  ).toEqual([foreign, privateUrl]);
});
