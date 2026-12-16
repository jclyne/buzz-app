import { SubtaskIcon } from "../../shared/design-system/icons";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, expect, it, vi } from "vitest";
import { PluginRuntime } from "../../plugins/runtime";
import { ConversationService } from "./service";
import { resolveLink } from "./link-claims";
import { SettingsCardsService } from "../settings/service";
import { PanelsService } from "../panels/service";
import { ChannelMembersDialog } from "../../bundled/channels/ChannelMembersDialog";
import { ChannelGeneralAccess } from "../../bundled/channels/ChannelGeneralAccess";
import { DocumentEditor } from "../messages/DocumentEditor";
import { inlineMatches } from "./InlineText";
import type { PluginModule } from "../../plugins/api";
import type { ChannelMessage } from "../relay/contracts";
import type { InlineRenderer } from "./contracts";
import type { Contribution } from "../../plugins/contributions";
import * as emoji from "../../bundled/emoji";
import * as mentions from "../../bundled/mentions";
import * as links from "../../bundled/links";
import {
  formatDayGroupLabel,
  formatFullTimestamp,
  formatItemTimestamp,
} from "../../shared/datetime";
import { relativeTimestamp } from "../../shared/relative-timestamp";

const Component = () => null;
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const dispose of cleanups.splice(0)) await dispose();
});
function harness(module: PluginModule) {
  const root = new Context();
  const runtime = new PluginRuntime(root, async () => module);
  const service = new ConversationService(root);
  cleanups.push(async () => {
    await runtime.dispose();
    await root.fiber.dispose();
  });
  const plugin = {
    manifest: { id: "test.tools", name: "Tools", apiVersion: 1 as const },
    enabled: true,
    source: "external" as const,
    revision: "one",
    previous: null,
    reloadable: true,
    error: null,
  };
  return { service, runtime, plugin };
}
it("registers both surfaces under the injecting plugin scope, removes and replaces exact instances", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      const conversation = ctx.conversation;
      expect(conversation.messageOpenActions).toBe(true);
      expect(conversation.summaryAccessories).toBe(true);
      expect(conversation.attachmentSizes).toBe(true);
      expect(conversation.sendTools).toBe(true);
      expect(conversation.ui.MembersDialog).toBe(ChannelMembersDialog);
      expect(conversation.ui.GeneralAccess).toBe(ChannelGeneralAccess);
      expect(conversation.ui.DocumentEditor).toBe(DocumentEditor);
      expect(conversation.ui.SubtaskIcon).toBe(SubtaskIcon);
      expect(conversation.ui.Composer).toBe(conversation.ui.Composer);
      expect(conversation.ui.Message).toBe(conversation.ui.Message);
      expect(conversation.ui.Message.supportsActionHeaderRef).toBe(true);
      expect(conversation.ui.Thread).toBe(conversation.ui.Thread);
      expect(conversation.ui.Conversation).toBe(conversation.ui.Conversation);
      // Plugins get the host's own labels; their output is tested at the owner.
      expect(conversation.format).toEqual({
        itemTimestamp: formatItemTimestamp,
        dayGroupLabel: formatDayGroupLabel,
        fullTimestamp: formatFullTimestamp,
        relativeTimestamp,
      });
      ctx.conversation.registerTool({
        id: "tool",
        title: "Tool",
        component: Component,
      });
      ctx.conversation.registerInline({
        id: "inline",
        title: "Inline",
        component: Component,
        matches: () => [],
      });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() => expect(h.service.tools.snapshot()).toHaveLength(1));
  const first = h.service.tools.snapshot()[0];
  expect(first?.pluginId).toBe(h.plugin.manifest.id);
  expect(h.service.inline.snapshot()).toHaveLength(1);
  h.runtime.reconcile([]);
  await vi.waitFor(() => expect(h.service.tools.snapshot()).toHaveLength(0));
  expect(h.service.inline.snapshot()).toHaveLength(0);
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() => expect(h.service.tools.snapshot()).toHaveLength(1));
  expect(h.service.tools.snapshot()[0]).not.toBe(first);
});
it("provides ui.Tabs only while a plugin supplies the tab workspace", async () => {
  const Tabs = () => null;
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      ctx.conversation.registerTabs(Tabs);
    },
  });
  expect(h.service.ui.Tabs).toBeUndefined();
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() => expect(h.service.ui.Tabs).toBeDefined());
  expect(h.service.ui.Tabs).toBe(h.service.ui.Tabs);
  h.runtime.reconcile([]);
  await vi.waitFor(() => expect(h.service.ui.Tabs).toBeUndefined());
});
it("reports the slots the active ui.Workspace provider declares", async () => {
  const Workspace = () => null;
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      ctx.conversation.registerWorkspace(Workspace, {
        slots: { headerActions: true },
      });
    },
  });
  expect(h.service.workspaceSlots).toBeUndefined();
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.service.workspaceSlots).toEqual({ headerActions: true }),
  );
  h.runtime.reconcile([]);
  await vi.waitFor(() => expect(h.service.workspaceSlots).toBeUndefined());
});
it("reports no slots for a ui.Workspace provider that declares none", async () => {
  const Workspace = () => null;
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      ctx.conversation.registerWorkspace(Workspace);
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() => expect(h.service.ui.Workspace).toBeDefined());
  expect(h.service.workspaceSlots).toBeUndefined();
});
it("bundled Emoji really registers a picker and a renderer, including reaction metadata", async () => {
  const h = harness(emoji);
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() => expect(h.service.tools.snapshot()).toHaveLength(1));
  const custom = { shortcode: "party", url: "https://a.test/body" };
  const row: ChannelMessage = {
    id: "row",
    channelId: "c",
    authorId: "a",
    createdAt: 1,
    content: ":party:",
    mentions: [],
    attachments: [],
    reactions: [],
    replyCount: 0,
    participants: [],
    emoji: [custom],
  };
  const content = { text: ":party:", message: row };
  expect(inlineMatches(content, h.service.inline.snapshot())).toHaveLength(1);
  expect(
    inlineMatches(
      { ...content, reaction: { content: ":party:", events: [] } },
      h.service.inline.snapshot(),
    ),
  ).toHaveLength(0);
  expect(
    inlineMatches(
      {
        ...content,
        reaction: { content: ":party:", emoji: custom, events: [] },
      },
      h.service.inline.snapshot(),
    ),
  ).toHaveLength(1);
});
it("waits for successful activation and rolls back both surfaces on apply failure", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      ctx.conversation.registerTool({
        id: "tool",
        title: "Tool",
        component: Component,
      });
      throw new Error("broken activation");
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.runtime.snapshot()[h.plugin.manifest.id]?.status).toBe("failed"),
  );
  expect(h.service.tools.snapshot()).toHaveLength(0);
});
it("validates ranges, skips failures, and deterministically resolves overlap", () => {
  const renderers = [
    () => {
      throw new Error("bad matcher");
    },
    () => [
      { start: -1, end: 2 },
      { start: 1, end: 3 },
      { start: 2, end: 100 },
      { start: 3, end: 3 },
    ],
    () => [
      { start: 0, end: 2 },
      { start: 3, end: 4 },
    ],
  ].map(
    (matches, i) =>
      ({
        key: `${i}`,
        pluginId: `${i}`,
        revision: "one",
        id: `${i}`,
        title: "test",
        component: Component,
        matches,
      }) satisfies Contribution<InlineRenderer>,
  );
  expect(
    inlineMatches(
      { text: "test", message: {} as ChannelMessage },
      renderers,
    ).map(({ start, end }) => [start, end]),
  ).toEqual([
    [1, 3],
    [3, 4],
  ]);
});

it("bundled Mentions registers only a chooser and removal leaves the host UI available", async () => {
  const h = harness(mentions);
  const composer = h.service.ui.Composer;
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() => expect(h.service.tools.snapshot()).toHaveLength(1));
  expect(h.service.tools.snapshot()[0]?.title).toBe("Mentions");
  expect(h.service.inline.snapshot()).toHaveLength(0);
  h.runtime.reconcile([]);
  await vi.waitFor(() => expect(h.service.tools.snapshot()).toHaveLength(0));
  expect(h.service.ui.Composer).toBe(composer);
});

it("draws a plugin link with its plugin's renderer, not one a scope registered under that plugin's id", async () => {
  const renderer = (id: string, order?: number) => ({
    id,
    title: id,
    matches: () => true,
    order,
    component: Component,
  });
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      if (ctx.pluginOwner?.id === "test.owner")
        ctx.conversation.registerLink(renderer("own"));
      else
        ctx
          .extend({ pluginOwner: { id: "test.owner", revision: "one" } })
          .conversation.registerLink(renderer("claimed", -100));
    },
  });
  const owner = { ...h.plugin.manifest, id: "test.owner" };
  h.runtime.reconcile([h.plugin, { ...h.plugin, manifest: owner }]);
  await vi.waitFor(() => expect(h.service.links.snapshot()).toHaveLength(2));
  const link = "buzz://plugin?id=test.owner&page=home";
  expect(resolveLink(link, h.service.links.snapshot())?.key).toBe(
    "test.owner/own",
  );
});

it("bundled Links registers, withdraws, and restores a fresh renderer", async () => {
  const h = harness(links);
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() => expect(h.service.links.snapshot()).toHaveLength(1));
  const first = h.service.links.snapshot()[0];
  expect(first?.matches("https://github.com/block/buzz")).toBe(true);
  expect(first?.matches("javascript:alert(1)")).toBe(false);
  h.runtime.reconcile([]);
  await vi.waitFor(() => expect(h.service.links.snapshot()).toHaveLength(0));
  h.runtime.reconcile([{ ...h.plugin, revision: "two" }]);
  await vi.waitFor(() => expect(h.service.links.snapshot()).toHaveLength(1));
  expect(h.service.links.snapshot()[0]).not.toBe(first);
  expect(h.service.links.snapshot()[0]?.revision).toBe("two");
});

it("accepts a boolean ownsSurface on a message renderer and rejects anything else", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      const base = { title: "Card", matches: () => true, component: Component };
      for (const ownsSurface of ["true", 1, null, {}])
        expect(() =>
          ctx.conversation.registerMessage({
            ...base,
            id: "bad",
            ownsSurface,
          } as never),
        ).toThrow("ownsSurface");
      ctx.conversation.registerMessage({ ...base, id: "plain" });
      ctx.conversation.registerMessage({
        ...base,
        id: "boxed",
        ownsSurface: false,
      });
      ctx.conversation.registerMessage({
        ...base,
        id: "owned",
        ownsSurface: true,
      });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(
      h.service.messages
        .snapshot()
        .map((entry) => [entry.id, entry.ownsSurface]),
    ).toEqual([
      ["plain", undefined],
      ["boxed", false],
      ["owned", true],
    ]),
  );
});

it("rejects a message action whose pressed state is not a function", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      const base = {
        id: "save",
        title: "Save",
        matches: () => true,
        component: Component,
      };
      for (const pressed of [true, "yes", {}, null])
        expect(() =>
          ctx.conversation.registerMessageAction({
            ...base,
            pressed,
          } as never),
        ).toThrow("matcher");
      ctx.conversation.registerMessageAction({ ...base, pressed: () => false });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.runtime.snapshot()[h.plugin.manifest.id]?.status).toBe("active"),
  );
});

it("accepts a tool placed beside Send and rejects any other placement", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      const base = { id: "count", title: "Word count", component: Component };
      for (const placement of ["header", "", 1])
        expect(() =>
          ctx.conversation.registerTool({ ...base, placement } as never),
        ).toThrow("Invalid tool placement");
      ctx.conversation.registerTool({ ...base, placement: "send" });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.runtime.snapshot()[h.plugin.manifest.id]?.status).toBe("active"),
  );
  expect(h.service.tools.snapshot().map((tool) => tool.placement)).toEqual([
    "send",
  ]);
});

it("rejects a link renderer order that is neither a number nor a function", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      const base = { id: "link", title: "Link", matches: () => true };
      for (const order of [null, "100", {}, true]) {
        expect(() =>
          ctx.conversation.registerLink({
            ...base,
            order,
            component: Component,
          } as never),
        ).toThrow("order");
      }
      ctx.conversation.registerLink({
        ...base,
        order: (url) => (url.startsWith("https://") ? 100 : 0),
        component: Component,
      });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() => expect(h.service.links.snapshot()).toHaveLength(1));
  expect(h.runtime.snapshot()[h.plugin.manifest.id]?.status).toBe("active");
});

it("registers link previews and withdraws them with their plugin", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      const base = { id: "preview", title: "Preview", matches: () => true };
      for (const order of [null, "100", {}, true]) {
        expect(() =>
          ctx.conversation.registerLinkPreview({
            ...base,
            order,
            component: Component,
          } as never),
        ).toThrow("order");
      }
      expect(() =>
        ctx.conversation.registerLinkPreview({
          ...base,
          matches: undefined,
          component: Component,
        } as never),
      ).toThrow("matcher");
      const status = () => "ready" as const;
      const subscribe = () => () => {};
      for (const partial of [
        { status },
        { subscribe },
        { status, subscribe },
        { status, subscribe, settings: "" },
        { status, subscribe, settings: "tracker/setup" },
        { status, subscribe, settings: "Setup" },
        { status, subscribe, settings: "x".repeat(129) },
        { settings: 7 },
        { settings: "-setup" },
      ])
        expect(() =>
          ctx.conversation.registerLinkPreview({
            ...base,
            id: "partial",
            ...partial,
            component: Component,
          } as never),
        ).toThrow(/status|settings/);
      ctx.conversation.registerLinkPreview({
        ...base,
        order: 100,
        component: Component,
      });
      ctx.conversation.registerLinkPreview({
        ...base,
        id: "needs-setup",
        status: () => "needs-setup",
        subscribe,
        settings: "setup",
        component: Component,
      });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.service.linkPreviews.snapshot()).toHaveLength(2),
  );
  h.runtime.reconcile([]);
  await vi.waitFor(() =>
    expect(h.service.linkPreviews.snapshot()).toHaveLength(0),
  );
});

it("registers identity marks and withdraws them with their plugin", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      expect(() =>
        ctx.conversation.registerIdentityMark({
          id: "Bad id",
          title: "Check",
          component: Component,
        }),
      ).toThrow("id, title and component");
      expect(() =>
        ctx.conversation.registerIdentityMark({
          id: "check",
          title: "Check",
        } as never),
      ).toThrow("id, title and component");
      ctx.conversation.registerIdentityMark({
        id: "check",
        title: "Check",
        component: Component,
      });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.service.identityMarks.snapshot()).toHaveLength(1),
  );
  expect(h.runtime.snapshot()[h.plugin.manifest.id]?.status).toBe("active");
  h.runtime.reconcile([]);
  await vi.waitFor(() =>
    expect(h.service.identityMarks.snapshot()).toHaveLength(0),
  );
});

it("registers a send gate with only an id and hold, and withdraws it with its plugin", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      expect(() =>
        ctx.conversation.registerSendGate({ id: "gate" } as never),
      ).toThrow("id and hold function");
      ctx.conversation.registerSendGate({ id: "gate", hold: () => false });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.service.sendGates.snapshot()).toHaveLength(1),
  );
  h.runtime.reconcile([]);
  await vi.waitFor(() =>
    expect(h.service.sendGates.snapshot()).toHaveLength(0),
  );
});

it("registers a details policy and withdraws it with its plugin", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      expect(() =>
        ctx.conversation.registerDetailsPolicy({
          id: "solo",
          title: "Solo",
        } as never),
      ).toThrow("id, title and opensByDefault");
      expect(() =>
        ctx.conversation.registerDetailsPolicy({
          id: "Bad id",
          title: "Solo",
          opensByDefault: () => true,
        }),
      ).toThrow("id, title and opensByDefault");
      ctx.conversation.registerDetailsPolicy({
        id: "solo",
        title: "Solo",
        opensByDefault: () => true,
      });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.service.detailsPolicies.snapshot()).toHaveLength(1),
  );
  h.runtime.reconcile([]);
  await vi.waitFor(() =>
    expect(h.service.detailsPolicies.snapshot()).toHaveLength(0),
  );
});

it("registers a composer default and withdraws it with its plugin", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      expect(() =>
        ctx.conversation.registerComposerDefault({
          id: "owner",
          recipient: () => undefined,
        } as never),
      ).toThrow("id, recipient and subscribe");
      ctx.conversation.registerComposerDefault({
        id: "owner",
        recipient: () => "a".repeat(64),
        subscribe: () => () => {},
      });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.service.composerDefaults.snapshot()).toHaveLength(1),
  );
  h.runtime.reconcile([]);
  await vi.waitFor(() =>
    expect(h.service.composerDefaults.snapshot()).toHaveLength(0),
  );
});

it("publishes a kept message for a plugin", async () => {
  const send = vi.fn(() => "event-id");
  const session = { messages: { send } } as never;
  const message = {
    channelId: "channel",
    text: "Later",
    recipients: [],
    references: [],
    attachments: [],
    picks: {},
  };
  let publish: ConversationService["publish"] | undefined;
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      publish = ctx.conversation.publish.bind(ctx.conversation);
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() => expect(publish).toBeDefined());
  await expect(publish?.(session, message)).resolves.toBe("event-id");
  expect(send).toHaveBeenCalledExactlyOnceWith(
    "channel",
    "Later",
    [],
    [],
    undefined,
    [],
    {},
  );
});

it("rejects an attachment renderer order that is neither a number nor a function", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      const base = { id: "file", title: "File", matches: () => true };
      for (const order of [null, "100", {}, true]) {
        expect(() =>
          ctx.conversation.registerAttachment({
            ...base,
            order,
            component: Component,
          } as never),
        ).toThrow("order");
      }
      ctx.conversation.registerAttachment({
        ...base,
        order: (attachment) => (attachment.kind === "file" ? -10 : 0),
        component: Component,
      });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.service.attachments.snapshot()).toHaveLength(1),
  );
  expect(h.runtime.snapshot()[h.plugin.manifest.id]?.status).toBe("active");
});

it("withdraws link presentation when plugin activation fails", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      ctx.conversation.registerLink({
        id: "link",
        title: "Link",
        matches: () => true,
        component: Component,
      });
      throw new Error("failed link plugin");
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.runtime.snapshot()[h.plugin.manifest.id]?.status).toBe("failed"),
  );
  expect(h.service.links.snapshot()).toHaveLength(0);
});

it("owns completion registration through disable, replacement and failed activation", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      ctx.conversation.registerCompletion({
        id: "completion",
        title: "Completion",
        match: () => null,
        component: Component,
      });
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.service.completions.snapshot()).toHaveLength(1),
  );
  const first = h.service.completions.snapshot()[0];
  h.runtime.reconcile([]);
  await vi.waitFor(() =>
    expect(h.service.completions.snapshot()).toHaveLength(0),
  );
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.service.completions.snapshot()).toHaveLength(1),
  );
  expect(h.service.completions.snapshot()[0]).not.toBe(first);
  const broken = harness({
    inject: ["conversation"],
    apply(ctx) {
      ctx.conversation.registerCompletion({
        id: "completion",
        title: "Completion",
        match: () => null,
        component: Component,
      });
      throw new Error("failure after registration");
    },
  });
  broken.runtime.reconcile([broken.plugin]);
  await vi.waitFor(() =>
    expect(broken.runtime.snapshot()[broken.plugin.manifest.id]?.status).toBe(
      "failed",
    ),
  );
  expect(broken.service.completions.snapshot()).toHaveLength(0);
});
it("makes a supplement only through registerCompletionSupplement", async () => {
  const provider = {
    title: "Rows",
    match: () => null,
    component: Component,
  };
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      ctx.conversation.registerCompletion({ ...provider, id: "owner" });
      ctx.conversation.registerCompletionSupplement({
        ...provider,
        id: "rows",
      });
      expect(() =>
        ctx.conversation.registerCompletion({
          ...provider,
          id: "refused",
          supplement: true,
        }),
      ).toThrow("registerCompletionSupplement");
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(
      h.service.completions
        .snapshot()
        .map(({ id, supplement }) => [id, supplement === true]),
    ).toEqual([
      ["owner", false],
      ["rows", true],
    ]),
  );
});
it.each([
  [emoji, ["typeahead"]],
  [mentions, ["typeahead", "folders", "skills"]],
])(
  "bundled plugin registers its own completion providers",
  async (module, ids) => {
    const h = harness(module);
    h.runtime.reconcile([h.plugin]);
    await vi.waitFor(() =>
      expect(h.service.completions.snapshot().map(({ id }) => id)).toEqual(ids),
    );
    expect(
      h.service.completions.snapshot().map(({ pluginId }) => pluginId),
    ).toEqual(ids.map(() => h.plugin.manifest.id));
  },
);

it.each(["accessories", "gutterMarks"] as const)(
  "owns %s through disable, replacement and failed activation",
  async (registry) => {
    const register = (ctx: Context) => {
      if (registry === "gutterMarks") {
        ctx.conversation.registerGutterMark?.({
          id: "review",
          title: "Review",
          matches: () => true,
          badge: Component,
          open: () => false,
        });
      } else
        ctx.conversation.registerAccessory({
          id: "status",
          title: "Status",
          placement: "summary",
          component: Component,
        });
    };
    const h = harness({
      inject: ["conversation"],
      apply(ctx) {
        register(ctx);
      },
    });
    h.runtime.reconcile([h.plugin]);
    await vi.waitFor(() =>
      expect(h.service[registry].snapshot()).toHaveLength(1),
    );
    const first = h.service[registry].snapshot()[0];
    h.runtime.reconcile([]);
    await vi.waitFor(() =>
      expect(h.service[registry].snapshot()).toHaveLength(0),
    );
    h.runtime.reconcile([h.plugin]);
    await vi.waitFor(() =>
      expect(h.service[registry].snapshot()).toHaveLength(1),
    );
    expect(h.service[registry].snapshot()[0]).not.toBe(first);
    const broken = harness({
      inject: ["conversation"],
      apply(ctx) {
        register(ctx);
        throw new Error("failed after registration");
      },
    });
    broken.runtime.reconcile([broken.plugin]);
    await vi.waitFor(() =>
      expect(broken.runtime.snapshot()[broken.plugin.manifest.id]?.status).toBe(
        "failed",
      ),
    );
    expect(broken.service[registry].snapshot()).toHaveLength(0);
  },
);

it("retires plugin chat menu contributions when their plugin is disabled", async () => {
  const h = harness({
    inject: ["conversation"],
    apply(ctx) {
      ctx.conversation.registerChatMenu(Component);
    },
  });
  h.runtime.reconcile([h.plugin]);
  await vi.waitFor(() =>
    expect(h.service.chatMenus.snapshot()).toHaveLength(1),
  );
  h.runtime.reconcile([]);
  await vi.waitFor(() =>
    expect(h.service.chatMenus.snapshot()).toHaveLength(0),
  );
});

it("lets link previews observe matched panels without exposing panel registration or opening", async () => {
  const root = new Context();
  root.provide("pluginStatus", {
    isActive: () => true,
    subscribe: () => () => {},
  });
  new PanelsService(root);
  const service = new ConversationService(root);
  cleanups.push(() => root.fiber.dispose());
  expect(service.linkPanels).not.toHaveProperty("register");
  expect(service.linkPanels).not.toHaveProperty("handleOpenRequests");
  const url = "https://docs.example/guide";
  const listener = vi.fn();
  const stop = service.linkPanels?.subscribe(listener);
  const fiber = root
    .extend({ pluginOwner: { id: "docs", revision: "one" } })
    .plugin((ctx) => {
      ctx.panels.register({
        id: "guide",
        title: "Guide",
        matches: (target) => target === url,
        component: () => null,
      });
    });
  await fiber.await();
  expect(listener).toHaveBeenCalled();
  expect(service.linkPanels?.resolve(url)?.key).toBe("docs/guide");
  stop?.();
});

it("reports which plugin Settings cards a link preview setup card can open", async () => {
  const root = new Context();
  root.provide("pluginStatus", {
    isActive: () => true,
    subscribe: () => () => {},
  });
  new SettingsCardsService(root);
  const service = new ConversationService(root);
  const listener = vi.fn();
  const stop = service.settings.subscribe(listener);
  expect(service.settings.has("tracker/setup")).toBe(false);
  let visible: boolean | "pending" = false;
  const visibilityListeners = new Set<() => void>();
  const setVisible = (next: typeof visible) => {
    visible = next;
    for (const each of [...visibilityListeners]) each();
  };
  const fiber = root
    .extend({ pluginOwner: { id: "tracker", revision: "one" } })
    .plugin((ctx) => {
      ctx.settingsCards.register({
        id: "setup",
        title: "Tracker",
        component: () => null,
      });
      ctx.settingsCards.register({
        id: "gated",
        title: "Tracker admin",
        visibility: {
          snapshot: () => visible,
          subscribe: (each) => {
            visibilityListeners.add(each);
            return () => visibilityListeners.delete(each);
          },
          ensure: () => () => {},
        },
        component: () => null,
      });
    });
  await fiber.await();
  expect(service.settings.has("tracker/setup")).toBe(true);
  expect(service.settings.has("other/setup")).toBe(false);
  expect(listener).toHaveBeenCalled();
  expect(service.settings.has("tracker/gated")).toBe(false);
  listener.mockClear();
  setVisible(true);
  expect(listener).toHaveBeenCalled();
  expect(service.settings.has("tracker/gated")).toBe(true);
  setVisible("pending");
  expect(service.settings.has("tracker/gated")).toBe(false);
  setVisible(false);
  expect(service.settings.has("tracker/gated")).toBe(false);
  setVisible(true);
  await fiber.dispose();
  expect(service.settings.has("tracker/setup")).toBe(false);
  expect(service.settings.has("tracker/gated")).toBe(false);
  stop();
  await root.fiber.dispose();
});
