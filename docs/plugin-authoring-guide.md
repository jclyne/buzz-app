# Writing a Buzz plugin

A plugin is a folder with `manifest.json` and one self-contained ES module, `plugin.js`, that exports `inject` (the service names it needs) and `apply(ctx)`. It runs as ordinary, unsandboxed code inside the Buzz desktop app. `apply` must finish within 10 seconds.

API v1 loads one file from a blob URL: no CSS, no assets and no runtime imports. React comes from `ctx.react`, so use classic `React.createElement`; the automatic JSX runtime and bundler chunks don't work.

**Every specific here is a preview and can change between versions.** The reference is the code: the author types in [`src/plugins/author.ts`](https://github.com/block/buzz-app/blob/main/src/plugins/author.ts) and the bundled plugins in [`src/bundled/`](https://github.com/block/buzz-app/tree/main/src/bundled). [Plugins](https://github.com/block/buzz-app/blob/main/docs/plugins.md) says which parts change least. It describes the latest Buzz, which can have services this app doesn't.

If your plugin needs something the API can't do, propose a generic host capability as [designing plugin APIs](https://github.com/block/buzz-app/blob/main/docs/plugin-api-design.md) describes, rather than one named for your plugin.

## Workflow

1. Write a small first version as plain JS in a folder in your workspace, with no build step. A bundler is worth it only if it emits a single `plugin.js` with classic JSX and no runtime imports.
2. The owner installs it the first time. Either call `plugin_request` with `action` `install` and the folder's absolute path as `repository`, or ask them to open **Settings → Plugins → Manage plugins**, choose **Add**, then **Browse** under Add from folder. It must be **Browse**: a dragged-in folder is copied, so there's nothing to reload.
3. After that, edit the files and call `plugin_reload` with the manifest id. If the new code fails to start, the running revision comes back. Read its `application` result (`applied`, `saved` or `failed`, with `nextStep`). `plugin_status` shows state, errors and what the plugin registered.
4. Reload refuses a changed `manifest.host` or `id`. The owner applies a host change with the plugin's **Update** in Settings; a new id is a new plugin.
5. Check what the user will see, then refine.

## Minimal template

`manifest.json`
```json
{ "id": "example.hello", "name": "Hello", "apiVersion": 1, "description": "Say hello from a plugin page." }
```

`plugin.js`
```js
export const inject = ["react", "pages"];

export function apply(ctx) {
  const React = ctx.react;
  ctx.pages.register({
    id: "main",
    title: "Hello",
    primary: true, // adds a navigation entry; without it the page is search/deep-link only
    component: function Hello() {
      const [count, setCount] = React.useState(0);
      return React.createElement(
        "section",
        { className: "ui-card", style: { padding: "var(--space-panel-inset)" } },
        React.createElement("h1", null, "Hello"),
        React.createElement("button", { type: "button", onClick: () => setCount(count + 1) }, `Clicked ${count} times`),
      );
    },
  });
}
```

## Contract rules

- **Manifest:** `id`, `name`, `apiVersion` (`1`), and optional `description`, `discovery` and `host`. Unknown keys reject the whole folder.
- **Minimum Buzz:** optional `"minBuzzVersion": "1.2.0"` names the oldest Buzz release the plugin runs on, as `MAJOR.MINOR.PATCH`. An older Buzz refuses to install the plugin, or to update, reload or roll it back to that version, and keeps the installed copy. If Buzz is downgraded below it, Buzz keeps the installed plugin but doesn't run it, shows why in Settings, and runs it again once Buzz is updated. Previews and betas count as their release. Development and debug builds (`pnpm tauri dev`, `tauri build --debug`) don't check it; any other bundle checks against its configured version, so a local or distributor release bundle must set its real version (as `--config` does for official releases) or it refuses plugins that need a newer Buzz than `tauri.conf.json` says. A Buzz from before the field rejects it as an unknown key, so it refuses too, with a less helpful message. Buzz doesn't save the field in its list of installed plugins, so downgrading to such a Buzz affects only the plugins that set it. Other manifest fields that a Buzz doesn't know, such as a newer `host` grant, are saved, and after a downgrade they stop that Buzz from reading any installed plugin. Set it when a release starts using host features that older Buzz lacks, instead of feature-detecting them.
- **Plugin id:** lowercase letters, digits, `.` and `-`, starting with a letter, at most 80 bytes, no empty segments, no underscores. Bundled plugins’ IDs are reserved. Use `buzz.*` for new Buzz-owned bundled plugins and a publisher-specific namespace for external plugins. Before bundling an existing plugin under its published ID, verify an upgrade from an installed copy. Updates match on `id`.
- **Contribution ids** (pages, panels, shortcuts and so on) match `/^[a-z0-9][a-z0-9._-]*$/` and are unique within the plugin.
- **No work at module top level.** Do everything in `apply`. Enabled plugins activate even when their page is never opened.
- **Declare every service in `inject`.** `apply` runs only once all are available, so a missing one means it never runs; check `plugin_status` after installing. Optional services (`sidebarSections`, `sidebarRows`, `navigationToolbar`, `subjectLift`, `notices`, `pluginInstaller`, `seen`, `tours`, `ui`, `communityJoin`, `unread`) aren't listed in `inject`: read them with `ctx.reflect.get("name")`, which returns `undefined` on hosts without them.
- **Own everything you start** with `ctx.effect(() => { start(); return () => stop(); })`. Everything you register through `ctx` is removed when the plugin is disabled or replaced.
- **State:** React state resets on reload. The module is evaluated once per revision per app session. Use the `seen` service to remember a one-time experience. A tour or other introduction that opens on its own is declared to the `tours` service in `apply`, then asks it for a turn before opening.
- **Errors:** an invalid `register` call fails activation, and the error shows in Settings and `plugin_status`. Pages and panels render in error boundaries, but loops and global side effects aren't contained.

## Artifact index presence

Check for `collection.hasEntries` before calling it on an `ArtifactCollection`.
Pass one index and up to 1,000 exact string values. The method returns one
boolean per input value in the same order, including duplicates. The host reads
index keys in one local transaction. Each result applies to the plugin's open
collection in the current viewer and relay scope. A later `page()` reads the
current index again, so its result can differ.

On older hosts, keep the existing page reads. If you only need presence, use
`collection.page({ index, value, limit: 1 })` for each value and check whether
the page has any entries.

## Local agent action evidence

`session.agentActivity.snapshot(channelId).local` may include
`lastAction: { turnId: string, sequence: number, occurredAt: number }` on a work
row. `occurredAt` is the host's first observation time in Unix milliseconds;
`turnId` identifies that local attempt and `sequence` increases for distinct
identified harness actions. Match the row's agent, channel, thread and request,
not just its agent. The field is optional and is retained after completion.

This is local evidence, not a heartbeat or a promise of ongoing progress. Replays,
typing, human input and snapshot reads do not refresh it. Unidentified stream
chunks and activity ambiguous between several thread scopes have no action time.
After uncorrelated steering, action evidence is omitted until the next native turn;
acknowledging queued input does not establish which request produced an action.
Use the work row's separate state for queued, running and terminal outcomes.

## Services

Each line is the main call. Read the types for every field.

| Inject | For | Main call |
| --- | --- | --- |
| `pages` | A page, optionally in navigation | `ctx.pages.register({ id, title, component, primary? })` |
| `pages` | A quick view: a body in the host's search-style palette | `ctx.pages.registerQuickView({ id, title, component })`, then `ctx.pages.openQuickView(id)`, for example from a shortcut. The component gets `close()`; call it after opening something. Check that `registerQuickView` exists first; older hosts lack it. |
| `pages` | A group of your rows in Buzz search | `ctx.pages.registerSearchSupplement?.({ id, title, search(request), subscribe? })`, below. Older hosts lack it. |
| `panels` | A side panel for a link or target | `ctx.panels.register({ id, title, matches(target), component })` |
| `settingsCards` | A Settings destination | `ctx.settingsCards.register({ id, title, component })`. The host supplies navigation and the column, not a heading. |
| `accountActions` | An account menu entry | `ctx.accountActions.register({ id, title, component })` |
| `sidebarSections` (optional) | A sidebar card, below | `registerCard({ id, title, component, icon?, actions?, state?, collapsible?, header?, padding? })`, or `register({ version: 1, id, title, icon, rows, select })` for a card of rows |
| `conversation` | Composer and message UI | `registerAccessory` (`placement: "summary"` puts it on a message's reply summary line; see [Summary accessories](#summary-accessories)), `registerTool` (a composer toolbar control; `placement: "send"` puts it just before Send, see [Tools beside Send](#tools-beside-send)), `registerMessage` (with `ownsSurface: true`, a renderer that draws the whole message gets no bubble padding or fill; the host keeps the row's author, time and actions, and puts the bubble back when the renderer fails. Default false; older hosts ignore it; separately, a message carries `messageData`, the JSON string of its current event's one `message-data` tag, for structured cards; like the text, it is whatever the author signed, so parse it defensively. An edit signed by a different key than the original, such as an agent owner's, carries no `messageData`, so the message's `signerId ?? authorId` is always the key that signed it), `registerMessageAction` (optional `group`: `primary`, `share` or the default `more`, and `order`, place it in the message menu; optional `pressed(message, session)` makes it a toggle such as Save: while it answers true the toolbar button shows pressed and the menu entry checked, `icon` gets `{ pressed }` to draw that state, and `subscribe` tells rows to read it again; older hosts ignore `pressed` and show a plain action; `placement: "toolbar"` adds a hover-toolbar button, and `placement: "open"` makes the action what a tap on a one-line thread title row does instead of opening the thread, while Reply and the reply count still open it. On other rows, such as the title in full in its thread or a reply, an `open` action shows only at its `openFallback`: `toolbar` or `menuItem`. Check `conversation.messageOpenActions === true` first; older hosts list an `open` action in the menu), `registerLink` (props `{ url, written, messageId?, interactive, dismiss? }`; `written` is `"bare"`, `"angle"` or `"labeled"`, and `"angle"` means no preview), `registerLinkPreview` (props include `dismiss?`, present only when the viewer may edit the message; it rewrites that link to `<url>`, or a labeled one to `[label](<url>)`, which gets no card either, and `report?(content)`, where a card says it is `"loading"`, `"found"` or `"empty"`; the host hides empty cards beside one that found something and keeps only the first when all are empty, and a card that never reports counts as found. A message previews only the first five links a renderer claims, and the rest stay plain links. With `drafts: true` the card also previews a link in the composer before it's sent, where `messageId` is absent and `dismiss` rewrites the draft; without it the card waits for the sent message, and the draft shows no card for that link. A link-preview renderer that needs setup first adds `status()`, `subscribe(listener)` and `settings`, its Settings card id; while `status()` is `"needs-setup"` the host draws a card that opens that Settings card; `rail: true` puts its cards in the host's fixed slot, and with it `sizes(url)` says whether a link's card can draw large, see [Message cards](#message-cards)), `registerSendGate`, `registerDetailsPolicy` (see [Open details messages](#open-details-messages)), `registerComposerDefault` (see [Default composer recipient](#default-composer-recipient)), and host components under `ctx.conversation.ui` (Markdown, MessageBody for a message's body without its row, with an optional `lines` clamp, SmallCard, DocumentEditor, ImageViewer, MembersDialog, Workspace) |
| `agents` | Agent tools and instructions | `ctx.agents.addTool({ name, description, inputSchema, call })`; `addInstructions({ id, text })`; `wake`; `registerAvatarSource({ id, title, icon, image, component })` adds an avatar picker tab: the component calls `choose(seed)` and the host draws that seed once with `image(seed)` for the preview and Save (see `AgentAvatarSource`); hooks need `host.agentHooks` |
| `shortcuts` | Key bindings and keymap scopes | `ctx.shortcuts.register({ id, title, binding, run })`, `ctx.shortcuts.pushScope(handler)` |
| `shortcuts` | Observe ordinary Reload Buzz from any screen | `ctx.shortcuts.onReload?.(listener)` in `apply`, below. Older hosts lack it. |
| `commands` | Public host commands | `ctx.commands.run(id)`, `ctx.commands.canRun(id)`, `ctx.commands.ids()` |
| `uiContext` | Read-only UI state (`modalOpen`, `menuOpen`, `suggestionOpen`, `activePane`) | `ctx.uiContext.snapshot()`, `ctx.uiContext.subscribe(fn)` |
| `navigationToolbar` (optional) | An icon button beside Back and Forward | `ctx.reflect.get("navigationToolbar")?.register({ id, title, icon, content })`. Buzz uses the title as the accessible name and tooltip, orders controls by plugin and contribution ID (the order may change), fits visible controls before moving the rest into one overflow menu, and mounts `content({ close })` only while its popover is open. Supply a decorative React icon element. Import the `NavigationToolbar` and `NavigationToolbarControl` types from `@buzz/author`. The registration ends with the plugin, or call the returned function to remove it sooner. |
| `navigation` | Open a destination | `await ctx.navigation.open({ version: 1, kind: "plugin", pluginId, pageId? })` |
| `notifications` | OS notifications or a macOS Dock count | `ctx.notifications.register({ id, label }).submit({ sourceKey, target, title?, body? })`; `ctx.notifications.dockBadge({ id, count, subscribe, order? })` lets one plugin owner contribute a positive count; competing external owners leave the host dot in place. |
| `unread` (optional) | Conversations where agents' messages are quiet, below | `ctx.reflect.get("unread")?.quietAgentConversations({ id, conversations(scope), mentionsOfMe?, mentionRefusalHint?, subscribe })` returns a remover. |
| `decisions` | Typed judgments about text | `await ctx.decisions.decide({ state, questions, community })`. It never rejects. Always name the `community` (its relay URL): it picks the provider, and the bundled ones refuse a request without one. `status(community)` says whether that community's provider can answer; `status()` without one says whether any joined community's can. |
| `speech` | Speech to text | `ctx.speech.listen({ community, delay?, onText, onPause?, onEnd, onError? })` returns `{ stop, cancel }`; failures arrive on `onError`. `delay` (`minimal`, `low`, `medium`, `high` or `xhigh`) lets the model wait longer for more speech before it writes a word, for more accurate dictation. To be a provider, `ctx.speech.registerProvider(...)`, below. |
| `browser` | An embedded website (macOS) | `ctx.browser.View` inside a panel |
| `pluginInstaller` (optional) | Inspect an installed package digest or [request review of several updates](#request-one-review-for-several-package-updates) | `ctx.reflect.get("pluginInstaller")?.getInstallationArtifactHash?.(id)`, `ctx.reflect.get("pluginInstaller")?.requestUpdateBatchWithResults?.(offers)` |
| `conversationFocus` (optional, preview) | The conversation the owner has in view, including a chat or thread in a Channels side tab, and opening a chat beside it | `ctx.reflect.get("conversationFocus")?.snapshot()` gives `{ scope, channelId, threadId?, pane: "main" \| "side" }`, or `undefined` while no conversation is on screen; `subscribe(listener)` tells you when it changes. The side tab counts while the owner works in the side pane. A page's tab from `ctx.conversation.ui.Tabs`, such as a chat or thread opened in Activity, counts as a side tab while it is selected and visible, if the page passes its `navigation` to `Tabs`; `threadId` is the thread's root. `openInSide({ scope, channelId })` opens or selects that chat's side tab and returns `false` when Channels isn't showing a conversation in that community. Fall back to `navigation`'s entry when the service is missing. |
| `notices` (optional) | A notice on any page, with up to three buttons | `await ctx.reflect.get("notices")?.show({ title, description?, actions? }, { signal? })` resolves with the picked action's `id`, or `undefined` if dismissed or aborted. Proceed only on an allow `id`. Pass a tool call's `client.signal` to ask the owner before it runs. |
| `deviceSettings` (optional) | Buzz's own preferences on this device: appearance, clock, names, conversations | `const settings: DeviceSettings \| undefined = ctx.reflect.get("deviceSettings")`, with `DeviceSettings` from `@buzz/author`; `settings?.list()` gives each `{ key, description, schema, value, saved }`; `settings.get(key)`; `settings.set(key, value)` needs `host.deviceSettingWrites: true` in the manifest, takes exactly a schema value, and throws otherwise; reading and subscribing need no grant; `ctx.effect(() => settings.subscribe(listener))` calls `listener()` on any change, including from Settings and other windows, and the effect stops it with the plugin. These are the settings agents change with `settings_set`; change them only when the person asks. Omit `deviceSettingWrites` rather than set it to `false`: a host that doesn't know the key refuses the manifest. The grant tells the owner at install and gates `set`; it is a disclosure and review gate, not a sandbox, since plugins run in the app's JavaScript. It guards against other plugins only as far as they can't reach a granted plugin's scope. A plugin that provides an agent type can also change these settings through its agents' `settings_set`, without the grant. |
| `ui` (optional) | The host's own controls | `Button`, `Input`, `Field`, `Switch`, `Dialog`; on newer hosts `Menu` (check `ui.Menu`), and with `ui.Select` also `Avatar`, `Badge`, `CountBadge`, `Tabs`, `Tooltip`, `PreviewCard`, `Checkbox`, `RadioGroup`, `SettingsGroup`, `SettingsGroupExpand`, `PreferenceRow`, `EmptyState` and `LoadingRegion`; with `ui.Accordion` also `AlertDialog`, `Popover`, `SearchField`, `AvatarStack`, `IconButton`, `SplitButton`, `ValueChip`, `KeyboardShortcut`, `PanelHeader` (for a page, not a panel) and `SwitchPreferenceRow`; with `ui.MessageListRow` also Buzz's composite views: `MessageListRow` (a message in a list, as Activity draws it), `NavigationItem`, `IdentityRow`, `UserStatus` (a person's status by `pubkey`, read from the current community) and `RelativeTime`. For in-page navigation use `Tabs variant="navigation"`, or `NavigationItem` rows with `selected` on the current one. `Menu` takes `items` (`label`, `onSelect`, `tone: "destructive"`, `disabled`), a `label` or `aria-label`, `icon` and `align`. An icon-only `Menu` or `Popover` trigger shows its name as the host's tooltip. Pass `tooltip` (a string or element, such as the name and what it does) to show that instead, rather than wrapping the control in your own `Tooltip`: the host hides the trigger's tooltip while the popup is open and gives it to screen readers. `tooltip: false` shows none. Older hosts show the name. When `ui.menuItemKinds === true`, items may also set `description` or a `kind`; see [Menu items](#menu-items). `SplitButton` takes the same `items`. Props are in `PluginUi` in the author types; values of the wrong type fall back to the default. Fall back to plain elements when a control is missing. On hosts with `ui.toast`, `Button` also takes `size: "xs"`, `variant: "outline-subtle"` and `shape` (`capsule` or `control`), and `IconButton` takes `size: "xs"`; older hosts draw the defaults. `ui.toast({ message, tone?, action?: { label, onClick }, duration? })` shows a host toast, such as one with Undo, and returns a function that closes it, or `undefined` when nothing showed. |
| `host` | Commands, HTTPS, processes, files | Needs `manifest.host`, below |

Keymap scopes see keys first, in capture phase, newest scope first; return
`true` or call `preventDefault()` to keep a key. They never see keys while a
modal is open, keys typed into a secret field such as a password, or Buzz's
recovery chords (Settings, Reload, Restart, Close tab). `ctx.commands` refuses
to run while a modal, popup menu or composer suggestion list is open. Scopes
and commands start working once `apply` finishes; `uiContext` reads live state
from `apply` on. Kept `commands`, `shortcuts` and `uiContext` handles go quiet
once the plugin stops or reloads, and stay quiet if it comes back.

One eligible plugin owner can replace the macOS Dock unread dot with a positive,
bounded count. Host-shipped plugins take precedence. If none contribute,
exactly one external plugin must contribute for its badges to be eligible.
The lowest finite `order` wins across eligible badges, including badges from
different host-shipped plugins. The contribution key breaks ties.
Buzz displays `1` through `99` directly and shows `99+` for larger counts.
When there is no positive plugin count, Buzz shows the ordinary dot for unread
activity. The host owns permission, validation, ordered native writes,
notification gates, and teardown. The host calls
`count(allows)` after subscribing, when the plugin signals a change, and when
notification gates change. Counts are scoped to the current viewer and selected
community session, so Buzz also re-asks on viewer, community-session, relay
readiness, and channel-access changes. Derive the count from current accessible
session state, and apply `allows(target)` to each conversation before aggregating.
The plugin owns and documents what its number means. Windows, Linux, and browsers
accept the contribution but show no shell badge.

Declare `notifications` in your plugin's `inject` list. In `apply`, check for
`dockBadge` before registering your contribution. Older versions of Buzz can
provide `notifications` without `dockBadge`, so the plugin should skip just the
badge registration and continue its other setup.

```ts
if (typeof ctx.notifications?.dockBadge === "function") {
  ctx.notifications.dockBadge({ id: "pending", count, subscribe });
}
```
Agent tool names match `/^[a-z][a-z0-9_]{0,63}$/` and are unique across plugins; prefix them with your plugin. Changing a tool's name, description or schema restarts some agent sessions. `addInstructions` text is sent on every turn, so keep it short.

Check `ctx.agents.supportsGuardedWake === true` before passing a third
argument to `wake`: `{ current, signal? }`. The host calls `current()` and
checks the signal when it admits the wake and again just before it hands the
prompt to the agent, and drops the wake when either says stop. The promise
resolves `{ status: "delivered" }`, which means handed to the agent, not
finished, or `{ status: "dropped", reason }`. Older hosts omit the marker and
deliver the wake without the guard; never send a wake to probe for support.

### Queued agent messages

For a quiet stream or forum post from an added tool, check both
`client.queueMessage` and `ctx.agents.messageDelivery`. Older hosts and
unsupported callers omit the capability. For example, a release plugin can
queue a status post under the agent that ran its tool, even while the relay
is slow.

Call `queueMessage({ operationId, channel, root?, replyTo?, text, wake? })`.
The caller must have locally verified posting permission. Use `root` for a
thread and `replyTo` for a nested reply within that thread. Text can be up to
32 KiB in UTF-8. The host saves that route and the optional recipient's
agent key. It limits pending messages per account and community. When
the queue is full, admission fails and the tool can try again later.
The host rechecks posting permission at dispatch, backs off after
temporary failures, and reuses the same signed event on recovery.
The host returns after the local journal commits. Reuse the same ID for a
retry. It belongs to this plugin, community, account and calling agent.
Changing any part of the intent under the same ID fails.

In background work, use `messageDelivery.status(caller, operationId)` to get
`queued`, `confirmed`, `refused` or `unknown`. A queued post can already
have reached the relay. After an uncertain attempt, the host checks the
exact event ID before replay. An unknown receipt with an event ID means
replay stopped and delivery is unresolved. An unknown receipt with no event ID
means no receipt was found. A saved wake is dropped when the post is
refused or ends in terminal uncertainty. Keep the operation ID to recover
the result.

For a post with a saved wake recipient, store your wake policy context
before admission so you can rebuild the guard after a restart. Call
`messageDelivery.wake(caller, operationId, recipient, wake, { current, signal? })`
in the background. The wake must match the saved recipient, channel and
`replyTo ?? root`. Use `topLevel: true` for a channel post. The host checks the
post's confirmation, commits a single wake claim and applies the guarded
wake rules above. Read the separate `wakeStatus` from the receipt. A crash
during wake handoff can leave it `unknown`. Further calls leave that claim
in place.

If `messageDelivery.supportsPendingGuard === true`, `current()` may return
`"pending"` while the plugin refreshes the proof it needs for this route.
When the guard stops the wake before handoff, the host restores the receipt's
`wakeStatus` to `pending`. The plugin can then refresh the proof and request
the wake with the same operation ID. The host can also retry when its route
proof is pending, the same session reconnects with the same authority, or
the recipient has no room for the wake. Return `false` if the saved route or
recipient is no longer valid. A guard failure or an unknown handoff does not
release the claim. Serialize wake attempts for the same operation across
plugin instances so one attempt cannot read another's in-flight receipt as
a final result.

Three markers on `ctx.agents` describe session routing, where a router from
`registerSessionRouter` decides which conversation session answers a mention
of a local agent that its `matches` accepts:

- `invocationSubthreads === true`: the host calls the router's `route(input)`
  after its authority checks and before the agent picks a session. Return
  `{ root, parent }`, two different 64-hex event IDs, to answer in that
  subthread, or `undefined` to keep the usual placement. The host saves the
  route for retries and resumes, and a page tab's target can open the
  subthread with `subthreadId`. Older hosts never call `route`.
- `invocationTurnContext === true`: `route` may also return `turnContext`,
  text for that turn's prompt only, which the host never saves. Older hosts
  ignore it.
- `invocationIntentVersion === 1`: before it signs a thread reply that
  addresses an agent, the host calls the router's `invocationIntent(input)`,
  if the router also has `route`. With `true`, it adds a signed, versioned
  invocation-intent tag, so another device can tell that reply from an
  ordinary mention. Older hosts never ask and sign no tag.

A plugin that posts another agent's text through the owner's account tags the kind 9 message (or its edit) with `["relayed-from", "<agent pubkey hex>", "<source channel id>"?]`, exactly once. The timeline draws it as that agent's message when the owner owns the agent. An agent whose owner signed it gets a `relayed_from: { pubkey, username?, display_name? }` field on the message in its turn's event, conversation history, watch and catch-up wakes and `read` output (Mesh agents get a label instead), and treats the text as that agent's, without the owner's authority; the owner's folder and skill chips in it are ignored. The field follows the revision shown, an edit's claim before the original's. Agents ignore the tag from any other signer. It is the owner account's assertion, not the source agent's signature.

Use `ctx.agents.registerMentionContext?.({ id, note })` to add a private note when an owner’s signed mention starts a turn at a channel root. `note({ agent, communityOrigin, channel, event })` reads local state and returns text or `undefined` synchronously. Buzz calls it after admission when the harness takes the turn’s notes. It caps the combined startup notes at 2,000 characters. Match the exact agent, community, channel, and `event.id`. Keep the callback free of I/O and side effects.

An in-memory Retry can read the startup note if the harness never took it or returned it because the prompt did not start. Buzz does not save startup notes, so a turn resumed after a reload has no startup note, even if the reload interrupted it before the harness took the notes. Replies and turns that land in an existing thread skip the hook. Solo chats, DMs, system channels, and channels with an unconfirmed roster or an unknown type also skip it.

When the first shown Solo region's source sets `composeWorkspaces: true`, it
takes over the host's workspace sections: it gets `ui.Workspace`, `ui.Chats`
and `ui.ChatList` and draws the person's ordinary Solo chats beside its own,
and the host routes a newly created workspace to its `openWorkspace`. Only
that first region can: a composing source shown after another region gets
neither the composed sections nor `ui.Workspace`. A source without
`composeWorkspaces` sits beside the host's sections, which keep ordinary chats
and workspaces. Check `ctx.soloNavigation.independentWorkspaces === true`
before relying on `ui.Workspace` and `openWorkspace` routing in such a
source. Older hosts omit that property and provide them only with
`composeWorkspaces: true`.

Check `ctx.soloNavigation?.workspaceCreateActions === true` before calling
`ctx.soloNavigation.registerWorkspaceCreateAction(action)` to add an item to
each personal workspace section's New menu, such as "New doc". Older hosts
omit both and keep only New chat, New channel and New DM. An action has an `id`
unique within your plugin, a short `label`, an `icon` (an `svg` element, which
the host sizes) and `run({ binding, place, trigger })`, where `place` is
`{ kind: "workspace", id, name }`. Contributed items come first in the menu,
by `order` (default 0) and then plugin and action IDs. With `preferred: true`
the item becomes the split button's main action, named like "New doc in
Work", until the person picks another item from the menu; the first
preferred item in menu order wins. Show your own errors from `run`. The
registration ends with your plugin, or sooner through the function it returns.
Favorites keeps the host's items.

In a Solo region, check `ui.headerMenuActions === true` before passing
`headerMenuActions` to `ui.Workspace` or `ui.ChannelGroup`. Each **Actions**
entry has a unique `id`, a `label`, and an `onSelect` callback.
`onSelect` can return a promise. The host reports callback failures in the
heading.

In a Solo channel group, entries follow **View channel details**. An optional
`icon` supplies decorative artwork and `hint` adds short help on focus or hover.
The host rechecks the row’s channel membership before calling `onSelect`.

Check `teamRowChannelGroups === true` on the region handle that
`registerSource` returns before passing `placement: "team-row"` to
`ui.ChannelGroup`. The group's disclosure, create action and content
then show with the channel's Team sidebar row, which stays the heading,
instead of in your region. The group uses the native Team menu and ignores
`headerMenuActions`. Older hosts omit the marker and ignore `placement`, so
the group shows in your region under its own heading.

Check `teamRowControls === true` on the handle before passing `rowControls`
with that placement: a list of controls the host draws after the channel name,
in array order. Each has an `id`, a `label` (its accessible name and tooltip),
an `icon`, `text` or both, and `onActivate`. `selected` marks its destination
as open. An optional `menuItem: { label }` also lists it in the row's Actions
and context menus. Below 12rem the host drops the `text` of a control that has
an icon. Other placements ignore `rowControls`, and so do older hosts, which
omit the marker and draw no controls.

When a Team card shows its channels as icons, a Team-row group stays out of
the channel's tile: the tile has no disclosure, create action, row
controls or content. Check `teamRowTiles === true` on the handle before
passing `tileAttention`, short text such as "3 items to review". While it is
set, the tile shows a dot and gives that text in its hint and accessible
description. Older hosts omit the marker and ignore `tileAttention`.

Check `ui.channelGroupExpandable === true` before passing `expandable: false`
to `ui.ChannelGroup` (default `true`). Use it when a group has nothing to
reveal, such as a channel with no open cases or linked docs yet, while keeping
its heading or Team-row controls (`headerCreateAction`, `rowControls`,
`tileAttention`, `headerLeading`). When `expandable` is `false`, the host omits
the disclosure control, leaves the group's body unmounted even if `expanded` is
`true`, and does not call `onToggle`; in Team-row placement the row keeps its
channel icon visible on hover and focus. Older hosts omit the marker and ignore
`expandable`, so they still show a disclosure button; plugins targeting older
hosts should keep `expanded` `false` and ignore `onToggle` when not expandable.

Check `ctx.conversation.workspaceSlots?.headerActions === true` when you
render, before passing `headerActions` to `ui.Workspace`. The Channels
workspace renders those controls in the main tab's toolbar, before the
three-dot menu. The flag is absent on an older host or when the active
workspace provider does not declare the slot; keep the controls in your page
then. Use compact icon buttons with an `aria-label` and `title`, and set
`aria-pressed` or `aria-expanded` on a toggle. A plugin that replaces the
workspace with `registerWorkspace(component, { slots })` names the optional
props its component renders.

When `ctx.conversation.workspaceSlots?.body === true`, the page that owns a
`ui.Workspace` may supply `body(recent)` in place of its main history.
It receives up to eight loaded messages in display order (replies only for a thread).
Treat the rows as a snapshot, including updates and backfill. An explicit
`target.messageId` shows the transcript instead. Return a flex child and keep
the same workspace ID and target when removing the prop to restore chat.
The composer stays mounted. A project board or document outline can use this
while people discuss what they see.

The workspace ref's `openPanel(target)` uses the viewer's placement preference.
On false (including Main), open the full page. A panel can set `embedded`
on its own workspace to get just the confirmed reader and its own composer.
Choosing **Reply** on a message or opening a thread in an embedded reader
opens the full conversation page. Sending from the panel’s composer keeps
the reader in the panel.
Embedded readers omit the tab strip, workspace controls, `body` and workspace
ref. On hosts without the marker keep the original conversation view.

Check `ctx.conversation.workspaceSlots?.trailing === true` in the same way
before passing `trailing` to `ui.Workspace`. The Channels workspace shows that
content as a card over the bottom of the main tab's history, in its own scroll
layer: scrolling over the card grows it, then slides it up. When your `target`
names a thread, the card sits over that thread's replies, so build it from the
same `channelId` and `threadId` you passed. Render the whole card at rest too,
since growing scrolls it into view: let `expanded` change labels, not what the
card holds. Keep its controls in view with `position: sticky; bottom: 0` and an
opaque background, and draw its outline with a box shadow rather than a bottom
border.

Check `ctx.conversation.workspaceSlots?.aside === true` before passing `aside`
to `ui.Workspace`. The host places it in a box of `asideWidth` (default 320)
over the history's end edge, left of its scrollbar, from the history's top to
the reader's bottom. Docked, the history's rows and the composer keep to the
width beside it; when the reader would get too narrow, it floats over the
history instead, and over the composer's end while open. The box draws nothing
in either mode: draw your own card, let it size to its content,
and scroll inside it when it is taller than the box. Only your content takes
pointer input, so the wheel beside or below it scrolls the history. A popover
escapes over the history only from a portal, as `ui.Menu`'s does.
Drive it from your own header control with `asideOpen` and
`onAsideOpenChange`: docked, it shows by default; floating, it shows only once
opened. The host closes it as it floats, restores the docked state when the
reader widens, and closes the overlay on Escape or a press elsewhere in the
reader, reporting each change. Without that control a floating aside stays
closed. `onAsideFloatingChange` tells you whether it floats, for example to
close it after a pick. Messages under the overlay are not marked read.

Check `ctx.conversation.workspaceSlots?.replyHold === true` before passing
`replyHold` to `ui.Workspace`. Use it while your page confirms that `target` is
still the right destination, for example after opening from a saved copy. The
workspace shows as usual and its composers take typing, but nothing in it
sends until you clear the hold: no messages, no Send to channel and no typing
indicator. Files and voice notes also wait for the release. Clear it once you confirm the target, with the
confirmed `target` in the same render if it changed. Text typed in the main
composer while held belongs to the workspace `id`, not to a conversation. On
release, the host adds it to the confirmed target's draft, after any saved
text. If you never release, it stays with that `id` only, so give each page
or item its own `id`. On an older host, wait to mount the workspace until you
confirm the target.

Check `ctx.conversation.workspaceSlots?.composerDefault === true` before
relying on `composerDefault`, a pubkey such as the agent your page is
about. The workspace's main composer, in the thread or channel that
`target` names, starts addressed to it instead of any `registerComposerDefault`
answer, and ahead of the viewer's latest message. When the pubkey can't be
tagged (not a member, or no known name), the composer falls back to the
viewer's latest message, not to a registered default. It follows the same
rules: it tags only a draft holding nothing the viewer typed, edited or
attached, follows a changed value, and tags it again after a send that
addressed no one. A saved
draft keeps its own recipients. Conversations opened beside the main tab, and
the same thread shown in Channels, keep their usual seed. Older hosts ignore
the prop.

Check `ctx.conversation.workspaceSlots?.openMessage === true` before passing a
`ref` to `ui.Workspace` to show a message without leaving your page, as from a
card's "Open source message" control. The ref gets a
`ConversationWorkspaceHandle`; call
`handle.openMessage({ channelId, messageId, threadRootId? })` with the same
fields as a `conversation` navigation target. The workspace shows the message's
thread where the viewer's **Open threads in** setting puts threads opened in
it: under **Inline**, in a sheet over the main composer, which closes back to
your page as it was (scroll, cards, aside); otherwise, or when a tab already
shows the thread, in a side-pane tab. The thread may belong to another
conversation the viewer can read; its sheet names that conversation. Without
`threadRootId` the message reads as its thread's root until the thread finds
the real one. The call returns `false` when the workspace isn't mounted or the
viewer can't read that conversation; fall back to `navigation.open` then, and
on an older host. The sheet belongs to the mounted workspace and adds no
visit, so Back leaves your page as it would without it; a new `id` or
`target` starts without it. Threads opened from the workspace's own rows follow the same
setting. `handle.closeMessage()` closes an open sheet for a control in it that moves
the reader to your page underneath, such as a "go to card" link. Unlike ✕, it
leaves focus to you, so move it to what you reveal; side-pane tabs stay.

For `ctx.agents.ui.Transcript`, give each turn a unique `turnId` that stays the same across reads. Return a new turn when it changes. Leave previously returned turns and their items untouched.

To refresh plugin-owned data whenever the owner chooses ordinary **Reload Buzz**,
declare `"shortcuts"` in `inject` and register once during `apply`, not in a page:

```js
export const inject = ["shortcuts"];
export function apply(ctx) {
  ctx.shortcuts.onReload?.(async () => {
    await refreshData();
  });
}
```

`onReload?(listener: () => void | Promise<void>): () => void` observes the accepted
command from any screen, even when none of the plugin's pages has ever opened.
It follows **Reload Buzz**'s current binding, not a particular key. Each listener
runs once, without arguments, after normal synchronous reload dispatch, whether
a page handled the reload or Buzz reloaded communities. Buzz does not await
listeners; return values cannot consume the command, and a throw or rejection
is logged without stopping other listeners. Keep synchronous work short.
The notification means the command was accepted, not that community
reconnection has completed or its data is fresh. Another command can notify
the same listener while its previous asynchronous work is still pending.
The returned cleanup is idempotent. Registrations and queued callbacks are
revoked when their Cordis scope ends or their plugin becomes inactive, including
disable, replacement, or failed activation. Feature-detect the method as above
to keep the plugin usable on older hosts. It does not observe **Reload Buzz and
restart agents**, page refreshes, or background community reconnects.

A contributed page can separately opt into handling **Reload Buzz** (`⌘R` / `Ctrl+R`, or the user's rebound shortcut) while it is the visible, uncovered page by registering a synchronous handler on its `navigation` prop inside an effect (check `navigation?.onReload` for older hosts): `useEffect(() => navigation?.onReload?.(() => { refresh(); return true; }), [navigation])`. Return `true` synchronously to consume the reload and handle async refresh work yourself; return `false` to fall back to Buzz's ordinary community reload. The handler unregisters automatically when the page navigates away, its plugin disables or reloads, or its `navigation.forSession(...)` binding changes; still return the unregister function from `useEffect` cleanup. Pages covered by Settings, another modal, or a focused or covering companion panel stay suspended until uncovered (modeless dialogs leave the page eligible). **Reload Buzz and restart agents** (`⌘⇧R` / `Ctrl+Shift+R`) is unchanged. If a plugin uses both APIs, keep the page's contextual work distinct from its app-wide refresh to avoid doing the same work twice.

### Search supplements

A search supplement adds one group, named by its `title`, to Buzz search.
Search asks `search({ query, scope, limit, signal })` each time the typed text
changes, so answer from data the plugin already holds: never make a relay or
network request per call. Return `{ items, status? }`. Each item has an `id`,
a one-line `label`, an optional one-line `detail` that tells equal labels
apart, and a `target`. `status` is one quiet line below the group.

A `target` must be a version 1 `page` target for one of your own registered
pages, with the request's `scope` and no `join`. The request and its `scope`
are frozen. Search reads only the first `limit` items and drops invalid ones
and repeated ids. If reading the answer throws, the group shows that it could
not load. A row whose page you unregister leaves search. The page's route
validator still decides whether its route applies when the row opens.
`subscribe(listener)` tells search to ask again when your data changes; search
subscribes only while it can ask. From the moment you call the listener until
your next answer arrives, the rows already shown stay in place. A row chosen
then opens once that answer arrives, if it still has the row. Your group keeps
its place even when another group has the same title. Answer within one
second: a slower answer counts as failed, and search aborts its `signal`.
Each search gets its own second, but Enter and Ask wait at most one second
for your answers to the same text: calling the listener does not extend that
wait. Your next answer starts a fresh one.

Search asks only for plain typed text in a connected community: not in a
conversation's search, with filters, or with `ask:`. The group ranks with the
other groups by its best label, and an exact label leads it. Otherwise your
order stands. An exact label also comes before a chat with the same exact
name when no other built-in group has an exact match, so Enter opens your row;
the chat stays in the list. A newer query, a change of community, viewer or connection, or
your plugin stopping aborts the `signal` and stops older rows from opening.

### Installed plugin artifact hash

The optional `pluginInstaller` service has an optional `getInstallationArtifactHash(id)` capability on newer hosts. It returns only the native SHA-256 recorded for that plugin's catalogued revision. The lookup and subscription read catalog state; neither rehashes the current package file, so an `available` result is not a fresh integrity check. The `PluginInstallationArtifactHash` result type is exported from `@buzz/author`:

```js
const installer = ctx.reflect.get("pluginInstaller");
const result = installer?.getInstallationArtifactHash?.("example.helper");
if (result?.status === "available") {
  console.log(result.sha256);
}
```

`available` includes a 64-character lowercase hexadecimal SHA-256 in `sha256`. `absent` means a ready catalog has no matching ID. `unavailable` means the catalog is not ready, the ID is ambiguous, or Buzz cannot confirm a supported stored artifact digest (for example, an errored entry, a bundled plugin, or invalid digest metadata). A disabled external plugin can still have an available digest. Subscribe with `subscribeInstallationStatus(id, listener)` before reading; its callback is an invalidation signal, so re-read the hash when it fires.

Equal recorded digests mean the catalogued revisions have the same package digest. They do not verify current file bytes or prove a common source, publisher, trust level, or version order.

### Request one review for several package updates

An active plugin on a supported desktop host can ask Buzz to review up to 32
updates for distinct, already-installed, pinned HTTPS packages. Look up
`ctx.reflect.get("pluginInstaller")`. Use `requestUpdateBatchWithResults` if
present, or `requestUpdateBatch` on an older host. Call only one method. If
neither is present, keep the individual update action; don't emulate the batch
by opening several reviews.

`UrlPluginUpdateOffer` and `PluginUpdateBatchOutcome` are exported from
`@buzz/author`. Each offer has `id`, `url`, `sha256` (the target package's
SHA-256), and `installedSha256` (the recorded SHA-256 of the current installation).
Both digests must be 64 hexadecimal characters; Buzz normalizes them to
lowercase before comparing. Offer only current catalog releases. A different
digest alone doesn't mean a release is newer. A malformed or duplicate offer
makes the whole request unavailable. Well-formed but ineligible offers (for
example, the caller's own ID, an already-current package, or an installation
that has since changed) show as disabled rows without blocking other offers.
New installs and non-URL sources are still ineligible.

Call the method from an explicit user action. Buzz checks the package and shows
the requester and any access changes in one host-owned review. The plugin cannot
preselect, confirm, or install through this method. Buzz applies only the
updates the person confirms and rechecks the exact installed source and digest
at the write.

`requestUpdateBatchWithResults` returns a `PluginUpdateBatchResult` (exported
from `@buzz/author`) when the review settles. For `outcome: "completed"`,
`updatedIds` contains only the IDs whose package updates Buzz confirmed in
this request. It can be empty, and an updated package may still fail to start.
A plugin directory can clear just the confirmed updates from its list; a
workstation setup plugin can mark those package updates done in its checklist.
`outcome: "cancelled"` means the review closed before confirmation;
`outcome: "unavailable"` means Buzz couldn't run the review. Neither reports IDs.

The legacy `requestUpdateBatch` returns only the outcome string. You can refresh
installation state on either host, but neither inventory nor `"completed"` alone
tells you which packages this review updated. Don't automatically retry a review.

### Summary accessories

Register an accessory with `placement: "summary"` to put a small control inline
after a message's reply summary, such as a "Remind me" chip on a busy thread.
Check `ctx.conversation.summaryAccessories === true` first; older hosts refuse
the placement and fail the registration.

```tsx
if (ctx.conversation.summaryAccessories)
  ctx.conversation.registerAccessory({
    id: "remind",
    title: "Remind me",
    placement: "summary",
    component: ({ message }) =>
      message && wantsReminder(message) ? <RemindChip message={message} /> : null,
  });
```

- The host owns the line: it wraps the accessories below the summary on a
  narrow row and mirrors the line on the viewer's own right-aligned messages.
  Render only the control, with no margins or positioning of your own.
- The line shows only while the message shows a reply summary, and never on a
  one-line thread title row. Return `null` for messages you don't decorate.
- Every matching accessory renders, ordered by `order`, then contribution key.
  None owns the line, and a summary decorator still wraps it.
- Props are those of other message accessories: `message`, `session`,
  `messageLayout`, `openThread`, `canOpen`, `open` and `onFocusedRemoval`.
- For a chip, use `ui.Button` with `size="xs"`, `variant="outline-subtle"`
  and `shape="capsule"`. Hosts with summary accessories also have these props
  and `ui.toast`.

### Tools beside Send

Register a composer tool with `placement: "send"` to put a compact control just
before the Send button instead of in the tool row, such as a draft's word count
or a running total the person checks as they write. Check
`ctx.conversation.sendTools === true` first; older hosts ignore the placement
and show the tool in the tool row.

```tsx
if (ctx.conversation.sendTools)
  ctx.conversation.registerTool({
    id: "word-count",
    title: "Word count",
    placement: "send",
    component: WordCount,
  });
```

- The host shows these tools in every composer, a thread's too, while a new
  message is written, and hides them while a sent message is being edited.
- Every one renders, ordered by `order`, then contribution key, after the
  composer's own controls and before Send. Render only the control, with no
  margins or positioning of your own; keep it to one toolbar-height row.
- Props are those of other composer tools.

### Read an agent's instruction blocks

With `host.agentInstructionReads: true` in the manifest,
`ctx.agents.instructionBlocks?.(pubkey, { channelId, root? })` resolves the
instruction blocks the owner's local agent carries into its next turn there:
the same text its harness builds the prompt from. Check
`ctx.agents.instructionReads === true` first.

```ts
const read = await ctx.agents.instructionBlocks?.(agent, { channelId, root });
if (read?.place === "here")
  for (const block of read.blocks) show(block.kind, block.text);
```

- It resolves `undefined` for an agent that isn't the owner's or isn't ready
  on this device, and `{ place: "elsewhere" }` for one that builds its turns
  where it runs.
- Otherwise it gives `blocks` in prompt order (`AgentInstructionBlock` from
  `@buzz/author`): `canvas` (a Solo chat's Canvas, with its `writer`),
  `agent`, `team` (with the `teams`), `memory` (its `core` memory), `plugin`
  and `conversation` (each with `plugin: { id, name }`). Each has the `text`
  and the `section` the turn carries. `memory` is `null` when it has none.
  `base` lists the base sections the owner changed or turned off, the ones the
  conversation's managing plugin replaced, and the full base `text`.
- Each call reads the Canvas and memory again. `subscribeInstructions(listener)`
  calls `listener` when agent settings, teams or active plugins change, until
  your plugin stops; a Canvas, memory or base instructions edit may not, so
  read again when your view opens.
- To open where a block is edited, use `ctx.navigation.open`: the Agents page
  (`kind: "page"`, `pluginId: "buzz.agents"`, `pageId: "agents"`) with route
  params `{ agent }` for agent settings, `{ agent, tab: "memory" }` for its
  Memory tab, `{ team }` for a team, or `{ tab: "teams" }` for Your teams; or
  Settings (`kind: "settings"`) with `section: "plugins", pluginId` for a
  plugin, or `section: "agents"` for the base instructions. An older host
  answers the `memory` and `teams` routes with `{ status: "failed" }`; fall
  back to `{ agent }` or the page.

### Make a message a thread title

On hosts with `session.messages.setThreadTitle`, a plugin can show the viewer's
own top-level message as one title line for everyone, as
[NIP-TT](https://github.com/block/buzz/blob/main/docs/nips/NIP-TT.md#claims-in-edits) describes, and undo that:

```ts
const { setThreadTitle, threadTitleAttachments } =
  ctx.relay.snapshot().session.messages;
if (typeof setThreadTitle === "function") {
  if (!message.attachments.length || threadTitleAttachments === true) {
    await setThreadTitle(message, true); // show as one line
  }
  await setThreadTitle(message, false); // undo, including on older hosts
}
```

Check `session.messages.threadTitleAttachments === true` before offering to
collapse a message with attachments: older hosts omit it, reject
`setThreadTitle(message, true)` on messages with attachments, and keep them
expanded. Withdrawing an existing claim (`setThreadTitle(message, false)`) only
needs `setThreadTitle`, even on an older host that cannot collapse attachments.

Buzz reads the message's edits from the relay, then publishes an edit that
copies what it shows (including its attachments and custom emoji), so it is not
marked edited, older clients keep the full message, and an edit made on another
device is never rolled back. The promise rejects for a reply or another
person's message, for a claim on a message the title line can't show (such as
a Send to channel copy, a details post, structured `message-data`, or an empty
wire body), for a withdrawal that would drop `message-data`, for a message that
shows its agent owner's edit, and when the read fails. It resolves to the
edit's event ID; delivery follows the outbox like any edit.

### Send a message that waits for the relay

`session.outbox.send` fails a message when the relay does not answer within
the attempt's deadline, and a person then presses Retry. A send that no one is
watching, such as a prompt a plugin queues for an agent from a background job,
can use `session.outbox.sendWaiting` on hosts that have it:

```ts
const { outbox } = ctx.relay.snapshot().session;
const id = outbox?.sendWaiting
  ? outbox.sendWaiting(input, recovery, active)
  : outbox?.send(input, recovery, active);
```

The arguments are those of `send`. The host saves the message on the device
and returns its event ID without a relay call. Before publishing, it runs the
same checks as `send`: for a message that addresses people, the channel must
be writable here and everyone addressed must be a member, both in what this
device knows and in a membership list read from the relay for this attempt.
While the relay cannot answer, the message stays `sending`, the host asks
again with backoff, and nothing is published. It becomes `failed` only on a
definite answer, such as: someone addressed is not a member, this device
cannot tell that the channel is writable, the relay denies the read or
refuses the event, or `active()` returns false. `dismiss` removes a message
that is still waiting, and it is never published after that; pass the
message's `recovery` when it has one. Once the checks pass, the message is
published once and follows the outbox like any send.

The event keeps the time it was queued, and a relay refuses an event older
than 15 minutes. A message that waits that long becomes `failed` without being
published; queue a new one if it still matters. After a reload the entry is
restored like any unconfirmed send and does not publish by itself; `retry`
makes it wait again, inside the same 15 minutes. A restored entry that
reaches the limit stays unconfirmed, because its earlier attempt may have
arrived; after the limit, `retry` is an ordinary send. Older hosts omit
`sendWaiting`.

Check `outbox.turnFolderFallback === true` before passing a fourth argument
to `sendWaiting` for a one-off owner message whose conversation may have lost
its assigned folder:

```ts
const { outbox } = ctx.relay.snapshot().session;
if (outbox?.turnFolderFallback === true && outbox.sendWaiting) {
  const id = outbox.sendWaiting(input, recovery, active, {
    missingFolderFallback: { agent, conversation: { channelId, root } },
  });
}
```

Pass the exact local agent membership key and the harness's conversation.
Omit `root` for a session that works in the whole channel. The message must
be from the agent's owner, name the agent in its recipients and have access
to the channel. The host checks those rules on local admission and applies
the ordinary publication and runner checks. The option follows the message
ID through device-local outbox retry and turn resume. Use a new opted-in send
for a new message ID. Other devices and older hosts use ordinary execution.

With an existing assigned folder, Codex uses the usual conversation session.
Only confirmed absence lets the opted-in message start a fresh Codex session
in the agent's verified workspace. The original folder assignment and session
stay available. An opted-in message starts its own turn, so the workspace
choice cannot apply to a message that steers it. For example, an incident
plugin can collect evidence after a checkout expires.

Read `errorCode` on the message's local work row for path-free startup
failures. `assigned-folder-unavailable` means the host could not verify the
assigned folder. `fallback-workspace-unavailable` means it could not verify
the agent workspace. `folder-fallback-target-changed` means admission selected
a different session. `fallback-session-unavailable` means the opted-in turn
could not start. When the marker is absent, leave actions that require this
option pending or show the operator how to restore the assigned folder.

### Customize a thread-title gutter mark

On hosts with `ctx.conversation.registerGutterMark`, a plugin can supply a kind
badge and a destination for a thread-title message.
Feature-detect the method for older hosts:

```tsx
ctx.conversation.registerGutterMark?.({
  id: "incident",
  title: "Incident",
  matches: (message) => isIncidentReport(message),
  badge: IncidentIcon,
  open: (message) => openIncident(message),
});
```

Among active matching contributions, the lowest contribution key
(`pluginId/id`) wins, regardless of activation order. The viewer must choose
**Gutter marks** in the channel menu; contributions do not make other messages eligible.
Single marks, each hover row and the message's thread-title line (in the
expanded tray and in the Rows presentation) show the kind badge. A plain click or Enter
on any mark, single or not, expands it. `open` runs when the viewer clicks a
hover row, clicks a title line in the expanded tray, or Command/Control-clicks
a single mark. Return `true` after opening the destination. Other results, or
a thrown error, open the host thread. Reply and the reply count always open
the host thread. Without a matching contribution, the host uses its thread
badge and thread destination.

Ship your own artwork for `badge`, such as an inline `svg` drawn in
`currentColor` at `1em`, as you do for other icons. The host doesn't supply
badge icons. `ctx.conversation.ui.SubtaskIcon` is deprecated: it remains only
so plugins that already use it keep their badge, and may be absent.

### Route a message link to your page

A versioned page route can define `route.resolveMessageLink(link, signal)`.
Buzz offers an activated message link after it confirms live channel access and
verifies the message and its thread root. `link` contains `scope`, `channelId`,
`messageId`, and `threadRootId`. Both message IDs match for a top-level message.

A route that also sets `offerThreadOpens: true` is offered the threads the
person chooses to open, in the same way: a message's replies or reply count in
Channels (not its Reply action), the channel activity card, Activity and its
preview, a notification, and a search result. `offerThreadOpens` must be a
boolean and requires `resolveMessageLink`. Without it, a page gets only
activated links, and those threads open in Buzz at once.
A thread is offered before Buzz draws its sheet or tab, and Activity offers
its row before opening the row's tab, from the message and root it already
holds, so a claimed thread opens straight to your page. A reply whose root
Activity can't find opens in its tab without an offer. A thread your page
opens inside its own conversation workspace is never offered, so it opens
there.

Return JSON params for your own page, or `undefined` to decline. Buzz keeps the
link's scope and checks the params with `route.validate`. Active pages get offers
in contribution-key order, with a shared budget of up to 250 ms. Honor the
`AbortSignal` when the visit, reader, session, or page registration changes,
when the person acts again, or when the budget ends. If that act chooses
nothing else, Activity opens its row at once. Your page still checks access to
its own data.

If no resolver supplies a valid route in time, Channels opens the message or
its thread, and Activity opens its tab. The original link address and history
visit stay the same. Back and Forward recheck
access and resolve the link again. Settings resumes an ordinary Channels visit.
If Settings covered a contributed page, Buzz rechecks the link and preserves the
page's local state when the same page and route return.

## Quiet agent conversations

A plugin whose conversations are mostly agent output, such as a run channel
or a review thread, can name them so agents' messages there ask for no
attention. `ctx.reflect.get("unread")?.quietAgentConversations(contribution)` registers a
list and returns a remover; disabling the plugin removes it too.

- `conversations({ viewer, communityOrigin })` returns `{ channelId,
  rootId? }` items: a whole channel, or one thread (its root, replies and
  subthreads). The host asks once per relay session and again after
  `subscribe(listener)` calls the listener. The host ignores DMs: agents'
  messages in a DM always count, even when a list names it.
- In those conversations, a message written by an agent doesn't count as
  unread, doesn't show in Activity, doesn't move the channel up in Recent
  and doesn't notify. People's messages there count and notify as usual,
  and every row still draws normally.
- The host decides who is an agent: a sender whose profile says so, or the
  viewer relaying a message their verified agent wrote (a `relayed-from`
  tag). An unknown sender counts as a person.
- `mentionsOfMe()` returns `"quiet"` (default) or `"count"`. With `"count"`,
  an agent's mention of the viewer still counts as a mention, and its alert
  still passes **Messages from your agents**. When lists overlap, `"count"`
  wins.
- While mentions stay quiet, the viewer's own agents can't mention the viewer
  there: `send` and `edit` refuse and post nothing. `mentionRefusalHint`
  (plain text) is added to that refusal, for example to name the setting
  that makes such mentions count.
- A message classified as quiet stays quiet after its conversation leaves
  the list, and a mention that counted keeps counting. **Mark unread** still
  works on it. The host remembers this per relay session for the messages it
  still holds: after a restart, or once it drops an old message, an unlisted
  conversation's messages count like anyone's.

Read `unread` with `ctx.reflect.get`, not `inject`. Older hosts don't provide
it, and agents' messages there count like anyone's.

## Speech providers

The host owns speech to text end to end: the microphone, a WebRTC peer
connection with one audio track and an `oai-events` data channel, the
transcript, pauses and the end of a listen. A provider only answers the call.
`ctx.speech.registerProvider({ id, label, description, status, subscribe,
connect, Settings? })` adds it to Settings > Speech to text, and the user
chooses it there. Builderlab is the default; audio never goes to a provider
the user didn't choose.

`connect({ offer, community?, maxSeconds?, delay?, timeoutMs }, { signal })`
gets the host's SDP offer and resolves with `{ outcome: "answered", sdp,
maxSeconds? }`, an OpenAI Realtime transcription session's SDP answer, or
`{ outcome: "failed", reason }`. The session must send Realtime transcription
events (`…delta`, `…completed`, `input_audio_buffer.committed`) and leave turn
detection off: the host commits the audio at each pause and at the end. Use
`delay` as the session's transcription delay if the model has one; otherwise
ignore it. `status()` reports `ready`, `checking`, `unconfirmed` or
`needs-setup`, and `Settings` is its sign-in or setup UI.

## Add custom emoji without replacing an entry

After the user confirms the name and image, check
`session.emoji.addSupportsNoReplace === true` before calling
`session.emoji.add(name, uploadedUrl, { replace: false })`. Older hosts omit
the capability marker. Keep the add action unavailable on those hosts when
replacement would be unsafe.

The call uses the normal custom emoji upload and write permissions. It returns
the normalized shortcode after the host receives publication acknowledgment.
If the viewer's latest known set already contains that name, the call rejects
with `code: "emoji_name_taken"` before signing. Other write errors can leave the
outcome unconfirmed. Check the catalog before offering a retry.

This guard applies to the viewer's own set in the current session. Checks for
built-in and other members' names are advisory. Concurrent writers in other
sessions or devices can still race. The ordinary two-argument `add` retains
its existing replacement behavior.

## Create a channel from a section or template

Check `session.channelCreation.supportsSectionAndTemplate === true` before
passing `section` or `template` to `session.channelCreation.create(input)`.
Older hosts omit the marker and would ignore both fields.

- `section` is a sidebar section's id or name, from
  `session.sidebarPreferences`. The channel is filed there.
- `template` is a channel template's id or name, from
  `session.channelCreation.templates()`, which lists `{ id, name }` as a frozen snapshot; `session.channelCreation.subscribeTemplates(listener)` calls back when it changes.
- A section alone applies its default template, as New channel does in that
  section. A template alone applies that template outside any section. Both
  file the channel in the section with the chosen template.

Ids match first, then trimmed names, ignoring case. Don't pass `setup` with
either field. Identical concurrent calls share one create. Before anything is
written, `create` rejects with `code` `section_not_found`,
`section_ambiguous`, `template_not_found` or `template_ambiguous`. A rejection
without a code, such as sections that couldn't load, may succeed on retry.
Visibility and lifetime (`ttlSeconds`) apply as usual.

## Migration writes

Check `ctx.relay.snapshot().session.supportsMigrationWrites === true` before
starting an import that needs migration labels. Older hosts omit this property.
The property confirms that the host signs the label. Relay support for throttling
depends on the connected community.

Pass `migration: "example-import"` in `session.channelCreation.create(input)`
and in `session.memberAdditions.add(channelId, pubkey, options)`. The host signs
`["migration", source]` on channel creation (kind 9007) and membership additions
(kind 9000). The source must be a nonempty string. The tag classifies workload.
The normal access checks still apply.

The host batches membership additions by source. A migration batch that fails
delivery stops and reports the error. If a successful batch only adds some of
its members, the host keeps the source on individual additions for the rest.
Both calls report relay migration throttling with an error that starts with
`rate-limited:`. Pause the import before issuing another write when you see it.

## Host access (`manifest.host`)

Declare in `manifest.json` the commands, processes, network origins and files your plugin uses, then add `"host"` to `inject`. The host's own APIs only do what's declared, so this is how they get wired up. It isn't a security boundary: plugin code runs in the app and can reach past it.

```json
{
  "id": "example.status",
  "name": "Status",
  "apiVersion": 1,
  "host": {
    "commands": [{ "id": "status", "program": "git", "args": ["status", "--short"] }],
    "networkOrigins": ["https://api.example.com"],
    "processes": [{ "id": "agent", "program": "example-agent" }],
    "files": true
  }
}
```

- `await ctx.host.runCommand("status", input?)` runs a declared command with no shell and a 5 s deadline. It returns stdout, or `null` on failure. The command's environment has `BUZZ_PLUGIN_ID`, the calling plugin's manifest id. It names a well-behaved plugin, not proof: an unsandboxed plugin can call the host command with another plugin's id.
- `await ctx.host.request({ url, method?, headers?, body? })` calls a declared HTTPS origin and returns `{ status, headers, body }`. Plain `fetch` to other origins is blocked, so use this.
- `await ctx.host.writeClipboardText?.(text)` copies plain text the way Buzz does. It needs no grant; check it exists.
- `ctx.host.spawn?.(id, { args?, onStdout? })` starts a declared process (desktop only).
- `files: true` enables `ctx.host.readFile` and `ctx.host.resolveDirectory`.
- `webhookGateway: true` enables `ctx.host.webhookGateway` (desktop only). `relay` is one of the user's communities, by its `wss://` or `https://` origin; `ctx.host` refuses any other before a request, but the native command doesn't, so an unsandboxed plugin can reach the gateway another relay names. The host discovers the community’s gateway with `discover(relay)` and signs calls as the user. `createIntegration(relay, body)` returns the gateway-assigned ID and delivery URL. `putIntegration(relay, integrationId, body)` updates an existing webhook's settings. `putIntegrationSecret(relay, integrationId, body)` sets or rotates its provider signing secret, with the gateway's `operation_id`, next `revision` and `secret`. `listIntegrations(relay, after?)` lists the user’s webhooks. `deleteIntegration(relay, integrationId)` deletes one. Each call rejects on a non-2xx answer, a 2xx that isn't a JSON object, a redirect, a sign-in or proxy page, or a local failure. A rejection carries `status`, the gateway's error `code` and, for a `stale_revision` conflict, the gateway's `current` revision. A write was refused only when `status` is a 4xx and `code` is set. Any other rejection, with or without a `status`, may have been applied, so retry it with the same `operation_id` and revision. A delete has no `operation_id` and a repeat delete returns 404, so after an uncertain delete, a 404 or the webhook's absence from `listIntegrations` means it's gone. The grant names a well-behaved plugin, not proof: an unsandboxed plugin can call the host command with another plugin's id.
- `agentInstructionReads: true` enables `ctx.agents.instructionBlocks` and `subscribeInstructions` (see [Read an agent's instruction blocks](#read-an-agents-instruction-blocks)). The blocks hold the agent's `core` memory, the owner's Canvas and other plugins' instructions, so the install review lists the grant. Without it both refuse.

`host.secrets` declares credential slots, each with an `id`, a `label` and the request policy it's for. Your plugin asks the user to enter a value in Buzz's own form, and users can also save one in your plugin's details in Settings; your plugin never receives or sets one. Buzz adds a saved value to the requests that name its slot:

```json
"host": {
  "networkOrigins": ["https://api.example.com"],
  "secrets": [{
    "id": "api", "label": "API key", "origins": ["https://api.example.com"],
    "header": "Authorization", "scheme": "Bearer",
    "methods": ["GET", "POST"], "pathPrefixes": ["/v1/"],
    "requestHeaders": ["x-example-version"]
  }]
}
```

```ts
const items = await ctx.host.request({ url: "https://api.example.com/v1/items", secretSlot: "api" });
```

- The request must match the slot exactly: origin, method and directory, written plainly. Dot segments, doubled slashes, encoded separators, semicolons in the path (plain or encoded), path bytes that aren't UTF-8, fullwidth and other look-alike punctuation, and fragments are refused. Buzz checks the URL as written; it can't know how a server rewrites paths.
- It can set `Accept`, `Accept-Language`, `Content-Type`, `If-Match`, `If-None-Match`, `If-Modified-Since` and `If-Unmodified-Since`, plus the headers the slot lists in `requestHeaders`, in lowercase, up to 16. Any other header is refused. A slot can't list the credential headers, `Host`, `Cookie`, `Range`, `If-Range`, `Accept-Encoding`, connection headers, or headers a server or proxy may read as another method, path or client: `X-HTTP-Method-Override`, `X-Method-Override`, `X-Original-*`, `X-Rewrite-*`, `Forwarded`, `X-Forwarded-*`, `Via` and `X-Real-IP`. Changing the list is a policy change, so saved values are forgotten.
- Buzz sends it once: no redirects, retries or request without the credential. `requestOnce` works the same way, with its usual POST and `callId`.
- Only uncompressed UTF-8 text responses up to 16 MiB come back (`text/*`, JSON, XML or form data, declaring no charset, UTF-8 or US-ASCII). Buzz removes `Set-Cookie` and credential headers and replaces echoes of the value with `[REDACTED]`: the value itself, percent- or JSON-escaped or as HTML character references, and its base64, alone, inside a longer encoded text such as `user:<value>`, or line-wrapped. Inside a longer text, up to two of the value's bytes at each end stay encoded. It doesn't recognize double escaping, case changes or any other encoding. Other answers are discarded. This is a finite check for a server you trust, not a way to hide the value from it.
- A value is 16 to 512 visible ASCII characters. The response shows where a value was replaced, so a server that echoes text back lets a plugin confirm a guess. Ask users for long random keys, never a short or guessable one.
- A request already sent keeps the value it was sent with, and Buzz replaces that value's echoes, even if the saved value changes meanwhile. Any plugin change before its answer comes back discards the answer.
- An error ending in "outcome unknown" means the request may have reached the server. Don't send it again unless repeating it is safe. For `requestOnce`, a refusal before dispatch leaves a fresh call ID usable. After dispatch that ID stays spent even if the credential is cleared.

On desktop, `ctx.host.secrets` offers:

- `await ctx.host.secrets.status(slot)` returns `"saved"`, `"missing"` or `"unreadable"` for one of your declared slots. `"saved"` means stored, not that it works. A failure rejects; it never reports `"missing"`.
- `ctx.host.secrets.entryButton(slot, { label, disabled?, onResult })` returns a host button to render, such as **Connect**. Only the user's own click, Enter or Space on it opens Buzz's form for that slot, one at a time; a held key never opens another. Making or rendering it opens nothing. Once the form closes, `onResult` gets `{ outcome: "saved" }`, `{ outcome: "cancelled" }` or `{ outcome: "error", error }`, once, while your plugin and that button still stand for the slot. `"saved"` means stored, not that the provider accepts it. An error is never a cancellation and may follow a save, so check `status` rather than assume either. The callback only reports: it can't open another form, and Buzz doesn't wait for what you start from it. Check what you need before rendering it, not after a click.
- `await ctx.host.secrets.clear(slot)` deletes that slot's saved value, for an explicit Disconnect. In this copy of Buzz it stops your plugin's pending credential requests. A request already sent finishes with "outcome unknown". It doesn't revoke anything at the provider.
- `await ctx.host.secrets.openSettings(slot)` opens your plugin's details at that slot. The user chooses whether to set it. Offer it for recovery, such as an unreadable credential.

Older Buzz versions lack `entryButton` and `clear`, so check for them, and offer Settings instead:

```ts
const secrets = ctx.host.secrets;
const ui = ctx.reflect.get("ui");
return typeof secrets?.entryButton === "function"
  ? secrets.entryButton("api", {
      label: "Connect",
      disabled: connecting,
      onResult(result) {
        if (result.outcome === "saved") void connect().catch(showError);
        else if (result.outcome === "error") showError(result.error);
      },
    })
  : React.createElement(
      ui?.Button ?? "button",
      { onClick: () => void secrets?.openSettings("api").catch(showError) },
      "Open Settings",
    );
```

Settings never reports a result: the user may or may not set it there.

All of them refuse an undeclared slot and work only while your plugin is running. Other plugins run in the same window, so this keeps honest plugins apart; it doesn't hide which slots exist. Buzz's native commands aren't limited this way: plugin code that calls them directly can check, open, clear or reset any plugin's credentials and make requests with them inside their slots' policies. Those commands never return or accept a value, but on Windows and Linux a plugin that starts a process can read saved values straight from the OS credential store, as any program running as the user can; on macOS the Keychain asks the user first.

Other grants (`mcp`, `managedFiles`, `publicImages`, `publicPages`, `agentHooks`, `agentPromptSections`, `deviceSettingWrites`) are in the types. A host that doesn't know a `host` field refuses the whole manifest.

## Inline embeds on desktop

macOS builds allow plugins to frame the Buzz Pages relay at `https://block.github.io/buzz/embed/` ([source](https://github.com/block/buzz/blob/pages/embed/index.html)). The default development window loads from `http://localhost:1430`, which is outside the relay's accepted parent origins, so the relay replies `refused` there. Windows and Linux keep their existing frame policy (no `frame-src` allowlist, so `default-src 'self'` applies): WebView2 adds the app's initialization scripts to subframes on Windows, and the `webkit2gtk` bindings do not expose the target frame to distinguish subframes from page navigations on Linux. Keep the original destination available as a link on every platform.

Set the outer `<iframe>`'s `sandbox` to `allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox`, its `allow` to `autoplay; encrypted-media; picture-in-picture; fullscreen`, and enable `allowfullscreen`. The relay applies the same `sandbox`, `allow`, and `allowfullscreen` attributes to the inner provider frame (no `allow-top-navigation` on either frame) and sets `referrerpolicy="strict-origin-when-cross-origin"`.

1. Install a `message` listener on `window` before loading the relay. Accept messages only when `event.source === iframe.contentWindow` and `event.origin === "https://block.github.io"`.
2. On `{ type: "buzz-embed:ready" }`, post `{ type: "buzz-embed:mount", src }` to `iframe.contentWindow` with target origin `"https://block.github.io"`. The relay accepts one mount per load from its direct parent at `tauri://localhost`, `http://tauri.localhost`, or `https://tauri.localhost`.
3. Supply an absolute HTTPS `src` on a different origin from `https://block.github.io`. The relay frames only the origins in its allowlist (currently `https://www.youtube-nocookie.com`); adding a new provider origin requires a reviewed PR to `block/buzz` updating both the allowlist and `frame-src` in `embed/index.html`. It also rejects embedded credentials, `localhost` and `*.localhost` names, trailing-dot hosts, `127.x` addresses, `0.0.0.0`, and IPv6 literals, and inserts `<meta http-equiv="Content-Security-Policy" content="frame-src <origin>">` before adding the child frame so later navigations and redirects stay on that origin.
4. The relay sends `{ type: "buzz-embed:mounted" }` after inserting the child frame, or `{ type: "buzz-embed:refused" }` if it rejects the mount.

Handle failures as follows:

- **CSP refusal or rejected mount:** remove the iframe and restore the preview. For `securitypolicyviolation`, require `disposition === "enforce"`, `effectiveDirective === "frame-src"`, and a blocked URI and policy identifying a block of the relay. Open the original link once for a pending attempt, and retire the attempt when it mounts or ends (including when the reader opens the link manually).
- **Missing or unreachable relay page:** `buzz-embed:ready` never arrives and the handshake stays unanswered; keep a preview visible until `buzz-embed:mounted`.
- **Failure after `mounted`:** the relay confirms insertion only and sends no further load status (a provider may show its own error, or a network failure or blocked cross-origin redirect can leave the frame empty), so keep the original link usable.

## UI

- The host supplies the shell, navigation, error boundaries, and the outer surface of panels and Settings. Don't add your own page frame, overlays, global styles or theme. Panels sit in a host card, so render only the body. Pages own their padding and scrolling.
- A link panel can appear in a tab or inline over a conversation. Use the
  plugin or tool name as the registered panel `title`, and keep the item's
  title and actions in the body. When the panel opens as an inline sheet, Buzz
  supplies **Move to side panel** and **Close** in the header.
- Use the `ui` controls for buttons, fields, search, choices, menus, tabs, sections, settings rows, dialogs, confirmations, popovers, hints and empty or loading states. Use `className="ui-card"` for a card, `var(--space-panel-inset)` and `var(--space-2)` for spacing, and inline styles for layout. Plain `h1`–`h3`, `p` and `button` get host styling.
- Use host color tokens (`var(--...)`) so light and dark themes both work. Rely only on the `core` roles in `src/shared/design-system/tokens/registry.ts`; other custom properties, classes and `data-*` attributes are internal.
- Avoid fixed widths; pages can be narrow.
- A page's `badge` can opt its sidebar label into the unread-channel weight by
  rendering `data-navigation-unread="true"` on an element. Remove the marker,
  set it to `"false"`, or render nothing when read to restore the normal weight.
  A count alone does not imply unread state. This changes only the sidebar
  label's weight, not selected-row colors or badges on other surfaces.
- The legacy `buzz.relay-notes/notes` page uses the host's Notes icon even when installed as an external plugin.
- A canonical plugin page link can open beside a conversation if the named
  plugin registers a matching panel with `addressable: true`. Links fall back
  to the plugin page if the panel does not qualify.
- A registered panel can set `linkMenu: { label, icon? }` to add an
  action below the standard link actions when a web link in a draft or sent
  message resolves to that panel. Use a plain-text label of up to 120 characters.
- Call `ctx.panels.useTabTitle(label, icon?, actions?)` inside a panel to set
  its tab title. Optional `{ label, run }` actions appear in its context menu
  while the panel is mounted. Keep the actions array stable across renders.
- For `ctx.agents.ui.Transcript`, set `endedAt` on a finished turn, or supply `outcome` if its end time is unknown. Use `at: 0` for an unknown item timestamp. Omit `completedAt` when a tool's start time is unknown.

### Menu items

Check `ui.menuItemKinds === true` before passing an item with a `kind` or a
`description` to `ui.Menu`. Older hosts show every item with a `label` as a
plain action and drop the rest. An item without a `kind` is an action.

| `kind` | Fields | Notes |
| --- | --- | --- |
| `"checkbox"` | `label`, `checked`, `onCheckedChange`, `description?`, `disabled?` | An independent toggle with a check mark |
| `"radio"` | `label?` or `aria-label`, `value`, `onValueChange`, `options` (`value`, `label`, `description?`, `disabled?`) | One choice; `label` is a heading over the options |
| `"group"` | `label`, `items` | A heading over related items |
| `"submenu"` | `label`, `items`, `disabled?` | Opens beside the row by pointer, Enter or the right arrow; the left arrow closes it |
| `"separator"` | none | A line between groups |
| `"note"` | `text` | Short supporting text, not an item |

Choosing a checkbox or radio option leaves the menu open so the check mark
moves; choosing an action closes it. Keep labels unique among their siblings
and submenus to one level.

```js
items: [
  { kind: "submenu", label: "View", items: [
    { kind: "radio", label: "Sort", value: order, onValueChange: setOrder,
      options: [{ value: "newest", label: "Newest first" }, { value: "name", label: "By name" }] },
    { kind: "separator" },
    { kind: "checkbox", label: "Show second line", checked, onCheckedChange: setChecked },
    { kind: "note", text: "Applies to every list." },
  ] },
]
```

## Messages below a pinned heading

A page that renders `conversation.ui.Message` below its own sticky heading can
pass `actionHeaderRef?: React.RefObject<HTMLElement | null>` to each message in
that group. Point it at the heading element in the same scroll container. The
host keeps floating message actions below the heading's current bottom edge,
including when it resizes, is replaced, or is pushed away by the next group.
The caller owns the heading's layout and ref; the host owns action placement,
focus and menus. For example, a grouped search reader can reserve its filter
heading, and a message review page can reserve its section controls.

Check `ctx.conversation.ui.Message.supportsActionHeaderRef === true` before
relying on host-managed action bounds. Older hosts omit
`supportsActionHeaderRef`, ignore `actionHeaderRef`, and retain their existing
floating-action placement, so a grouped reader should keep its fallback on
hosts without the marker. Omitted, null and detached refs use the normal action
bounds. Wheel input over floating actions follows their nearest scroll
container, independently of this prop.

## Message cards

A link preview renderer that sets `rail: true` opts its cards into the
message's preview rail, the way strict mode works. The host then draws every
card in the same small slot, 58px tall at the default text size and growing
with it, 24rem wide or narrower when the column is, clips anything past it,
and passes `size: "small"`. In a sent message, a `ui.SmallCard` alone in its
row widens to fit its text, up to 40rem, so its width can change as the text
loads; its height doesn't. A small card that draws itself keeps the slot's
width, and drafts in the composer keep it too. Hosts that predate it ignore
`rail` and pass no `size`. Renderers without `rail` keep the size they draw for now. Once a renderer opts in:

1. **Fill the slot.** Use `width: 100%` and `height: 100%`; don't set your
   own width or maximum width.
2. **Be the final size on the first frame.** The loading state has the same
   size and lines as the loaded card; reserve the image's box.
3. **Use the small template:** an optional 40px leading tile, a one-line
   title, one caption line, at most one status pill and at most one trailing
   action.
   Long text ends in an ellipsis.
4. **Never change size on interaction.** Forms, comments, confirm steps,
   pickers, charts, diffs and **Show more** go in your panel.
5. **Open your panel.** Register one with `ctx.panels.register` for your
   links; a click on the card opens it through `open()` or `opener`.
6. **One primary action,** usually **Review**, **Open** or **Join**. Anything
   that writes confirms in the panel.
7. **Report what you have** with `report("loading" | "found" | "empty")`.
8. **Leave room for remove.** When `dismiss` is present, the top-right
   28 × 28 corner holds the remove control.

A message's files and audio clips sit in the same rail, ahead of its link
cards. An attachment renderer for them can set `rail: true` too: the host
gives its card the slot and passes `size: "small"` there, and the rules above
apply. Photos and videos stay out of the rail, above it. Like `SmallCard`,
this needs Buzz 1.0.16, so set `"minBuzzVersion": "1.0.16"`.

A renderer that draws the host's `FileCard` and passes `onPreview` can add one
button before Download with `action`, such as Copy for a text file or Show
files for an archive. The host draws it like Download, and both show on hover
or keyboard focus. `label` is the button's name and tooltip. For a copy, pass
`copy` returning the text, and the host writes it and confirms it as every
copy button does. Otherwise pass `onClick`:

```tsx
<FileCard {...props} action={{ label: "Copy text", icon: <CopyIcon />, copy: () => text }} />
<FileCard {...props} action={{ label: "Show files", icon: <FolderIcon />, onClick: showFiles }} />
```

Check `FileCard.supportsAction` first; a host without it ignores `action`, so
leave whatever it would replace in your panel.

`ctx.conversation.ui.SmallCard` follows all of these, so drawing it is the
simplest way to opt in. Pass it `url`, `open` and `dismiss` from your props,
then `title`, and optionally `caption`, `image` or `icon` for the tile,
`status` with `statusTone`, and `action`. Its look may change; its props
won't. Buzz 1.0.16 is the first release with it, so set
`"minBuzzVersion": "1.0.16"` in your manifest and draw only the rail card. An
older Buzz keeps the version of your plugin it already has, so it never draws
a half-migrated card:

```tsx
const { SmallCard } = ctx.conversation.ui;
ctx.conversation.registerLinkPreview({
  id: "issues",
  title: "Issues",
  matches: (url) => url.startsWith("https://tracker.example.com/issues/"),
  rail: true,
  component: ({ url, open, dismiss }) => (
    <SmallCard
      url={url}
      open={open}
      dismiss={dismiss}
      title="Upload retries twice"
      caption="tracker.example.com · #42"
      status="Open"
    />
  ),
});
```

Leave out both `image` and `icon` when the card has no picture or mark worth
showing, and the text takes the full width. Decide that by the kind of card,
not by what has loaded: when an `image` may come, pass `icon` from the first
frame, or the text shifts over when the image arrives.

`statusTone` colours the pill: `danger` for a failure the viewer should
notice, `success` for a finished good state, `warning` for one that needs
attention, and `neutral`, the default, for everything else, including a state
in progress such as "Running". `ui.Badge` takes the same tones. An older Buzz
draws them neutral.

### Card sizes

A rail renderer can also draw a link's card large, such as a video, a design
frame or a chart, by adding `sizes(url)`. It returns what the card can draw:
`small: true` for the small slot, `large: { aspect }` for a large slot 15rem
tall and as wide as `aspect`, its width over its height held between 0.6 and
2 and narrowed to the column, and `prefer`, a hint that defaults to
`"small"`. `undefined` means small only. The host calls it only for links
this renderer claimed, where `matches` returned true and it won on `order`,
once per link before the card renders, so it must be synchronous and
side-effect free; the card is its final size on the first frame.
In a sent message, a large card alone in its row grows to 40rem wide, or the
row's width if that is less, at the same height, so fill the slot rather than
assuming `aspect`: crop an image to it, with `object-fit: cover`, rather than
adding bars. A draft's large card in the composer keeps its `aspect` width.

A card draws large when it can only be large or prefers large, and small
otherwise, whatever the cards beside it draw. Large cards get a rail of their
own, so a small card never sits beside a large one: in a message it follows
the photos and the small rail, and in the composer it sits above the draft's
other attachments. The host passes
`size` only as one the card declared and ignores keys it doesn't know, so a
later size or hint won't change what your renderer gets. A card that can only
be large, on a surface that can't fit large, gets the host's own small link
card instead. A large card draws its own remove control, like `SmallCard`,
so rule 8 applies to it too. Like the rail, `sizes` needs Buzz 1.0.16, so set
`"minBuzzVersion": "1.0.16"`.

Prefer small unless the card is the thing itself, such as a video. The card
below keeps the small slot today, but `prefer` is only a hint, so it draws
both sizes well.

```tsx
const { SmallCard } = ctx.conversation.ui;
ctx.conversation.registerLinkPreview({
  id: "frames",
  title: "Frames",
  matches: (url) => url.startsWith("https://frames.example.com/"),
  rail: true,
  sizes: () => ({ small: true, large: { aspect: 16 / 9 }, prefer: "small" }),
  component: ({ url, open, dismiss, size }) =>
    size === "large" ? (
      <FramePicture url={url} open={open} dismiss={dismiss} />
    ) : (
      <SmallCard
        url={url}
        open={open}
        dismiss={dismiss}
        title="Launch frame"
        caption="frames.example.com"
      />
    ),
});
```

An attachment renderer with `rail: true` can add `sizes(attachment)` by the
same rules, for a file whose card is the thing itself, such as a document
worth reading in place. It has only what the message says about the file,
its URL, name, type and size, since its content hasn't loaded. A large file
card goes in the message's large rail, ahead of its large link cards. The
composer's row has no large slot: a draft's card that can be small draws
small there, and one that can only be large is replaced by the host's
fallback. A host that honours `sizes` sets `conversation.attachmentSizes`.
An older one ignores it and passes `size: "small"`, so return `small: true`
as well, or register only on hosts with the marker.

## Sidebar cards

A card appears in a community's sidebar. Buzz draws its frame: title, icon,
header `actions`, collapse, dragging it into place, and a Retry when the body
throws. Your `component` draws only the body. Check that `registerCard` exists
first; older hosts have only `register`.

The body gets `target`, what the sidebar has open; `open(destination)`, which
opens it and reports a failure in the card's header; `active()`; and `Row`,
Buzz's own sidebar row (`label`, `icon?`, `subtitle?`, `trailing?`,
`destination`, or `conversation`). Use `Row` for anything that opens
somewhere, so it looks, selects and accepts dragged files like every other
row. Draw anything else your own way with host tokens. A card is as tall as
its body up to a limit, and a taller body scrolls inside the card.

Check `sidebarSections.conversationRows === true` before passing
`conversation` or `subtitle` to `Row`. With `conversation: { channelId,
threadRootId?, open?, actions?, claim? }`, Buzz draws the conversation using
the same host row primitives as its own sidebar sections: native channel, DM or
Solo icon and avatar, presence, live title (including Solo inline rename), muted
`subtitle` preview line, unread, mention and working-agent indicators, hover
activity popover, and the native context and overflow row menu (including
other plugins' `sidebarRows.menuItems`, without running `sidebarRows.render`).
`trailing` text and native indicators appear in the trailing slot at rest and
swap for revealed hover or focus `actions` (each an icon button that either
runs `onSelect` or opens a dropdown `menu`) beside the native overflow menu.
A whole-channel row may set `open: { threadRootId?, messageId? }` to open a
specific thread or message within `channelId` on click; the row still stays
selected whenever `channelId` is open, and its menu includes an **Open
channel** entry for the channel top level. Setting `threadRootId` on
`conversation` makes the row represent that single thread instead of the whole
channel, with its own sidebar row ID and thread-scoped selection. Older hosts
lack `conversationRows` and accept only `{ label, icon?, trailing?,
destination }`.

Check `sidebarSections.conversationClaiming === true` before relying on
`claim: true` in `conversation`. When a whole-channel row sets `claim: true`
inside an open, visible card, Buzz omits `channelId` from non-Favorites
built-in sections (Channels, Direct messages, Solo chats, and custom
workspaces) before applying section filters, row caps, and empty states.
Favorites (Starred) is never suppressed, thread-only rows (`threadRootId` set)
do not claim, and multiple claiming cards share union semantics without hiding
one another's rows. Claims follow mounted rows automatically, so collapsing or
hiding the card, hitting the card's error fallback, or disabling the plugin
immediately restores the conversation in its home section. When a single row
drops its claim outside collapse, error, or plugin removal, Buzz holds that
returning row visible in its home section past active filters and caps until
focus or navigation moves elsewhere. Older hosts lack `conversationClaiming`
and ignore `claim`.

Check `sidebarSections.cardLifecycle === true` before relying on `state` or
`collapsible: false` in `registerCard`. `state: { snapshot(), subscribe(fn) }`
reports `{ hidden?, metadata? }`: while `hidden` is true, Buzz omits the card
from the visible sidebar while preserving its saved drag order among sibling
cards, and `metadata` renders quiet text (such as a count) in the header's
trailing slot at rest. `collapsible: false` keeps a titled card permanently
expanded with no disclosure chevron and overrides any persisted collapse
state. Older hosts lack `cardLifecycle`, keep the card visible and
collapsible, and ignore `state` and `collapsible`.

When `sidebarSections.cardMenuActions === true`, the body also gets
`setMenuActions(actions)`. Each action describes an item (`id`, `label`,
`onSelect`), and Buzz draws it as one of its own items in the card header's
More actions menu, in list order, after Move up and Move down; the menu shows
even on a card that can't move. Ids start with a lowercase letter or digit,
then use lowercase letters, digits, `.`, `_` and `-`, and must be unique. An
open menu shows each new list at once. Call it from an effect, and clear the
items with `[]` in that effect's cleanup so they leave with the component
that set them:

```tsx
useEffect(() => {
  setMenuActions?.([
    { id: "edit-filter", label: "Edit filter…", onSelect: () => setEditing(true) },
  ]);
  return () => setMenuActions?.([]);
}, [setMenuActions]);
```

`setMenuActions` keeps its identity for the body's lifetime, and setting
items doesn't render the body again, so an effect that passes fresh callbacks
on every render doesn't loop. While the body is suspended to Buzz's own
boundary its items are hidden. A body that wraps its loading parts in its own
`Suspense` should clear the items there, so a command never acts on content
that is no longer shown. Invalid items throw and fail the card into its
Retry frame, wherever the call comes from. Buzz closes the menu before
`onSelect` runs and reports a failure in the card's header. Use it for
card-level commands such as editing a filter or refreshing, and keep header
`actions` for the one or two you want a click away. A card without a header
gets no `setMenuActions`.

`header: false` draws no title row, so the body is the whole card. Such a
card can't be collapsed and takes no `actions`; its `title` still names it to
assistive technology and in the drag preview, and it is dragged by its body;
a press in a text field, select or editable text edits it instead. A
full-surface interactive or canvas widget that stops `pointerdown`
propagation should leave a drag zone where `pointerdown` still bubbles to the
host so the card can still be reordered. It has no menu, so the keyboard can
move its neighbours past it but not the card itself. An older host ignores
`header` and draws the title row.

`padding: false` removes the host's default frame padding so visual widgets
sit flush against the card's rounded edges. On a `header: false` card, the
body bleeds to all four sides and Buzz clips all four corners to the card's
radius; on a titled card, the native header keeps its standard padding and the
body bleeds to the left, right and bottom edges with its bottom corners
clipped. Buzz still owns corner clipping, the vertical height limit and
scroll, drag-to-reorder, and the padded titled Retry fallback when the body
throws. An older host ignores `padding` and draws default padding.

`register` is a shorthand for a card whose body lists `rows` with `Row`.

The optional `sidebarRows` service changes how the sidebar draws and orders
channel rows. Check `sidebarRows.sortModifiers === true` before relying on
`sortModifiers` in a `register({ version: 1, id, ... })` contribution. Each
modifier (`id`, `label`, `compare(a, b)`, `defaultEnabled?`) shows as a toggle
in each channel section's Sort menu beside Unreads first. Checked modifiers
stack stable passes on top of the section's main sort; `compare` returns 0 to
keep the order beneath. Older hosts omit the marker and show no toggles.

When `sidebarSections.soloRegionCards === true`, a plugin that registered a
non-composing Solo region with `soloNavigation.registerSource` can pass its
returned handle as `registerCard({ id, title, icon?, soloRegion })`. Buzz
renders that source's native Solo region body, header actions, workspace and
conversation controls, reveal, and recovery inside the movable card frame
instead of a separate Solo region section. The handle must belong to the same
plugin, its card `title` must match the source's title so reveal and recovery
name the same section, and `component`, `actions`, `header`, and `padding` are
omitted.

## Solo heading create actions

In a Solo region, check `ui.headerCreateAction === true` before passing
`headerCreateAction: { label, onActivate }` to `ui.Workspace` or
`ui.ChannelGroup`. The host draws a compact **+** button among the heading's
actions, with your `label` as its tooltip and "<label> in <name>" as its
accessible name, and adds the same item to the heading's **Actions** menu,
which keeps it reachable when the button has no room. Your plugin supplies
the wording, such as "New doc" or "Log call", and decides what the action
does. In a channel group the host offers the action only while the viewer can
write to the live, unarchived channel, and checks again before it calls
`onActivate`.

With `placement: "team-row"`, a channel group shows only the **+** button in
the Team row, and narrow rows hide it. The Team row's native menu has no item
for the action, so offer another way in, such as an item in your own content,
if the action must stay reachable there.

Older hosts lack the flag and take only `onNewTask()`, which they show as
"New task". Pass `onNewTask` there if you need the action on those hosts. It
is deprecated: newer hosts still accept it, but ignore it when
`headerCreateAction` is set.

## Solo workspace content labels

Check `ui.workspaceContentLabel === true` before passing `contentLabel` to
`ui.Workspace`. It is a short plural noun in lower case for what your content
holds, such as "docs". The host names the workspace's disclosure "Show docs in
<name>" or "Hide docs in <name>", and "Show docs and chats in <name>" when it
composes the workspace with its chats. Older hosts lack the flag and call the
content "tasks", and so does this host when `contentLabel` is missing; that
fallback is deprecated.

## Sidebar row menu items

Use `sidebarRows.register({ version: 1, id, menuItems })` to add actions to
the sidebar row and channel header `⋯` menus. Buzz calls `menuItems(row)` on
each render. Return actions with `id`, `label`, `icon` and `onSelect`.

Give related actions a `group` path (outermost first), such as
`[{ id: "example.export", label: "Export" }]` or
`[{ id: "example.export", label: "Export" }, { id: "formats", label: "Formats" }]`
for nested submenus of arbitrary depth. At each level, two or more actions
sharing a group (directly or in nested groups) form a submenu at the first
member’s position and use its label. Buzz uses the first descendant icon that
renders and omits the trigger if all icons fail. Buzz lists Mute first when
available, then contributions by key, preserving each array's order. Mute uses
`[{ id: "notifications", label: "Notifications" }]`.

Groups are keyed by parent path and shared across plugins at each level, so
the same ID under two different parents creates two separate submenus. Prefix
top-level IDs with your plugin ID unless you want to join another group. Use
the same ID format as actions and a nonblank label. A group with a single
action flattens into its enclosing menu, and items with an invalid group path
stay flat at the top level. Hosts with this feature set
`sidebarRows.menuGroups === true`. Older hosts ignore `group` and show every
action flat.

## Solo drafts

Check `draftContext === true` on the region handle before passing
`draft: { key?, context }` to `openDraft`. `context` is opaque JSON that the
host keeps in navigation history and, once the draft is sent, in this device's
start record: `started(binding, channelId)` returns it, and `draftHeader` and
`prepareStart` receive it. Keep secrets out of it. A `key` keeps the draft's
text apart from the workspace's own New chat draft. Older hosts omit the
marker and drop `draft`, so the draft opens as an ordinary New chat.

`SoloRegionSource.draftHeader(binding, input)` can label a native Solo draft.
It is a pure, optional callback. See [the region contract](../src/features/channel-navigation/solo-navigation-contract.ts)
for inputs and label bounds. Empty output keeps “New chat”; failed or invalid
output also shows a notice. Labels grant no destination or parent authority.
The full path is readable in Chat settings, including when the title is clipped.
Channel panels can use `panels.useTabTitle`.

## Open details messages

`ctx.conversation.registerDetailsPolicy({ id, title, opensByDefault })` opens
longer (details) messages in full where they first show, instead of their
brief with Show more. Conversation contributions are in the **Expect
breakage** tier (see [Plugins](plugins.md)), so this contract may change.

- `opensByDefault(message, { conversationKind, isLatest })` answers `true` to
  open the message. Any other answer leaves it to Buzz, and so does a throw,
  which Buzz logs once per policy. A policy can't collapse a message.
  `message` is a frozen copy.
- Any one policy that answers `true` opens it, whatever the order plugins
  activated in.
- Once opened, it stays open as newer messages arrive, also after the list
  scrolls it away and back. The reader's own Show more or Show less always
  wins. Disabling the plugin doesn't fold messages it already opened; they
  stay open until the reader folds them or the list unmounts them.
- `conversationKind` is `"solo"`, `"dm"` or `"channel"`. Buzz asks only once
  it knows the conversation's kind, so messages shown before then wait. `isLatest` is the last public message in the
  view, a channel's or a thread's (in a thread without replies, the root), not
  the latest details message.
- Buzz asks in channel timelines and threads, including DMs and Solo chats. It
  doesn't ask where a message shows outside a conversation, such as search
  results, activity, huddles or media review, so details messages there keep
  their brief.
- Buzz asks on each render until a policy opens the message, so answer at
  once.
- There is no plugin storage API. To let people turn your policy on or off,
  keep the choice in `localStorage` and offer it on a `settingsCards` card.

## Default composer recipient

`ctx.conversation.registerComposerDefault({ id, recipient, subscribe })` names
who a conversation's top-level composer starts addressed to, such as the agent
set up to answer in that channel. Conversation contributions are in the
**Expect breakage** tier (see [Plugins](plugins.md)), so this contract may
change.

- `recipient(channelId, session)` answers a pubkey, or `undefined` for none.
  Buzz tags it only once it is a member of that conversation with a known name.
  Buzz asks on render, so answer at once from local state, and call the
  `subscribe` listener whenever the answer may have changed.
- While the composer holds nothing the viewer typed, edited or attached, the
  default replaces the agents the viewer's latest top-level message notified.
  After a send that leaves the next message addressed to no one, Buzz tags it
  again. Until the viewer changes the draft, the tag follows later answers, and
  Buzz removes it when no default answers.
- A draft the viewer saved keeps its own recipients, including one whose tag
  they removed. Thread replies, edits and composers whose page passes its own
  `defaultMention` are unaffected.
- Buzz asks defaults in contribution-key order and uses the first answer it
  can tag. Any other answer, or a throw, passes to the next.
- Older hosts lack the method, so call it as `registerComposerDefault?.()`.

## Attention of hosted agents

A hosted agent type (one with `remote`) can offer its agents' Interests and
watches by adding `remote.attention`. Other plugins read them with
`ctx.agents.hostedAttention(agentKey)`; showing them is up to the plugin that
reads them.

- `read({ pubkey, community, signal })` answers `{ shown: false }` when the
  provider shows this owner nothing, such as when it denies the read. Otherwise
  it answers `{ shown: true, attention, skipped?, timers }`, keyed by slug as
  an agent here holds them. Buzz stops `signal` with the agent's community
  connection.
- `session()` names the current sign-in, or answers `undefined` while there is
  none; then Buzz offers no attention. Answer a new value after each sign-in,
  even as the same account. Leave it out if the provider has no sign-in. Call
  the `subscribe` listener whenever `session()` may answer differently.
- `hostedAttention(agentKey)` answers `undefined` unless the agent is hosted
  here, set up, and its provider offers attention. It returns `{ key, read }`.
  `key` stays the same while the session, the agent's type and its membership
  in the community stay the same. Cache what `read` answers by `key`, and drop
  anything cached under another key.
- Ask `hostedAttention` again for each read instead of keeping a handle. Once
  the handle is no longer current (the key would differ, the connection
  reconnected, or the provider registered again), `read` of an old handle
  rejects with an `AbortError` and calls the provider no more. Treat that as a
  dropped read, not a failure.
- A provider's `session()` that throws counts as no session.
- Older hosts ignore `remote.attention` and lack `hostedAttention`. Call it as
  `ctx.agents.hostedAttention?.(agentKey)` and treat a missing method as no
  attention.

## Embedded New chat

Pass the page's navigation visit and any initial workspace or agent to
`ctx.conversation.ui.NewChat`. Drafts are shared with Messages. On confirmation,
`onCreated` reports the chat ID and workspace chosen at Send. Wait for the chat
and any requested filing before opening it. If `NewChat` is absent, use Messages' `solo-draft` route.

## Common mistakes

- Any runtime import, including `react` or `react/jsx-runtime`.
- A service missing from `inject`, or an optional one listed there instead of read with `ctx.reflect.get`.
- Work at module top level, or `ctx.react` used outside `apply`.
- Timers, listeners or subscriptions without `ctx.effect`, so they leak across reloads.
- A bundler emitting several chunks, CSS or assets. Only `plugin.js` loads.
- Expecting `plugin_reload` to apply a `manifest.host` change.
- Invalid ids, or an unknown manifest key.
- Expecting React state to survive a reload, or a dragged-in folder to be reloadable.
