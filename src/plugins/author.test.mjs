import { test, expect } from "vitest";
import { mkdtemp, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

test("generated author package exposes shared messages, captured-read Undo, host, identity names, agent sessions, decisions, page navigation metadata, and composer send gates", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const dir = await mkdtemp(join(tmpdir(), "buzz-author-consumer-"));
  const env = {
    ...process.env,
    PATH: `${resolve(root, "bin")}:${process.env.PATH}`,
  };
  const run = (command, args) => {
    const result = spawnSync(command, args, {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  };
  try {
    await symlink(
      resolve(root, "node_modules"),
      join(dir, "node_modules"),
      "dir",
    );
    run("node", ["scripts/build-author.mjs", join(dir, "author package")]);
    await writeFile(
      join(dir, "consumer.ts"),
      `
import { createElement } from "react";
import type { ChannelCreationErrorCode, ChannelCreationNames, Context, DocumentEditorProps, DocumentEditorHandle, DocumentEditorSelection, ChannelMembersDialogProps, ChannelGeneralAccessProps, GeneralAccessPolicy, MemberChange, Delivery, HarnessConversation, McpHandler, StandaloneTurn, TurnResult, DecisionResult, Host, HostRequestOnceOptions, AddedTool, AddedToolContext, AddedToolReply, BuzzClient, Media, HostByteUpload, HostByteRequest, HostByteResponse, HostBytePostRequest, HostBytePostResponse, HostSavedBytes, WebhookGatewayError, PluginManifest, NamingPolicy, PageNavigation, PageReloadHandler, PagePreviewProps, PageSidebarProps, SidebarCardBodyProps, SidebarCardContribution, SidebarSectionContribution, SidebarSections, SidebarRowContribution, SidebarRowMenuGroup, SidebarRowMenuItem, SidebarRows, SoloNavigation, SoloRegionBinding, ReadMutationResult, UnreadCapability, Backdrops, PluginUi, OutgoingMessage, SendGate, ComposerDefault, DetailsPolicy, DetailsPolicyContext, ConversationKind, Seen, Notices, NotificationDockBadge, DeviceSettings, SettingState } from "@buzz/author";
export const manifest: PluginManifest = {
  id: "example.plugin", name: "Example", apiVersion: 1,
  host: {
    commands: [{ id: "status", program: "example-cli", args: ["status"], maxOutputBytes: 65536 }],
    networkOrigins: ["https://api.example.com"],
    managedFiles: true,
    publicImages: true,
    publicPages: true,
    webhookGateway: true,
    deviceSettingWrites: true,
  },
};
const ExampleSidebar = ({ target, children }: PageSidebarProps) => {
  void target.kind;
  return children;
};
const ExamplePreview = ({ close }: PagePreviewProps) =>
  createElement("button", { type: "button", onClick: close }, "Open");
export const inject = ["agents", "decisions", "host", "identityNames", "notifications", "pages", "relay"];
export function apply(ctx: Context) {
  const settings: DeviceSettings | undefined = ctx.reflect.get("deviceSettings");
  const mode: SettingState | undefined = settings?.get("appearance.mode");
  void mode?.schema.type;
  const stopReload: (() => void) | undefined = ctx.shortcuts.onReload?.(async () => {});
  stopReload?.();
  // @ts-expect-error Reload observers receive no context or event payload.
  ctx.shortcuts.onReload?.((event: KeyboardEvent) => {});
  // @ts-expect-error Old hosts omit the observer API; feature-detect it.
  ctx.shortcuts.onReload(() => {});
  const seen: Seen | undefined = ctx.reflect.get("seen");
  const key = "example.plugin/welcome";
  if (seen?.has(key) === false) seen.mark(key);
  const independentWorkspaces: true | undefined =
    ctx.soloNavigation?.independentWorkspaces;
  if (ctx.soloNavigation) {
    const nav = ctx.soloNavigation;
    const useIndependent = nav.independentWorkspaces === true;
    void (useIndependent ? nav.workspaces : nav.registerSource);
  }
  void independentWorkspaces;
  const relaySession = ctx.relay.snapshot().session;
  const threadTitleAttachments: true =
    relaySession.messages.threadTitleAttachments;
  if (
    typeof relaySession.messages.setThreadTitle === "function" &&
    threadTitleAttachments === true
  ) {
    void relaySession.messages.setThreadTitle;
  }
  if (relaySession.supportsMigrationWrites === true) {
    void relaySession.channelCreation.create({ name: "Imported", visibility: "private", migration: "example-import" });
    void relaySession.memberAdditions.add("channel", "person", { migration: "example-import" });
  }
  if (relaySession.channelCreation.supportsSectionAndTemplate === true) {
    const [first]: readonly Readonly<{ id: string; name: string }>[] = relaySession.channelCreation.templates();
    const stopTemplates: () => void = relaySession.channelCreation.subscribeTemplates(() => {});
    const names: ChannelCreationNames = { section: "Review", template: first?.id };
    void relaySession.channelCreation.create({ name: "review", visibility: "open", ...names }).catch((error: { code?: ChannelCreationErrorCode }) => error.code === "section_not_found");
  }
  const sharingPolicy: GeneralAccessPolicy = { subject: "record", allowPublic: false, visibilityDescription: () => "Record access changes." };
  const general: ChannelGeneralAccessProps = { capability: ctx.relay.snapshot().session.channelDetails, channelId: "record", policy: sharingPolicy };
  const picker: ChannelMembersDialogProps = { session: ctx.relay.snapshot().session, channelId: "record", trigger: { current: null }, close() {},
    nonMemberLabel: "Not in this record",
    memberActions: { canAdd: true, pending: false, async change(change: MemberChange, signal: AbortSignal) { void [change.expectedRole, signal.aborted]; } },
    accessSettings: createElement(ctx.conversation.ui.GeneralAccess, general), shareLink: "buzz://plugin?id=example.plugin" };
  createElement(ctx.conversation.ui.MembersDialog, picker);
  // @ts-expect-error The deprecated icon may be absent; callers must check it first.
  createElement(ctx.conversation.ui.SubtaskIcon, { size: 13 });
  const KindBadge = ({ className }: { className?: string }) => createElement("svg", { className, viewBox: "0 0 24 24", "aria-hidden": true });
  // @ts-expect-error Older hosts may not support gutter contributions.
  ctx.conversation.registerGutterMark({ id: "review", title: "Review", matches: () => true, badge: KindBadge });
  ctx.conversation.registerGutterMark?.({ id: "review", title: "Review", matches: () => true, badge: KindBadge });
  const gate: SendGate = { id: "later", hold: (message: OutgoingMessage) => message.text === "Later" };
  ctx.conversation.registerSendGate(gate);
  const detailsPolicy: DetailsPolicy = { id: "solo", title: "Solo", opensByDefault: (_message, context: DetailsPolicyContext) => { const kind: ConversationKind | undefined = context.conversationKind; return kind === "solo" && !context.isLatest ? true : undefined; } };
  ctx.conversation.registerDetailsPolicy(detailsPolicy);
  const composerDefault: ComposerDefault = { id: "owner", recipient: (channelId: string) => (channelId === "record" ? "a".repeat(64) : undefined), subscribe: () => () => {} };
  ctx.conversation.registerComposerDefault(composerDefault);
  if (ctx.conversation.composerRecipientSets === true) {
    ctx.conversation.registerComposerDefault({ id: "contacts", recipient: () => ["a".repeat(64)], subscribe: () => () => {} });
    ctx.conversation.registerComposerDefault({ id: "handoff", recipient: () => ({ source: "latest-message" }), subscribe: () => () => {} });
  }
  const held: OutgoingMessage = { channelId: "record", text: "Later", recipients: [], references: [], attachments: [], picks: {} };
  const sent: Promise<string> = ctx.conversation.publish(ctx.relay.snapshot().session, held);
  void sent;
  type HostPickerKeys = "agents" | "communities" | "navigator" | "signal" | "visit" | "canOpenLink" | "onOpenLink" | "onOpenMessage";
  const pickerHasNoHostProps: Extract<keyof ChannelMembersDialogProps, HostPickerKeys> extends never ? true : false = true;
  void pickerHasNoHostProps;
  // @ts-expect-error Host navigation visits are not plugin props.
  createElement(ctx.conversation.ui.MembersDialog, { ...picker, visit: true });
  const editorRef: { current: DocumentEditorHandle | null } = { current: null };
  const selection: DocumentEditorSelection = { start: 0, end: 1, source: false };
  const editor: DocumentEditorProps = { ref: editorRef, value: "**Hello**", onChange(value) { void value.length; }, editing: true, source: false, onSourceChange() {}, linkOpen: false, onLinkOpenChange() {}, onSave() {}, maxLength: 32768, destinations: [{label: "Reference", href: "buzz://plugin?id=example.plugin"}] };
  createElement(ctx.conversation.ui.DocumentEditor, editor);
  editorRef.current?.focusSelection(selection);
  // @ts-expect-error Source mode must be controlled with a boolean.
  const invalidEditor: DocumentEditorProps = { ...editor, source: "Markdown" };
  void invalidEditor;
  const ui: PluginUi | undefined = ctx.reflect.get("ui");
  if (ui) {
    void createElement(ui.Dialog, { open: true, onOpenChange: (open: boolean) => void open, title: "Edit",
      actions: createElement(ui.Button, { variant: "prominent", onClick: () => {} }, "Save") },
      createElement(ui.Field, { label: "Name" }, createElement(ui.Input, { onValueChange: (value: string) => void value })));
    void createElement(ui.Switch, { label: "Alerts", onCheckedChange: (checked: boolean) => void checked });
    // @ts-expect-error Internal and legacy variants are not part of the plugin contract.
    void createElement(ui.Button, { variant: "glass", children: "Glass" });
    // @ts-expect-error Menu is missing on hosts from before it was added and must be checked.
    void createElement(ui.Menu, { "aria-label": "More", items: [] });
    if (ui.Menu)
      void createElement(ui.Menu, { "aria-label": "More", align: "end", tooltip: "More actions",
        items: [{ label: "Dismiss", tone: "destructive", onSelect: () => {} }] });
    if (ui.Menu && ui.menuItemKinds === true)
      void createElement(ui.Menu, { "aria-label": "View", items: [
        { kind: "submenu", label: "Order", items: [{ kind: "radio", label: "Order", value: "plan",
          onValueChange: (value: string) => void value, options: [{ value: "plan", label: "Plan order" }] }] },
        { kind: "separator" },
        { kind: "checkbox", label: "Show second line", checked: true, onCheckedChange: (checked: boolean) => void checked },
        { kind: "note", text: "Applies to every task." },
        // @ts-expect-error A checkbox reports its changes; it has no onSelect.
        { kind: "checkbox", label: "Compact", checked: false, onSelect: () => {} },
      ] });
  }
  const dockBadge: NotificationDockBadge = {
    id: "attention",
    count: (allows) => allows({ version: 1, kind: "home" }) ? 3 : 0,
    subscribe: () => () => {},
  };
  ctx.notifications.dockBadge(dockBadge);
  const unread: UnreadCapability = ctx.relay.snapshot().session.unread;
  const conversations: ReturnType<UnreadCapability["inbox"]> = unread.inbox();
  if (unread.markCapturedMessagesRead) {
    const capturedRead: Promise<ReadMutationResult> =
      unread.markCapturedMessagesRead(["example-message-id"]);
    void capturedRead.then(({ undo }) => undo?.());
  }
  if (typeof unread.messages === "function") {
    const listed = unread.messages("example-channel", 50);
    const more: true | undefined = listed.truncated ?? listed.incomplete;
    for (const item of listed.items ?? []) {
      const rootId: string | undefined = item.rootId;
      void [item.id, item.createdAt, item.authorId, rootId, more];
    }
  }
  for (const item of conversations.items) {
    for (const message of item.messages) {
      const id: string = message.id;
      const createdAt: number = message.createdAt;
      const mentioned: boolean = message.mentioned;
      void [id, createdAt, mentioned];
      // @ts-expect-error Shared message facts are immutable.
      message.mentioned = false;
    }
    // @ts-expect-error The shared projection does not expose Archive policy.
    item.archived;
  }
  for (const type of ctx.agents.types())
    for (const session of type.sessions?.list("") ?? [])
      void [session.channelId, session.root, session.at, session.status];
  const policy: NamingPolicy = {
    id: "alternative",
    resolve: (identities) => new Map(identities.map(({ pubkey, name }) => [pubkey, { name }])),
  };
  ctx.identityNames.register(policy);
  const host: Host = ctx.host;
  const upload: HostByteUpload = { url: "https://api.example.com/upload", field: "image", name: "image.png", contentType: "image/png" };
  void host.uploadBytesOnce?.(new Uint8Array([1]), upload, { callId: crypto.randomUUID() });
  const copied: Promise<void> | undefined = host.writeClipboardText?.("copied");
  void copied;
  const tool: AddedTool = { name: "example_image", description: "Read an image", inputSchema: {},
    async call(client: BuzzClient, context: AddedToolContext): Promise<AddedToolReply> {
      void [context.channel, context.root, context.topLevel, context.wholeChannel];
      const media: Media = await client.media("abc.png");
      return media.data ?? "No inline image";
    },
  };
  ctx.agents.addTool(tool);
  const { harness } = ctx.agents;
  ctx.agents.register({
    id: "example",
    title: "Example",
    defaults: () => ({ config: {} }),
    async run(delivery: Delivery) {
      const conversation: HarnessConversation | undefined = await harness.conversation(delivery, "thread");
      if (!conversation) return delivery.ignored?.();
      void [conversation.key, conversation.channel, conversation.root, conversation.topLevel, conversation.where];
      const system: string = await harness.systemPrompt(delivery, { scope: "thread", cwd: "~", instructions: "", tools: false });
      const first = await harness.turnPrompt(delivery, conversation);
      const prompt = await harness.turnPrompt(delivery, conversation, { cursor: first.cursor });
      const next: string = prompt.cursor;
      const tools: McpHandler = harness.tools(delivery.agent, conversation, { read: async () => new Uint8Array() });
      void host.serveMcp?.(tools);
      void [system, prompt.text, next];
      prompt.restore();
      await harness.reply(delivery.agent, conversation, "Done", { notifyOwner: true });
    },
    async runOnce(turn: StandaloneTurn): Promise<TurnResult> {
      const text = await turn.prompt();
      if (text !== undefined) void harness.standalonePrompt(turn.delivery.agent, text);
      void harness.tools(turn.delivery.agent);
      return { ok: true };
    },
  });
  void host.runCommand("status").then((output: string | null) => void output);
  void host.request({
    url: "https://api.example.com/graphql",
    method: "POST",
    headers: { Authorization: "Bearer sample" },
    body: "{}",
  }).then((response) => void response.status);
  // Final synchronous eligibility is part of the optional protected method.
  if (typeof host.requestOnce === "function") {
    const options: HostRequestOnceOptions = {
      callId: "12345678-1234-4234-8234-123456789abc",
      isEligible: () => true,
    };
    void host.requestOnce({ url: "https://api.example.com/submit", method: "POST" }, options);
    // @ts-expect-error Final caller eligibility must be synchronous.
    const invalid: HostRequestOnceOptions = { callId: options.callId, isEligible: async () => true };
    void invalid;
  }
  const bytes: HostByteRequest = { url: "https://api.example.com/bytes", maxBytes: 1024 };
  void host.requestBytes?.(bytes).then((response: HostByteResponse) => {
    const body: Uint8Array = response.body;
    void host.saveBytes?.(body, { sha256: "0".repeat(64), releaseAfterSend: true }).then((saved: HostSavedBytes) => {
      const acknowledged: true | undefined = saved.releaseAfterSend;
      void [saved.path, saved.size, saved.sha256, saved.expiresAt, acknowledged];
    });
  });
  void host.webhookGateway?.putIntegration("https://example.com", "id", { provider: "x" }).catch((error: WebhookGatewayError) => {
    void [error.status, error.code];
  });
  void host.webhookGateway?.putIntegrationSecret("https://example.com", "id", { operation_id: "op", revision: 2, secret: "x" });
  // @ts-expect-error The plugin never supplies a path or method.
  host.webhookGateway?.putIntegration("https://example.com", "id", { provider: "x" }, "PUT /v1/x");
  // @ts-expect-error Byte GET has no caller headers.
  host.requestBytes?.({ ...bytes, headers: {} });
  const postBytes: HostBytePostRequest = {
    url: "https://api.example.com/ingest",
    headers: { "Content-Type": "application/x-protobuf" },
    timeoutMs: 10_000,
  };
  void host.postBytes?.(new Uint8Array([1, 2, 3]), postBytes).then((response: HostBytePostResponse) => {
    const body: Uint8Array = response.body;
    void [response.status, response.headers, body];
  });
  // @ts-expect-error Release policy must be a boolean, not a callback.
  host.saveBytes?.(new Uint8Array([1]), { sha256: "0".repeat(64), releaseAfterSend: () => true });
  // @ts-expect-error Managed save has no caller account.
  host.saveBytes?.(new Uint8Array([1]), { sha256: "0".repeat(64), owner: "caller supplied" });
  // @ts-expect-error Managed save has no caller path.
  host.saveBytes?.(new Uint8Array([1]), { sha256: "0".repeat(64), path: "/chosen" });
  ctx.pages.register({
    id: "main",
    title: "Example",
    component: ({ navigation }: { navigation?: PageNavigation }) => {
      const handleReload: PageReloadHandler = () => true;
      const stop = navigation?.onReload?.(handleReload);
      stop?.();
      navigation?.onReload?.(() => false);
      if (navigation) {
        // @ts-expect-error onReload is optional on older hosts and must be checked.
        navigation.onReload(() => true);
        // @ts-expect-error Page reload disposition must be synchronous.
        navigation.onReload?.(async () => true);
        // @ts-expect-error Page reload handlers must return a boolean disposition.
        navigation.onReload?.(() => {});
      }
      return null;
    },
    icon: "data:image/png;base64,iVBOR",
    primary: true,
    placement: "toolbar",
    sidebar: ExampleSidebar,
    preview: ExamplePreview,
  });
  ctx.pages.register({
    id: "bad-preview",
    title: "Bad preview",
    component: () => null,
    // @ts-expect-error A page preview must be a React component.
    preview: "card",
  });
  ctx.pages.register({
    id: "bad-sidebar",
    title: "Bad sidebar",
    component: () => null,
    // @ts-expect-error A page sidebar must be a React component.
    sidebar: 1,
  });
  const section: SidebarSectionContribution = {
    version: 1,
    id: "work",
    title: "Work",
    icon: "W",
    rows: {
      snapshot: () => [{ id: "today", label: "Today" }],
      subscribe: () => () => {},
    },
    select: () => ({ version: 1, kind: "home" }),
    actions: [{ id: "new", label: "New", icon: createElement("span"), onSelect: () => {} }],
  };
  const backdrops: Backdrops | undefined = ctx.reflect.get("backdrops");
  backdrops?.register({ id: "glow", component: () => null });
  // @ts-expect-error A backdrop must be a React component.
  backdrops?.register({ id: "bad-glow", component: "div" });
  const notices: Notices | undefined = ctx.reflect.get("notices");
  const picked: Promise<string | undefined> | undefined = notices?.show({ title: "Allow?", actions: [{ id: "yes", label: "Allow", prominent: true }] }, { signal: new AbortController().signal });
  void picked;
  // @ts-expect-error A notice needs a title.
  void notices?.show({ description: "No title" });
  const sidebar: SidebarSections | undefined = ctx.reflect.get("sidebarSections");
  sidebar?.register(section);
  const card: SidebarCardContribution = {
    id: "chart", title: "Chart", icon: createElement("span"),
    padding: false,
    component: ({ Row, open, target }: SidebarCardBodyProps) =>
      createElement("div", null, createElement(Row, { label: "Open", trailing: "2", destination: { version: 1, kind: "home" } }), target.kind === "home" ? null : createElement("button", { type: "button", onClick: () => open({ version: 1, kind: "home" }) })),
  };
  sidebar?.registerCard?.(card);
  const headerlessUnpaddedCard: SidebarCardContribution = {
    id: "scene", title: "Scene", header: false, padding: false,
    component: () => createElement("div"),
  };
  sidebar?.registerCard?.(headerlessUnpaddedCard);
  // @ts-expect-error padding must be false or omitted.
  sidebar?.registerCard?.({ id: "bad-padding", title: "Bad", padding: true, component: () => null });
  const soloNav: SoloNavigation | undefined = ctx.reflect.get("soloNavigation");
  if (soloNav && sidebar?.soloRegionCards) {
    const handle = soloNav.registerSource({
      id: "board",
      title: "Board",
      icon: createElement("span"),
      bind: () => {},
      subscribe: () => () => {},
      read: (binding: SoloRegionBinding) => ({ status: "ready", binding, revision: 1 }),
      component: () => null,
    });
    const soloCard: SidebarCardContribution = {
      id: "board",
      title: "Board",
      soloRegion: handle,
    };
    sidebar.registerCard?.(soloCard);
    // @ts-expect-error A Solo region card cannot also set component.
    sidebar.registerCard?.({ id: "bad-solo", title: "Bad", soloRegion: handle, component: () => null });
    // @ts-expect-error A Solo region card cannot set padding.
    sidebar.registerCard?.({ id: "bad-solo-padding", title: "Board", soloRegion: handle, padding: false });
  }
  // @ts-expect-error A card's body is a component.
  sidebar?.registerCard?.({ id: "bad", title: "Bad", icon: null });
  // @ts-expect-error Sidebar contribution versions are explicit.
  sidebar?.register({ ...section, version: 2 });
  // @ts-expect-error Row counts are numeric, not display text.
  const badCount: SidebarSectionContribution = { ...section, rows: { snapshot: () => [{ id: "bad", label: "Bad", count: "two" }], subscribe: () => () => {} } };
  void badCount;
  const hostRows: SidebarRows | undefined = ctx.reflect.get("sidebarRows");
  const supportsSortModifiers: true | undefined = hostRows?.sortModifiers;
  const supportsMenuGroups: true | undefined = hostRows?.menuGroups;
  void [supportsSortModifiers, supportsMenuGroups];
  const exportGroup: readonly SidebarRowMenuGroup[] = [
    { id: "example.export", label: "Export" },
    { id: "formats", label: "Formats" },
  ];
  const exportItem: SidebarRowMenuItem = {
    id: "text",
    label: "Text file",
    icon: createElement("svg"),
    group: exportGroup,
    onSelect: () => {},
  };
  // @ts-expect-error Row menu groups use a path array, not a bare object.
  const bareGroup: SidebarRowMenuItem = { ...exportItem, group: { id: "export", label: "Export" } };
  // @ts-expect-error Row menu groups use group objects, not a bare string.
  const stringGroup: SidebarRowMenuItem = { ...exportItem, group: "export" };
  void [bareGroup, stringGroup];
  const decoration: SidebarRowContribution = {
    version: 1, id: "details",
    render: (row, Default) => row.kind === "dm" ? createElement("div", { title: row.label }, Default) : Default,
    sortModes: [{ id: "reverse", label: "Reverse", compare: (a, b) => b.label.localeCompare(a.label) }],
    sortModifiers: [{ id: "active", label: "Active first", defaultEnabled: false, compare: (a, b) => Number(b.selected) - Number(a.selected) }],
    menuItems: () => [exportItem],
  };
  hostRows?.register(decoration);
  // @ts-expect-error Host row contribution versions are explicit.
  hostRows?.register({ ...decoration, version: 2 });
  // @ts-expect-error Render results must be elements or an intentional null.
  hostRows?.register({ version: 1, id: "invalid", render: () => "text" });
  // @ts-expect-error Sort modifier defaults are booleans.
  hostRows?.register({ version: 1, id: "bad-mod", sortModifiers: [{ id: "x", label: "X", defaultEnabled: "yes", compare: () => 0 }] });
  ctx.pages.register({
    id: "other",
    title: "Other",
    component: () => null,
    // @ts-expect-error A page icon is a data URL string.
    icon: 1,
  });
  for (const placement of ["sidebar", "dock", "topbar", "toolbar"] as const)
    ctx.pages.register({ id: placement, title: placement, component: () => null, primary: true, placement });
  ctx.pages.register({
    id: "bad-placement", title: "Bad placement", component: () => null,
    // @ts-expect-error A placement must name a supported navigation location.
    placement: "floating",
  });
  // @ts-expect-error Programs must be declared in the manifest, not supplied at runtime.
  host.runCommand("example-cli", ["status"]);
  void ctx.decisions
    .decide({
      state: "The build is broken on main.",
      questions: {
        urgent: { type: "yes_no", instructions: "It needs attention now." },
        topic: { type: "choice", instructions: "Topic", options: { build: "CI", other: "Other" } },
        severity: { type: "score", instructions: "Severity", levels: ["low", "high"] },
      },
      timeoutMs: 5000,
    })
    .then((result: DecisionResult) => {
      if (result.outcome === "failed") return void result.reason;
      const answer = result.answers.urgent;
      if (answer?.type === "yes_no") void answer.probability;
      void [result.backend, result.model];
    });
  void ctx.decisions.decide({
    state: "x",
    // @ts-expect-error A question needs a supported type.
    questions: { bad: { type: "freeform", instructions: "x" } },
  });
  void ctx.decisions.backend();
  ctx.decisions.retireProvider("retired");
  // @ts-expect-error Only Settings chooses the backend.
  ctx.decisions.setBackend("typesafe");
}
// @ts-expect-error Host construction is not exported to plugin authors.
import type { createServices } from "@buzz/author";
`,
    );
    await writeFile(
      join(dir, "document-consumer.ts"),
      `
import type { ComponentProps } from "react";
import type { Agents, Context, Delivery, ImageViewerProps, MarkdownProps, PanelWorkspaceItem, PanelWorkspaceProps, PanelSplit } from "@buzz/author";
export const inject = ["react", "agents", "conversation", "panels"];
export function apply(ctx: Context) {
  const React = ctx.react;
  type TranscriptProps = ComponentProps<NonNullable<Agents["ui"]>["Transcript"]>;
  type SaveButtonProps = ComponentProps<NonNullable<NonNullable<Agents["ui"]>["SaveButton"]>>;
  type SubviewProps = ComponentProps<NonNullable<NonNullable<Agents["ui"]>["Subview"]>>;
  type OpenTranscriptHook = NonNullable<NonNullable<Agents["ui"]>["useOpenTranscript"]>;
  type Agent = TranscriptProps["agent"];
  function Activity(agent: Agent) {
    const Transcript = ctx.agents.ui?.Transcript;
    if (!Transcript) return null;
    const props: TranscriptProps = {
      agent,
      read: async () => ({
        turns: [{
          turnId: "turn-1", channelId: "chan-1", threadRootId: null,
          triggeringEventIds: ["a".repeat(64)], newSession: true, config: [],
          startedAt: 1_700_000_000_000, endedAt: 1_700_000_001_000,
          outcome: "ended", partial: false,
          items: [
            { id: "m-1", at: 1_700_000_000_500, type: "message", text: "Done", posted: true, messageId: "b".repeat(64) },
            {
              id: "t-1", at: 1_700_000_000_600, type: "tool", toolCallId: "t-1",
              title: "delegate", kind: "other", status: "completed",
              input: "", output: "", diffs: [], paths: [], truncated: false,
              childrenLabel: "Subagent activity", children: [],
            },
          ],
        }],
      }),
      readKey: "chan-1",
      working: false,
      reading: "Reading…",
      missing: null,
      failed: "Could not read transcript",
    };
    return React.createElement(Transcript, props);
  }
  function SaveControl() {
    const SaveButton = ctx.agents.ui?.SaveButton;
    if (!SaveButton) return null;
    const props: SaveButtonProps = { form: "settings", saving: false, disabled: true, dirty: false };
    return React.createElement(SaveButton, props);
  }
  function TranscriptSubview() {
    const Subview = ctx.agents.ui?.Subview;
    const useOpenTranscript: OpenTranscriptHook | undefined =
      ctx.agents.ui?.useOpenTranscript;
    if (!Subview || !useOpenTranscript) return null;
    const { open, show, back } = useOpenTranscript(
      { channelId: "chan-1", rootId: "root-1" },
      (row: { key: string; title: string }) => row.title,
      {
        initial: { key: "k1", title: "general" },
        searching: false,
        opening: 1,
        done() {},
      },
      () => {},
    );
    void show;
    if (!open) return null;
    const props: SubviewProps = {
      title: open.title,
      backLabel: "Back to activity",
      onBack: back,
      children: React.createElement("p", null, open.key),
    };
    return React.createElement(Subview, props);
  }
  async function HarnessCheck(delivery: Delivery) {
    await ctx.agents.harness.systemPrompt(delivery, {
      scope: "thread", cwd: "/repo", workspace: "/ws", instructions: "",
    });
  }
  void [Activity, SaveControl, TranscriptSubview, HarnessCheck];
  // @ts-expect-error Agents.ui is optional on older hosts and must be checked.
  void ctx.agents.ui.Transcript;
  if (ctx.agents.ui) {
    // @ts-expect-error Agents.ui.SaveButton is optional on older hosts and must be checked.
    React.createElement(ctx.agents.ui.SaveButton, { form: "settings", saving: false, disabled: false });
    // @ts-expect-error Agents.ui.Subview is optional on older hosts and must be checked.
    React.createElement(ctx.agents.ui.Subview, { title: "general", backLabel: "Back", onBack() {}, children: null });
    // @ts-expect-error Agents.ui.useOpenTranscript is optional on older hosts and must be checked.
    ctx.agents.ui.useOpenTranscript(undefined, () => "");
  }
  const document: MarkdownProps = { content: "**Hello**", scale: "document", openLink: () => false };
  function Reader() {
    ctx.panels.useTabTitle?.("A page", React.createElement("span", null, "A"));
    return React.createElement(ctx.conversation.ui.Markdown, document);
  }
  function Workspace() {
    const split: PanelSplit = ctx.panels.ui.useSplit(undefined, "example.plugin:reader", 448, 320);
    const items: PanelWorkspaceItem[] = [{ id: "page", label: "Page", content: React.createElement(Reader), close: () => false }];
    const props: PanelWorkspaceProps = { items, value: "page", select: () => {} };
    return React.createElement("div", { ref: split.ref, style: split.style }, split.handle,
      React.createElement(ctx.panels.ui.Workspace, props));
  }
  void Workspace;
  // @ts-expect-error Channels tab menus are host-owned.
  const tabMenu: PanelWorkspaceProps = { items: [], value: "", select: () => {}, tabMenu: undefined };
  // @ts-expect-error Channels drag plumbing is host-owned.
  const drag: PanelWorkspaceProps = { items: [], value: "", select: () => {}, drag: undefined };
  // @ts-expect-error Conversation identity is host-owned.
  const identity: PanelWorkspaceProps = { items: [], value: "", select: () => {}, identity: undefined };
  // @ts-expect-error Native Close ownership is not a plugin option.
  const main: PanelWorkspaceProps = { items: [], value: "", select: () => {}, main: true };
  // @ts-expect-error Channels selection adoption is host-owned.
  const adoption: PanelWorkspaceProps = { items: [], value: "", select: () => {}, adoptSelection: undefined };
  // @ts-expect-error The injected component has the same narrow contract.
  React.createElement(ctx.panels.ui.Workspace, { items: [], value: "", select: () => {}, main: true });
  // @ts-expect-error Host opening identities are not plugin tab data.
  const instance: PanelWorkspaceItem = { id: "page", label: "Page", content: null, instance: {} };
  void [tabMenu, drag, identity, main, adoption, instance];
  // @ts-expect-error Host link dispatch must synchronously report acceptance.
  const bad: MarkdownProps = { content: "", openLink: async () => true };
  // @ts-expect-error Only supported host heading scales are public.
  const badScale: MarkdownProps = { content: "", scale: "custom" };
  // @ts-expect-error Tab content is required.
  const missing: PanelWorkspaceItem = { id: "page", label: "Page" };
  const picture: ImageViewerProps = { src: "https://example.test/a.png", name: "A", onClose: () => {} };
  React.createElement(ctx.conversation.ui.ImageViewer, picture);
  const supportsActionHeaderRef: true | undefined = ctx.conversation.ui.Message.supportsActionHeaderRef;
  // @ts-expect-error Older hosts omit supportsActionHeaderRef; callers must check === true.
  const alwaysSupportsActionHeaderRef: true = ctx.conversation.ui.Message.supportsActionHeaderRef;
  if (ctx.conversation.ui.Message.supportsActionHeaderRef === true) {
    const headingRef: { current: HTMLElement | null } = { current: null };
    const messageProps: Parameters<typeof ctx.conversation.ui.Message>[0] = {
      row: { id: "m1", channelId: "c1", authorId: "a1", content: "Hello", createdAt: 1, mentions: [], participants: [], reactions: [], replyCount: 0, attachments: [] },
      scope: "example",
      profile: undefined,
      day: false,
      retry: undefined,
      media: (url) => url,
      onOpenLink: () => false,
      actionHeaderRef: headingRef,
    };
    React.createElement(ctx.conversation.ui.Message, messageProps);
  }
  void [supportsActionHeaderRef, alwaysSupportsActionHeaderRef];
  // @ts-expect-error The caller owns closing.
  const unclosable: ImageViewerProps = { src: "https://example.test/a.png" };
  void [bad, missing, unclosable];
}
`,
    );
    await writeFile(
      join(dir, "plugin-status-consumer.ts"),
      `
import type {
  ActivePane,
  CommandId,
  Commands,
  Context,
  KeymapScopeHandler,
  PluginInstallationArtifactHash,
  PluginInstaller,
  PluginUpdateBatchOutcome,
  UiContext,
  UiContextSnapshot,
  UrlPluginUpdateOffer,
} from "@buzz/author";
type OptionalArtifactHash = {} extends Pick<
  PluginInstaller,
  "getInstallationArtifactHash"
>
  ? true
  : false;
const artifactHashRemainsOptional: OptionalArtifactHash = true;
type OptionalUpdateBatch = {} extends Pick<PluginInstaller, "requestUpdateBatch">
  ? true
  : false;
const updateBatchRemainsOptional: OptionalUpdateBatch = true;
const updateOffer: UrlPluginUpdateOffer = {
  id: "example.plugin",
  url: "https://example.test/next.json",
  sha256: "b".repeat(64),
  installedSha256: "a".repeat(64),
};
const availableHash: PluginInstallationArtifactHash = {
  status: "available",
  sha256: "a".repeat(64),
};
const absentHash: PluginInstallationArtifactHash = { status: "absent" };
const unavailableHash: PluginInstallationArtifactHash = { status: "unavailable" };
export function observePlugin(ctx: Context) {
  const installer: Context["pluginInstaller"] = ctx.reflect.get("pluginInstaller");
  const hash = installer?.getInstallationArtifactHash?.("example.plugin");
  const review: Promise<PluginUpdateBatchOutcome> | undefined =
    installer?.requestUpdateBatch?.([updateOffer]);
  installer?.requestUpdateBatch?.([
    // @ts-expect-error The current installation's digest is required too.
    { id: updateOffer.id, url: updateOffer.url, sha256: updateOffer.sha256 },
  ]);
  void [review, updateBatchRemainsOptional];
  if (hash?.status === "available") {
    const sha256: string = hash.sha256;
    void sha256;
  }
  const owner = ctx.pluginOwner;
  if (!owner) return;
  const id: string = owner.id;
  const revision: string = owner.revision;
  const active: boolean = ctx.pluginStatus.isActive(id, revision);
  const stop: () => void = ctx.pluginStatus.subscribe(() => {
    const current: boolean = ctx.pluginStatus.isActive(id, revision);
    void current;
  });
  stop();
  const settled: boolean | undefined = ctx.pluginStatus.settled?.();
  const withoutReadiness: Context["pluginStatus"] = {
    isActive: () => true,
    subscribe: () => () => {},
  };
  const commands: Commands = ctx.commands;
  const cmdId: CommandId = "search.global";
  const ran: boolean = commands.run(cmdId);
  const canRun: boolean = commands.canRun(cmdId);
  const ids: readonly CommandId[] = commands.ids();
  const uiContext: UiContext = ctx.uiContext;
  const uiSnap: UiContextSnapshot = uiContext.snapshot();
  const pane: ActivePane = uiSnap.activePane;
  const stopUi: () => void = uiContext.subscribe(() => {});
  const scopeHandler: KeymapScopeHandler = (event) => event.key === "j";
  const popScope: () => void = ctx.shortcuts.pushScope(scopeHandler);
  stopUi();
  popScope();
  void [
    active,
    settled,
    withoutReadiness,
    artifactHashRemainsOptional,
    availableHash,
    absentHash,
    unavailableHash,
    ran,
    canRun,
    ids,
    pane,
  ];
  // @ts-expect-error A revision is a string, not a generation number.
  ctx.pluginStatus.isActive(id, 1);
  // @ts-expect-error Subscription requires a callback.
  ctx.pluginStatus.subscribe("changed");
  // @ts-expect-error Readiness is optional and must be checked.
  ctx.pluginStatus.settled();
  // @ts-expect-error Installed ownership is readonly.
  owner.revision = "replacement";
}
`,
    );
    await writeFile(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          strict: true,
          skipLibCheck: true,
          noEmit: true,
          types: [],
          paths: {
            "@buzz/author": ["./author package/types/plugins/author.d.ts"],
          },
        },
        files: [
          "consumer.ts",
          "plugin-status-consumer.ts",
          "document-consumer.ts",
        ],
      }),
    );
    // Only generated declarations and the external consumer, never host source.
    run("pnpm", ["exec", "tsc", "-p", join(dir, "tsconfig.json")]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
