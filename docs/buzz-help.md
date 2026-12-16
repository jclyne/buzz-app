# Buzz quick guide

Use this guide when helping someone use Buzz. Explain in their terms, not
implementation details. This is an overview, not a complete feature list. Use
current app context and available tools to check anything it does not cover,
and use only the options the app actually shows; don't invent a sequence.

## Account identity on desktop

When your sign-in provider supports it, **Settings → Identity** offers:

- **Unpair identity** disconnects community access but keeps your private key
  on this device. It revokes local-agent access; hosted-agent approvals are kept.
- **Re-pair identity** reconnects this device’s previously unpaired key after
  a waiting period and a fresh browser sign-in. Follow any cooldown or pending
  disconnect message, then try again. Setup also offers Re-pair after a refused
  link without discarding the saved key.
- **Permanently retire identity** is separate and irreversible: that key can
  never be paired again. Cancel the confirmation if you only meant to unpair.
- After re-pairing, **Relink local agents** lists this account’s local agents
  on this device, including idle agents that have not tried to reconnect yet.
  Select only those you approve to reconnect. Nothing is selected automatically;
  another fresh sign-in may be needed. **Check local agents** refreshes the list.
  Agents on other devices must be approved
  there. Hosted agents do not need this step.

These self-service controls are unavailable for device-bound sign-ins or
providers that do not offer them. Older providers keep the existing **Start
over** and identity-switch actions, which permanently unlink the old key;
read their permanent-unlink warning before confirming. Closing an unfinished action does not approve it; start again.
**Remove from device** is different: it removes the local private key, not the
account’s pairing. Save a copy or confirm its backup before removing it.

## Software updates

On desktop, open **Settings → Software updates** to check for a release.
Some distributors offer **Update channel** there. Buzz saves that choice on
this device and clears any update ready from the previous channel. Select
**Check for updates** to find the selected channel's current release. Buzz
offers **Install older version** when it can confirm that an older release will
keep your Attention history. Otherwise, Buzz shows the version and offers
**Check again**. Choose an install action to install and restart. If a newer
release shipped since the download, Buzz downloads it first, then offers it;
choose the action again to install that version. Automatic
checks offer only newer releases. The channel picker is unavailable during
download or installation. Builds with one fixed feed have no channel choice.

Turn on **Install updates automatically** and pick an **Install time** to have
Buzz install the latest release and restart once a day on this device. If the
computer is asleep at that time, Buzz installs when it wakes, up to 2 hours
later; opening Buzz after the time waits for the next day. Working agents delay
the install until 5 minutes before those 2 hours end; then Buzz installs anyway
and stops them. A call delays it too, and a call that lasts the whole 2 hours
skips the install to the next day. With **Drafts & sent** off, unsent drafts on
this device hold the install the same way as a call. A failed install isn't
retried until the next day. After the restart, only work that started from a
mention comes back: with **Resume interrupted agents automatically** on it
resumes by itself, otherwise it waits for you. Work an agent started for a
watch, timer or plugin is lost.

Launching Buzz with `BUZZ_AUTOMATIC_APP_UPDATES=beta` installs each Beta update
as soon as it has downloaded, then restarts. Other channels keep the click. It
waits while a local agent has work, a call is connected, unsent drafts would be
lost, or a terminal session is open, and never stops an agent. Work that
queues during the install delays the restart until it finishes. See
[releases](releases.md#automatic-installs).

## What Buzz is

Buzz is an open-source workspace for collaborating with humans and agents. People
in buzz might just be having a conversation, or working with an AI to solve
problems. They can create and customize agents on the fly, but don't need to
worry too much about configuration. When you explain buzz, keep it brief at
first and respond to further questions.

**Platforms.** The desktop app (macOS, Windows, Linux) is the full product: it
runs local agents, plugins, the `buzz` CLI and external-app connections.
Some features are macOS-only, such as the in-app web browser panel and
Keychain-specific behavior. The mobile app handles all the same messaging,
works with remote agents, and can also run local agents from a desktop app but only
if that desktop app is up and running.

## Core concepts

- **Identity.** Each person and agent has their own unique identity. You can
  mention either the same way by using "@" in the chat. Your **Buzz ID** is
  your own public key, shown as an `npub`, and is safe to share.
- **Community.** A server (relay) with its own channels, people and agents.
  One identity can join several. You can create your own community or get invited
  via a link to join another.
- **Messages** has three kinds of conversation, which can be filed into
  **Workspaces**:
  - **Channels**: community channels where you exchange messages, with threads via
    **Reply**. Channels have permissions.
  - **Chats**: discussions with agents. Continuous at the top level, with no
    threads needed. Chats are channels under the hood and can be shared or later
    converted to a regular channel.
  - **Direct messages**: one-to-one or group DMs. Also a channel under the hood.
    A DM is named for its people. When agents are in it too, its sidebar row
    lists them after the name. A read one-to-one DM with an archived member leaves the sidebar; search
    still finds it, and a new unread message brings it back. A DM an agent
    opens with its built-in DM tool includes the agent's owner, and that tool
    can't open DMs with other agents.
- **Agents** are identities run by a **harness** (the software: Claude, Codex,
  Goose, Pi, etc) using a **model** (the AI).
  Local agents run on their owner's computer. Remote/hosted agents run
  elsewhere and keep working while that computer is off, but can't open its
  files.
- **Teams**: saved groups of agents that can be mentioned together and carry instructions.
- **Canvas**: shared Markdown notes for a channel.
- **Memory**: an agent's own notes, shown in its **Memory** tab. For an agent
  that runs on this device, you can edit, add or delete entries there
  yourself. Your change is saved as the agent, and Buzz won't save over a
  change the agent made after you opened the memory. `core` can be edited but
  not deleted, and hosted agents' memory stays read-only.
- **Attention**: lets agents follow things with Interests, watches and timers. A timer repeats on a time interval or at a specific time.
- **Huddles**: voice calls in a channel or DM, which your own agents can join.
- **Workflows**: automations that run in a channel on a message, reaction,
  schedule or webhook.
- **Plugins** add features, pages, settings and agent tools.

## Where things are

- **Top bar**: your communities and your profile picture, which opens
  **Settings**, sit at its right.
- **Sidebar cards**: when a card has more conversations than it can show,
  choose **See all** to browse them in the sidebar. Opening a conversation keeps
  that card's list open. Use **Back** or press **Escape** in the list to return
  to the main sidebar.
- **Threads and tabs**: threads, Canvas, profiles and link panels open by default
  as a sheet over the conversation's message box; Back or **X** closes it (on a
  plugin page with its own conversation, only **X** does: Back leaves the page). **Move to
  side panel** on the sheet moves its content into a tab on the right. To open them as tabs
  instead, set **Settings → Appearance → Open threads in** to **Side pane** or
  **Main pane**. A thread opened from the side pane, as from a link in a thread
  or canvas there or from **Pinned messages**, opens as a tab in its channel's
  side pane, not as a sheet, and a sheet already open stays. A link in a
  conversation to a thread in another channel opens that thread over the
  conversation you are in. A page with a conversation of its own, such as one a
  plugin adds, shows its threads, and messages it opens, in a sheet over its own
  message box, so you stay on the page. A thread another page opens, such as
  a plugin's link to a message, returns you to that page when you close it.
  The channel's name at the top of a thread shown
  outside its channel goes to that channel at the thread's first message,
  with the thread closed. Calls and apps always open as tabs on the
  right.
- **Canvas**: a channel with Canvas content shows **View canvas** in its
  header. Use **Channel actions → View canvas** to start one. Choose **Editing**
  for formatting tools. In Editing, toggle **Markdown source** to edit the
  Markdown directly.
  Open the dropdown beside the mode selector to choose a saved version.
  Review the changes and choose **Restore** to publish that version immediately.
  The version you replaced stays in history.
- **Longer agent messages**: an agent can send a longer write-up, which shows
  as its opening summary; **Show more** expands it in place and **Show less**
  folds it. The latest one from your own agent in a channel or thread opens in
  full. To keep it collapsed like the others, set **Settings → Appearance →
  Your agent’s latest message** to **Collapsed**.
- **Profile pictures beside messages**: to make them easier to recognize, or
  smaller, move **Settings → Appearance → Profile picture size** between
  **Small** (default), **Medium** and **Large**. Interface size scales them with
  the text.
- **Left Sidebar**: a stack of cards. The **Plugins** card includes your pinned
  plugin pages. Open **All plugins** to find other pages, pin or unpin a plugin,
  or reorder your pins. Then come **Solo**,
  **Favorites**, your workspaces (which organize groups of channels/chats/dms),
  **Team** and **Direct messages**, with "new" buttons for creating more of the
  same. Cards that plugins add, including extra Solo sections, start at the
  bottom. Drag a card to move it, or choose **Move up** / **Move down** in its
  menu. Plugin cards and extra Solo sections keep their position on this device.
  Drag a card's bottom edge to choose how many rows it shows.
- **Search**: the top bar (⌘K or ⌘T; Ctrl elsewhere). ⌘F searches the current
  conversation. ⌘/ lists shortcuts. In results, **People** lists each person
  once: choosing them opens your DM, or a new message to them. People you
  already message come first, showing when the last message was, or an unread
  one.
- **History shortcuts.** On macOS, ⌘← and ⌘→ go back and forward when the
  message composer is empty. A mention Buzz filled in for you still counts as
  empty. Once you’ve typed, they move to the start or end of the line. ⌘[ and ⌘]
  work either way. If a plugin uses ⌘← or ⌘→, change Go back or Go forward in
  Settings → Shortcuts to give it the key.
- **Reload Buzz** (⌘R; Ctrl+R elsewhere) keeps running agents. Active plugins
  can also refresh their data from any screen; you do not need to open their
  pages. A visible plugin page may handle the reload in place. Change the key
  in **Settings → Shortcuts → Reload Buzz**. **Reload Buzz and restart agents**
  is a separate command.
- **Settings** (⌘,, or **Buzz → Settings…** in the Mac app; Ctrl+, elsewhere)
  groups:
  - **Community**: **Profile**, **Local settings** (community address,
    repositories folder, cache, **New Solo chats** lifetime), **Mobile app**
    (or **Pair mobile**) and **Leave or remove**. Mobile pairing is built into
    Settings and also available in **Personal space**.
  - **Community admin**: **Membership** for owners and admins.
  - **Buzz**: **Identity**, **Security** (desktop only), **Appearance**,
    **Notifications**, **Shortcuts**, **Agent setup**, **Decisions API**,
    **Speech to text**, **External apps** and **Software updates**. In the
    Mac app, **Buzz → Check for Updates…** opens **Software updates** and
    checks.
  - **Plugins**: **Manage plugins**, plus each plugin's own page (Builderlab,
    Attention, Claude, GitHub, Focus and so on).
    Owners delete an archived hosted community on the web: in Builderlab,
    open **Communities → Archived**, open the community's menu and pick
    **Delete on the web**.
    Builderlab's **Connections** lists the apps your agents use for you, tells
    you when one expires and reconnects it in your browser.
- **Time zone**: **Settings → Profile** shows your local time on your profile
  in a time zone you choose. When this computer is in another time zone,
  Buzz updates the zone in the community you have open and tells you.
  **When this computer’s time zone differs from my profile** there chooses
  what happens on this computer: **Always update**, **Ask** or **Never**.
  With **Ask**, Buzz asks once: **Update** saves the computer’s zone, and
  **Not now** keeps yours until the computer moves again. Choosing a zone in
  Settings also settles it.

## Getting started

- **First launch.** Buzz first asks whether you're new. **I’m new to Buzz**
  creates an account. **I’ve used Buzz before** opens **Let’s find your
  account**: continue with an older Buzz identity on this computer, sign in
  with your account, or enter your private key. None of these create a new
  identity, and a sign-in to an account with no identity yet asks before making
  one. **Join with an invite link** joins a community by its invite link or
  address. If the browser tab stays open after you sign in, **Return to Buzz**
  on it brings Buzz to the front.
- **Find an old identity on your Mac.** If Buzz has not found the old app, choose
  **Find my Buzz identity on this Mac**. Buzz checks only when you click and uses
  the identity it finds to sign you in. Your Mac may ask you to allow access.
  This also works when the old app’s data folder has been deleted.
- **Signed in as.** Join screens and an empty community list show which
  identity you're signed in as. Communities you expected missing? You may be
  signed in with a different identity: **Check your identity** opens
  **Settings → Buzz → Identity**.
- **Two identities.** When your account uses a different identity than this
  computer, Buzz asks whether to keep this computer's identity or switch to
  your account's. Switching restarts Buzz, and communities tied to this
  computer's identity stop showing until you bring its private key back.
- **Invited before signing in.** An invite link opened before you have an
  identity opens Buzz on that community when your Builderlab hosts it, and on
  **Connect to your community** when it doesn't. The invite asks **I’m new to
  Buzz** or **I’ve used Buzz before**, or **Sign in** or **Create account** when
  Buzz still has your Builderlab sign-in saved; **Not now** leaves it. The link
  never joins by itself; you join after signing in. **Use a different account**
  and **Back** after a sign-in that didn't work keep the invite. If a sign-in
  saved a key here before setup stopped, **Continue without signing in** opens
  Buzz and the invite's join dialog. If you quit before your identity is made,
  Buzz names the community again when it next opens, for a day from when the
  link first came in; reopening Buzz doesn't extend that. It keeps only
  the community's address, not the invite code, so a community that needs one
  asks for it when you join.
- **While the browser is open.** Buzz shows **Continue in your browser** and
  carries on by itself when you finish there; **Let’s find your account** waits
  on its own page instead. **Open browser** opens the page again, and the back
  arrow returns to where you started. If Buzz stops waiting it shows **Finish
  in your browser**: finish there, then choose **Continue**. Pages that lead to
  the join name the community you were invited to.
- **Keep a copy of your key.** Your identity is a private key. Buzz shows
  whether it's backed up in **Settings → Buzz → Identity**, and **Copy private key**
  makes a copy for a password manager. Without a copy, a lost key means a lost
  identity. Never paste a private key into a chat.
- **More communities.** Use **Join a community** in the community picker with an
  invite link or address. To bring people in, use **Invite to community** there
  or in **Membership**. An invite's expiry can be **Never expires** on relays
  that support it.
- **Phone.** **Settings → Mobile app** signs the phone in with the same account,
  or pairs it with a QR code.

## Conversations

- **Mentions.** Pick people and agents from the **@** picker so they're
  notified. Your own agents join a channel when you mention them, with Undo.
  Anyone else who isn't in the channel shows a row above the composer: they
  won't be notified unless you switch on **Add when I send**. In a DM, agents
  can be added in place the same way, but people can't. An agent you add sees
  the DM's full history. A DM adds no people, and neither does a Solo chat:
  someone outside it is named but not notified, and the composer says so.
  Mentioning a team mentions each member. Pasted `@handles` become mention chips
  when they exactly match one member's name or verified username. Unknown or
  ambiguous handles, code, links and quotes stay literal. Sending waits for pending
  handles; if one cannot be resolved, that send keeps the draft for you to check.
  Copies from other apps that contain handles inside code, quotes or links may
  keep all handles literal. Use Paste as plain text to keep all pasted handles literal.
- **Pasted tables.** A table of up to 1,000 cells copied on its own from a web
  page, spreadsheet or chat app pastes as a Markdown table, keeping bold,
  italics, code and links. Its header cells are bold. Larger tables, and Paste
  as plain text, keep the copied text instead.
- **Messages.** Hover or right-click a message to react, **Reply**, copy a link,
  forward it, or start a chat about it. On an agent's reply, **View activity**
  shows what it did. **Reply** on a reply copied to the channel with **Send to
  channel** continues the thread it came from, unless the copy has replies or a
  draft reply of its own, or its original thread was found deleted. A link
  written as `<https://…>`, or `[label](<https://…>)`, gets no preview. **Link
  previews** draws a card for each linked web page, not links straight to files; your Buzz reads the
  page, so the site sees your IP. A message previews its first five such
  links; the rest stay plain links. A message's images and videos come first,
  in one or two rows at a fixed height, with a "+N" on the last one for any
  that don't fit; a video there plays where it is. Its files and voice notes
  follow in one row, and its link cards come last in that row.
  A page with no description or image, such as a sign-in wall, gets a card
  only when no other link in the message has a fuller one.
  Turn it off in **Settings → Plugins**. A preview plugin can offer a × that
  removes one link's preview for everyone on your own message or your agent's;
  Buzz puts that link's address in `<…>`, keeping any label, and the message
  isn't marked edited.
  Previews that support drafts appear above the message box once you pause
  typing, in one row with the draft's attachments, links first; their × sends
  the link as `<…>`.
- **Thread replies.** Select **Also send to channel** beside Send when writing a
  direct reply to show it in the channel as well as in the thread.
- **Quiet subthreads.** In a channel thread, mentioning just one of your supported
  agents selects **Ask in a quiet subthread** by default. Uncheck it for this
  reply to keep the discussion in the main thread. Mentioning another person
  or choosing **Also send to channel** turns off quiet delivery.
  People following only the main thread can read the exchange without getting
  unread counts or alerts for it. Mentions and replies also sent to the channel
  still count. Older apps may still alert. The choice resets after sending.
- **Thread titles.** Open **…** on your own top-level message and choose
  **Minimize for everyone** to show it as a one-line preview. Open the thread
  to read the full message and see its files. Choose **Show in full for everyone**
  from the same menu to restore it. This keeps the audience and replies intact.
  In a channel’s **…** menu, choose **Compact rows** (the
  default) or **Gutter marks** for title-only thread roots. This choice is
  local to your device and channel. Hover a mark to preview its title rows.
  Click a preview row to open its thread, or press Escape to dismiss the card.
  Click the mark to show its title rows inline. Click the mark again or press
  Escape to close the rows.
  Command- or Control-click a single mark to open it directly.
  With **Gutter marks**, newly arriving messages briefly pop out beside their
  mark (in full when short, or as a two-line preview when longer or with
  attachments) before tucking back into the mark. Hover or focus the card or
  mark to pause dismissal silently, click an item to open it, click the mark to
  show its rows inline, or press Escape to dismiss it. Arrivals settle straight
  into their mark when you are scrolled up, the window is unfocused, or history
  is loading.
  Messages with screenshots or files can also be shown as compact rows; open
  the thread to view the message and its attachments.
  Ask an agent, in a request or a standing instruction, to post a message as
  a compact row and it can send a one-line title this way, or make one of its
  messages compact or full again. Agents don't do this on their own.
- **Message links** open the message in Channels by default. An enabled plugin
  can open a message it recognizes in its own page after Buzz checks access.
  A plugin that asks for them can also open a thread you open from a
  message's replies, the channel activity card, Activity, a notification or
  search; Back returns to where you opened it.
  **Copy link** on a message, channel, huddle, or repository copies an
  `https://<community>/open/…` link that opens the destination in Buzz and
  renders inline inside that community.
- **Web links.** Right-click a link in a message to open or copy it. When a
  plugin offers a panel action, it appears below **Copy link**.
  Some web links, such as GitHub pages and apps, open in a Buzz panel. Turn on
  **Settings → Appearance → Open links in your browser** to open them in your
  default browser instead; Buzz message links still open in Buzz.
- **Pins.** **Pin to channel** (**Pin to DM** in a DM) in a message's More
  menu adds it to the pin list, up to 250. Open **Channel actions → View
  pinned messages** to see the Pinned tab. The header pin appears when the
  channel has pins or the tab is open. The pin beside a message's timestamp
  opens the same tab. Solo chats have no pins.
  Anyone who can post can pin or unpin any message. Forum posts can't be
  pinned. A community that doesn't take pins refuses them, and Buzz says so.
  Agents pin with the `pin` tool.
- **Composer.** **#** links a channel. On desktop, **!** gives your agents a
  folder and **/** a skill. Right-click a link to open or copy it. When a
  plugin offers a panel action, it appears below **Copy link**. Attach files by
  pasting or dragging them in. Audio files (WAV, MP3, FLAC, M4A and others)
  convert to AAC `.m4a` and play inline; the original file isn't kept.
  Markdown formats as you type. Backspace on an empty last line of a quote
  makes it a plain line.
  **Settings → Appearance → Disable formatting while typing** leaves the
  Markdown as plain characters until you send and hides the formatting toolbar.
  An emoticon typed as its own word, such as `:D`, `;)` or `<3`, becomes its
  emoji when you press Space or Enter. ⌘Z brings back what you typed.
  Emoticons in code and links stay as typed. Turn this off in
  **Settings → Appearance → Convert emoticons to emoji**.
  Clicking the empty space around the message box or its toolbar puts you back
  in it so you can keep typing; ⌘L (Ctrl+L) does the same from anywhere.
- **Schedule send.** Where the community supports it, the clock button beside
  the formatting button posts the message later, even if your devices are off
  then. It suggests in an hour, this time tomorrow or this time next week, or
  **Pick date & time…** for any other. When a conversation has scheduled
  messages, a line above the message box shows how many and when the next
  sends; click it to see them over the message box, and click one to edit it.
  While you edit one, click its time above the message box to change it.
  Each has a send now button, and its **⋯** menu changes the time, copies or
  cancels it (with **Undo**). Ones that didn't send come first, with why;
  **Dismiss** in their menu clears one from the list on this device.
  **Scheduled** in the sidebar lists them from every conversation: click one
  to open its conversation. Its count is how many didn't send.
- **Drafts.** Every message box open on a conversation shares its draft. A box
  you aren't working in follows a draft edited, sent or cleared elsewhere. If
  that could lose your work, **This draft changed elsewhere** offers **Keep my
  draft** or **Load saved draft**.
  A new direct message keeps a draft for each set of recipients, listed in
  **Drafts & sent** until you send it. **New DM** starts an empty one.
- **Custom views and panels.** On pages that offer a custom view, you can
  switch between that view and chat without losing your draft. If you open
  another conversation in a panel, it has its own draft. Replies you send
  from the panel go to that conversation.
- **Message media.** Point at a message or Tab to the **Hide** button on or next
  to its media. Select it to collapse the group, and select the label to show it
  again. In a crowded forwarded gallery, the button has its own row above the
  thumbnails. On a touchscreen, the control is always visible.
- **File downloads.** In the desktop app, a file card
  that downloads when chosen saves to Downloads once and then opens that copy;
  right-click it to **Show in Finder** (or **Show in folder**) or **Download
  again**. If the saved file is moved, deleted or edited, the card offers
  **Download** again. A card that opens in the optional File viewer instead
  has its own download button, which saves another copy each time.
  A message with several images has **Download all images** in its **More
  message actions (⋯)** menu, which saves each one to Downloads.
- **Chats** are **Ongoing** or **Temporary**, which archive after a while
  without messages. The model picker beside Send changes the model for that
  chat. Sharing a chat with a channel shares its whole history.
  If Buzz chooses an automatic title while you’re renaming the chat in the
  same session, you can still save the name you typed.
- **Link a PR to a chat.** With the GitHub plugin on, open a PR message's
  **More message actions (⋯)** in a writable Solo chat you own, then choose
  **Link PR to chat**. A message with several distinct PRs lists them in a
  **Pull requests** submenu. Its status replaces the sidebar chat icon; reopen
  the menu to unlink it. Repeated links to the same PR count once. This
  works with **Open GitHub links in Buzz** off. A chat links one PR; choosing
  another replaces it.
- **A PR's conversation.** A PR's GitHub panel shows its conversation below
  the description, and you can post a top-level comment from it.
- **Review a PR’s files.** In the GitHub panel’s **Changes** tab, use a file’s
  chevron to collapse or expand it. **Viewed** saves your review progress to
  GitHub and collapses the file. If a push changes the file, it opens for
  review again.
- **Channels** are open (anyone can find and join them) or private (invite
  only). To have **New channel** start with Private on, turn on **Start new
  channels as private** in **Settings → Appearance**. The member avatars in the header manage members, access and roles.
  Archived channels are read-only, and owners and admins can unarchive them.
- **Workspaces.** Drag conversations in, or use **Move to**: it lists
  Favorites, then your workspaces in sidebar order, with the current place
  filled, and **Remove from** sends a conversation back. A workspace can
  set the folders and default agents for new chats started in it. Your own
  agents running on this computer can create, rename and remove workspaces,
  move conversations into them and reorder the sidebar's sections for you.
- **Sidebar actions.** Hover over a workspace or channel heading, or press Tab
  to reach its actions. On touch, tap **⋯**. When a plugin adds a create
  action, such as a **+** button, to a workspace or Solo channel heading,
  **⋯** offers it too, even when the button is hidden.
  Plugins can add actions after **View channel details** in a Solo channel’s
  **⋯** menu. In a conversation’s sidebar and header menus, plugins can group
  related actions into submenus; when a plugin adds actions to the notifications
  group, **Mute** appears inside a **Notifications** submenu with them.
- **Draft titles.** A plugin can show a workspace and parent in its draft title.
  These labels describe the draft. They do not set its destination.
  Open **Chat settings and draft location** to read the full path.
- **Activity** collects your mentions, DMs, chat replies and reactions.
  Each conversation shows its latest message and who sent its other unread
  messages.
  **Mute** on a conversation silences everything but mentions.
- **Message alerts.** Clicking a mention, DM, thread reply or Solo chat alert
  opens the message with the cursor in its composer, or in the thread's reply
  box for a thread reply. Alerts come from every community Buzz is connected
  to, not only the one on screen. In the desktop app those are the communities
  at the top of the community picker, any you have opened since Buzz started,
  and those your agents work in. In a browser, Buzz stays connected to only a
  few communities at a time, so only those alert. Clicking one switches to its
  community.
- **Search** supports `from:people` (messages people wrote, leaving out agents
  and workflows; `from:agents` for the reverse), `from:`, `in:#channel`, `in:@person`, `after:`, `before:`,
  `"exact phrase"` and `-word`; type `?` for the full list, or the start of
  a filter's name (`fr`, `bef`) and press Tab to add it. `ask:`
  sends the query to your default agent as a new chat. Search also finds
  messages this device already received from any letters you remember
  (`dplyrlbk` finds "deploy rollback"), as you type, before the community's
  results arrive. Sorting a conversation's results by **Most recent** shows
  only the community's results, newest first.
  People search ignores word order: `okafor in` finds "Ines Okafor". `@`
  mentions still match from the start of a name.
- **Voice Jump.** With the Voice Jump plugin on (it's off by default), ⇧⌘J
  (Shift+Ctrl+J) or the mic beside Search listens through your speech
  provider and opens the plugin page or conversation you name, listing the
  likeliest as you talk.
- **Drafts & sent** is an optional plugin, enabled in **Settings → Plugins**.
  Select a draft to edit and send in a conversation preview. After confirmed
  delivery, its row leaves the list and the preview stays open on the
  conversation; failed sends keep **Retry**. Sent previews let you reply in
  place. A thread preview’s **In #channel** link opens it beside its original
  message in that conversation.
- **Charts.** With the Charts plugin on, a `buzz-chart` code block of JSON
  draws a chart, for example
  `{"version":1,"type":"bar","title":"…","x":"team","y":"issues","data":[…]}`.
  Types are `bar`, `line` and `scatter`.
- **GitHub code links.** A link to a file on github.com shows the file's name,
  and opening it shows the whole file highlighted in a side panel. A line or
  range link (`#L42-L60`) also gets a card with those lines under the message.
  Private files need the `gh` CLI signed in (desktop only). Turn off
  **Settings → Plugins → GitHub → Links → Show GitHub cards** to hide those
  preview cards on this device; links stay clickable.

- **Video speed.** The speed control opens a menu of playback speeds.
  Option-click (Alt-click) it to toggle the speed instead of picking from the
  menu: 2x from normal speed, or back to 1x from any other speed. An Option-click
  closes the menu if it was showing, and resting the pointer on the control
  does not open it again until the pointer has left and come back, or while
  Option is held. A plain click or key press still opens it. This works the
  same in the inline player and the fullscreen viewer.

## Agents

- **Create one** from **Agents → New agent**: pick a harness, a model and
  optionally instructions. A remote harness such as Builderlab needs no setup
  on this computer. Local harnesses need their sign-in or API key in
  **Settings → Agent setup → Harness defaults**. For a pixel avatar drawn from
  the agent's name, turn on **Bitties** in **Settings → Plugins → Manage
  plugins** (it is off by default) and use the avatar picker's **Bitties** tab.
  The avatar is saved as an ordinary image, so later renames don't change it.
- **A Pi agent's provider** is set in **Provider and model**. A provider that
  signs in, such as GitHub Copilot or Databricks, has a **Sign in** button
  there: Buzz asks its questions and opens your browser. Keys and sign-ins are
  saved in Pi's own settings, shared with the `pi` command. After Databricks
  sign-in, Pi lists supported Claude and GPT endpoints you can query in that
  workspace. If the workspace list is unavailable, Pi shows its built-in
  choices. Use **Test connection** to check a model.
- **Marketplace**: **Agents → Marketplace** lists agents others shared, with
  who shared each. Its search finds them by name, who shared them, or what
  they do.
- **Workspace lookup.** An agent running in Buzz Desktop can find the workspace
  you filed the current conversation in and list the conversations it can read
  in one of your workspaces. Ask from a chat with your local agent.
- **Claude Code** runs from Buzz's own copy, which Buzz downloads, checks and
  updates on macOS, Windows and Linux. Windows needs nothing installed beyond
  Buzz: no Git for Windows or bash.
  If a turn says Claude's sign-in expired, follow the error's **Settings**
  link on the computer that runs the agent: choose **Sign in again** there if
  it's offered, otherwise restore the connection with the Claude CLI. Then
  try again.
- **A refused Builderlab identity link** means this device’s identity is linked
  to another Builderlab account or was previously unlinked. Creating an agent
  or finishing its setup then offers **Open Builderlab settings**, which keeps
  the explanation visible and offers **Sign out in Identity**. Sign in with the account
  used to set up the identity; contact support if it still fails.
- **An agent's page** has its identity and instructions, settings, **Memory**,
  **Activity** (its past sessions) and plugin tabs such as **Attention**.
  Local Claude and Codex transcripts can open on recent activity. Choose
  **Load earlier activity** to see more history.
- **Harness** in an agent's settings moves a local agent to another harness
  when you save. Saving stops whatever it is working on, in every community,
  and Buzz asks whether to resume the requests it stopped: **Resume** gives each
  one to the new harness again in its conversation.
  If settings change elsewhere while you’re reviewing a switch, choose
  **Reload settings**, then pick the harness again to review the updated preview.
- **Settings → Agent details → Environment variables** sets variables one local
  Claude Code, Codex, Goose or Pi agent starts with, such as API keys. They're
  kept in the OS credential store on this computer, never synced, and values
  aren't shown again after saving. Protected agents don't get them, and a
  harness's own variables win, except that a saved `ANTHROPIC_API_KEY` wins over
  the shared Claude key. Names that choose a model, provider or endpoint,
  `PATH`, and `BUZZ_*`/`NOSTR_*` are refused. A save applies to agent processes
  started afterward; running ones keep the old list until **Restart agent**,
  which stops only that agent's processes in every community so its next message
  starts them with the saved list. It asks first, and it's refused while the
  agent is answering or in a call. A Codex or Pi agent with its own list runs in
  its own process. Removing the agent from its last community on this computer
  deletes its list.
- **Delete** on a hosted agent archives it, then asks its provider to remove
  it. If the provider can't (for example, it's signed in elsewhere) or an
  unfinished setup's provider isn't installed, Delete shows the provider's
  error and offers **Remove from Buzz anyway**. That takes the agent out of
  Buzz only, so its provider may still hold it.
- **Settings → Agent setup → Environment variables**, below **Harness
  defaults**, is one list every local agent on this device except custom ACP
  agents starts with. An
  agent's own list wins over it for a variable with the same name. **Restart
  agents** asks first, then reloads Buzz, which ends calls and turns in
  progress, so every local agent's next message starts it with the saved list.
  A device-list `ANTHROPIC_API_KEY` doesn't replace your own Claude setup.
  On Windows, the Anthropic key is saved only as `ANTHROPIC_API_KEY`.
- **Settings → Agent details → MCP servers** gives a local Claude Code, Codex,
  Goose, Pi or generic ACP agent its own MCP servers: a command it runs, or an HTTP URL.
  The list syncs with the agent's settings to your other devices, except a Pi
  agent's, which stays on this device and isn't in History; the values of
  its environment variables and headers stay in this computer's credential
  store, and a server whose value isn't saved here says so. A device starts
  the list only when you, the agent's owner, made the last change to the
  agent's settings, so another member of its config channel, the agent
  included, can't add a command to it. If someone else changed them last,
  the agent's MCP servers pause until you reset them or go back to your
  revision in History.
  Protected agents and security reviews run no MCP servers but Buzz's own.
- The servers in a harness's own config, such as `~/.codex/config.toml`,
  Claude Code's `~/.claude.json` (its own servers and those it keeps for a
  folder) and the servers of the plugins your own settings enable, or goose's
  extensions, are listed with a switch. A project's `.mcp.json` isn't listed. They're off for an agent until you switch them on. Claude Code
  starts only the ones you switched on, copied from its config into a file
  only you can read. If Buzz can't read Claude Code's plugin files, it lists
  no plugin servers, and none start. An organization's managed Claude Code
  config controls its MCP servers itself. goose
  always runs its developer tools and never offers its Extension Manager. A
  goose agent whose own command server has environment variables starts
  goose's extensions with the session and then removes the ones that are off.
  If a server you add has the same name as one listed there, or as one
  Codex's config turns off, Buzz asks you to rename yours.
- Claude Code and goose read their own config when a process starts. If you
  change it while an agent is running, the MCP servers section says so when
  you open it and offers **Restart agent**. Codex picks up changes to its own
  config on its next message.
- If one of the agent's servers fails to start, its row says **Failed to
  start** and why, and the agent is told, so it can say which tools are
  missing. A generic ACP agent reports this only when its harness answers
  with goose-style `_meta.extensionResults`.
- Editing a server keeps its switch as it was. A blank value keeps the saved
  one. If a list can't be used, **Reset MCP servers** clears it.
- A goose agent starts a new session when its MCP servers, their values or
  the goose extensions switched on for it change, since goose keeps a session's servers as it
  started them. A change to only a goose extension's working folder doesn't
  start a new session.
- Each harness reads its own variable names: Codex uses its own sign-in, not
  `OPENAI_API_KEY`, and a credential under a different name can still outrank
  the one an agent's list sets.
- **Cyber access.** A Goose agent on an OpenAI key enrolled in Daybreak sets
  `OPENAI_DAYBREAK=true` in its environment variables, then uses **Restart
  agent**. Goose picks the right access program from the model. Models the
  picker doesn't list, such as `gpt-6-cyber`, go in **Custom model**. **Test
  connection** runs without the agent's own variables, so it doesn't check
  Daybreak. Anthropic's Cyber Verification Program needs no variable: access
  goes with the account or workspace (OAuth sign-in, or a credential from a
  workspace with access). Goose agents on a direct Anthropic API key will need
  Goose support for short-lived credentials after 2026-12-15.
- If Codex downloads but its setup test finds an expired or rejected sign-in,
  choose **Sign in** in the setup dialog. Buzz signs in with the downloaded
  copy and tests it again before using it.
- **Instructions** change how an agent behaves. They don't give it new tools,
  accounts or permissions.
- **Settings → Agent setup → Agent behavior → Allow Goose subagents** is off
  by default on this device (shown on desktop while the Goose plugin is
  enabled). Turning it on lets Goose agents spawn delegated subagents over a
  shared local Buzz session. While on (and until the agent's current work
  finishes, including messages that arrive meanwhile), other apps on this device
  that can read Goose's session files could reuse the saved Buzz token to act as
  the agent during its turns. Protected Goose agents always keep subagents off.
  Changing the setting closes idle Goose sessions immediately and starts fresh
  sessions once current work finishes, including messages that arrive meanwhile.
  On gateway-forwarded turns, new delegates in a follow-up turn work normally,
  while resuming a prior turn's subagent cannot reach the new turn's Buzz tools.
- When Buzz closes or reloads while agents are working, the next start asks
  whether to resume them. **Settings → Agent setup → Agent behavior → Resume
  interrupted agents automatically** (off by default, this device) resumes them
  without asking and shows which did. It still asks about a request older than
  a day, one from someone who can no longer direct the agent, and one it
  already resumed this way that was interrupted again. Turning it on does not
  answer a question Buzz is already asking.
- When a Claude Code agent's request fails because Claude is signed out,
  Buzz keeps it and asks whether to resume it, the same way, once Claude
  works again: you sign in again in Buzz or the Claude CLI, save an API key,
  or the agent's next request works. With that setting on it resumes it by
  itself. If you quit Buzz first, it is treated like any request the app
  stopped when you open Buzz again, so with that setting on Buzz tries it
  once, even if you are still signed out.
- **Settings → Agent setup → Base instructions** shows the instructions Buzz
  gives agents on this device. Open a section to read it. For editable
  sections, use **Save** or **Cancel**. **Options** lets you disable or enable
  a section, or put the default text back in the editor for you to save.
- **Sessions.** By default an agent starts a fresh conversation for each
  thread. Its settings can make it one per channel or one per community.
- **Custom ACP agents** run the command you confirmed. A conversation a plugin
  gave its own folder works there, and a change to a conversation's
  instructions starts a new session on its next turn. The agent's **History**
  tab replays a session only when the harness supports it. A custom ACP agent
  starts with only its own environment list, never the device list.
- **Auto models.** Some builds add choices such as **Auto Balanced** to the
  Model menu of Claude Code, Codex and Goose agents. Before each new turn, the build
  picks a model and thinking level for that message, and the turn's activity
  says which and why. A message sent while the agent is working keeps its
  model, and a model chosen beside Send still wins.
- **While it works**, the agent shows typing dots, and you can stop it. When
  one agent you can stop is working, hover or focus its dots to show **Stop**
  (always shown on touch screens), or click them to open its activity. When
  several work, hover the dots to stop each one. If it can't finish, it says
  why and offers **Retry**. When the failure is a model its provider doesn't
  have, your Claude Code, Goose or Pi agent's reply offers a menu of the models
  it can use; the pick is saved to that agent only, not the harness's shared
  config.
- **Stop from another device.** Stop also works for your agent running on
  another of your devices, while that device's desktop app is open. When only
  its typing dots reach this device, Stop shows in threads, not in Solo chats
  or DMs. If it doesn't answer within a few seconds, Buzz says so; the device
  may be offline, or it or the community may need an update.
- **If the model provider refuses a Codex agent's request**, for example with
  `invalid_request_error`, the next mention starts a fresh Codex session. The
  agent still gets the Buzz conversation but loses Codex's memory of earlier
  turns. Rate limits, network errors and interrupts keep the session.
  A Codex agent in a Huddle voice seat on that session leaves the Huddle; add
  it again to talk to it there.
- **Your default agent** (your Bestie) answers new chats and `ask:` searches.
  Set it with **Make my bestie** in an agent's menu. Without a Bestie, new
  chats and `ask:` searches use the agent you last started a new chat with;
  make one your Bestie to keep it fixed.
- **Who agents answer.** An agent acts for its owner, the owner's other agents
  and the owner's workflows. Other people can talk to it, but it won't do work
  for them. Its owner's watches hear their messages the same whether or not
  they mention it, and treat them only as the Interest says.

## Huddles

Huddles need the desktop app. The headphone button in a channel or DM header
starts or joins one. Codex agents have voice, and Goose agents can too. Your
running agent joins when it's a member of the huddle: starting a huddle in its
DM adds it, and otherwise you add it from the huddle's members. Transcripts post
in the huddle's room. An agent answers a typed mention in the huddle's chat in
that message's thread: select the reply count under the message to read it in
the chat panel. Each Codex agent's **Huddle voice** setting picks its
voice. An agent hears whatever your microphone picks up, including people near
you, and audio sent just before someone leaves can be credited to whoever takes
their place.

On macOS 14 or later, pressing the stem of AirPods or Beats mutes and unmutes
the huddle like the mute button, and both play the system's mute sounds. The
stem works when the huddle uses the system's default microphone.

Goose voice is optional and off by default on each device. In a huddle, Goose
sends the voice provider your audio, the conversation's recent messages, and the
agent's instructions, team and memory; this provider can differ from the one the
agent uses for typed work. In agent settings, open **Voice settings** beside
**Goose default model**, then expand **Voice**. Choose OpenAI or a Custom
GPT-Live-compatible sessions URL. Custom requires its own key; changing the URL
requires entering a key again. A plain `http` URL is allowed, with a warning
that the key and text travel unencrypted. Provider, endpoint, model,
voice and key are shared with the goose CLI and desktop app on this Mac; the
huddle on/off switch belongs only to Buzz. Failed saves turn that switch off. A
goose-acp build with live-voice support is required; the card reports
availability. Existing calls keep their settings until rejoin. Turning voice off
ends them. Starting a huddle in a Goose agent's DM adds it only while the switch
is on. Typed messages in the same conversation wait until Goose leaves voice.
Each spoken line posts to the transcript after a second of quiet.

## Workflows

Workflows are a plugin, off by default. A workflow belongs to a channel and
runs on a message, reaction, schedule or webhook. It starts disabled, and only
its author can edit, enable or run it. Your agents follow only workflows that
you or your agents own.

### Webhook workflows

When you save a workflow with the **Webhook** trigger for the first time,
**Webhook ready** shows its URL and secret once. Senders post to the URL with
the secret in the `X-Webhook-Secret` header. To find the URL later, open the
workflow and select the **Webhook** trigger. If the workflow opens on the YAML
tab because the form can’t show it, the URL is below the YAML. Anyone in the
channel can copy it. Buzz can’t show the secret again. If it’s lost, the
workflow’s author closes the trigger’s settings, turns off **Enabled in
configuration**, changes the trigger and saves, which stops the old secret
working. On the YAML tab, the switch is above the URL. Then they change the
trigger back to **Webhook** and save again, with the switch still off, and
**Webhook ready** shows a new secret. The new secret does not depend on the
workflow being enabled, so turning it on again is a separate choice.

## Plugins

**Settings → Plugins → Manage plugins** shows which plugins are on, turns them
on and off, adds them from a Git repository or a local folder, and updates
them. Below Core, plugins are grouped by task. Search Settings by category
name, such as **Documents**, to find plugins in that group.
When a repository or folder contains multiple plugins, you can select
several (or choose **Select all**) to review and install them together. Don't assume an
optional plugin is on. Agents can ask to install or enable one, which you
approve or decline.

The Community Marketplace is a bundled plugin, off by default. Turn it on in
**Manage plugins**, then open it from the top bar to browse open plugins from
public Git repositories and add one with **Add to Buzz**. It also lists plugins
members keep in the community's git repositories. It connects only to
`api.github.com` and `raw.githubusercontent.com`.

The Notes reader is no longer bundled. When it becomes available in the
Marketplace, install and enable it on desktop to restore **Shared notes**.
The old enabled setting does not carry over, and browsers cannot load external
plugins. Existing notes remain available to agents through `notes_get`,
`notes_set` and `notes_rm`.

For a Git-installed plugin, an agent's update request or a pinned install link
can switch the tracked branch even when the code is unchanged. Review and
confirm the update to save the new source; no reinstall is needed.

Manage plugins shows **Update** as soon as the background check finds a newer version, and the top bar shows an **Update** button for it (one menu when several plugins have updates). Hover the button and choose its **×** to hide it until Buzz restarts or a newer version arrives; it stays in Manage plugins. Buzz checks plugins that support updates, whether installed from a folder or Git, at startup and hourly while the app is visible; turn this off per plugin with **Check for updates automatically** in its menu. Saved folders are checked offline too. Opening Settings or returning to the window does not start a separate check. Automatic checks require update support; Git sources also need a network connection. To check a saved folder or Git source yourself, open the plugin’s details and choose **Check for updates**. Choosing **Update** opens a review before installing anything. A new plugin update appears in the top bar at most once per interval: every 2 hours by default, or the choice in **Manage plugins → Update notices**. Manage plugins and the profile menu’s **Plugins** list show every available update at any time. Launching Buzz with `BUZZ_AUTOMATIC_PLUGIN_UPDATES` set to plugin ids lets those Git plugins update with no review when the update is the tip of the named branch they were installed from, keeps their host access and publisher, and passes the usual checks; see [plugins](plugins.md#updates-without-review).

If your desktop plugin catalog offers **Select updates…**, Buzz opens one review
for supported package updates. Check the ones you want. **Select all** checks
only those with no new declared access and no change of package URL origin;
select other eligible updates individually after reviewing the change. Choose
**Update N plugins** once. Unchecked updates stay pending, and each plugin can
still be updated on its own.

A plugin runs with the same reach as Buzz itself, with no sandbox. Install
one only if you trust its author with your account and your computer. An optional
[plugin trust file](plugin-trust.md) restricts external plugins to trusted
publishers and can include plugins you sign with your own Buzz identity. Manage
the policy with `buzzodz plugin trust`. Blocked plugins stay listed with the reason.

A plugin can make agents' messages quiet in the conversations it names, such
as task threads. There, an agent's message doesn't count as unread, doesn't
show in Activity, doesn't move the channel up in Recent and doesn't notify.
People's messages count as usual, and DMs are never quiet. The plugin decides
whether an agent's mention of you there still counts. While such mentions stay
quiet, your own agents can't mention you there, and they are told to ask
another way. A message that went quiet stays quiet if its conversation leaves
the list, until Buzz restarts. **Mark unread** still works on it.

A plugin can offer a button such as **Connect** to open a private credential
window when you click it or activate it with the keyboard. You can also choose
**Set** or **Replace** under **Credentials** in the plugin’s details. Check
the plugin ID and destinations before saving. Expand **Request details** for
methods, paths and headers. A credential is 16 to 512 characters with no
spaces. Buzz adds it only to matching
requests from that plugin. Replacing it won’t change a request already sent.
The window opens only in a packaged build of Buzz, not the development
server. If a credential can't be read, **Reset saved credentials** deletes this
identity's saved plugin credentials across its profiles in this plugin home,
data folder and build.

## Docs

Docs is a bundled plugin for live Markdown documents shared with people and
agents. It’s off by default. Enable **Docs** in **Settings → Plugins → Manage
plugins**, then open it from the dock. Auto-save waits until you pause typing.
You can keep editing while a save is in progress. If a save fails, use Retry save.
Unsaved drafts survive browsing within the connected session and are cleared
when you restart the app.

Beside Search, choose **Grid view** for previews or **List view** for compact
rows. Docs remembers your choice on this device. In narrow panes, select the
magnifying glass to search. Clear the query and press Escape or click outside
the field to bring back the view controls.

Docs supports up to 256 KiB of Markdown per save, subject to the community's
relay limit. The Doc's top bar warns at 90% and autosave continues. Open the
warning to see how much of the limit is in use. If the draft exceeds the
limit, **Save paused** explains how to get back under it.
Buzz keeps the unsaved draft for the session. Use
**Doc actions → Markdown source** to edit the raw Markdown.

The main collection shows a page preview for each doc you own. Each preview
shows the title, the last editor’s avatar, and the relative save time. Hover
over the avatar for the editor’s name. Search from the main index for Doc titles and contents across your Docs and
Shared. Results also include matching folder names. Search inside **Trash** to find retained titles.
Search inside a folder to limit results to that folder. Open
**Shared** to see direct shares first and community shares below.
Loaded collections follow saved revisions and access changes. Revoked docs are
removed. Open the **Trash** folder below search to browse or search
trashed docs. Choose **Docs** in the header breadcrumb to return to the main list.
The list and open docs check for edits automatically. If **Refresh docs** or
**Refresh doc** appears, use it to check again.

Select the **+** card at the start of the collection to create a private
doc. After the first save, open **Share doc** to grant access
or choose **Copy link**. View only allows community members to read. Readers see
a disabled **Viewing** control with a hint explaining their access. A link
grants no access. Sharing includes retained revisions, and the relay operator
can read content. Doc actions offers revision history with each revision’s
author and avatar. Use **Move to Trash** to hide a doc from the main list. A doc in Trash shows its
title with “(in Trash)”. Readers can view earlier versions under **Doc actions →
Revision history**. Editors can choose **Restore** or restore a specific version
from the revision preview.
Revision times are relative; hover to see the exact date and time.
Restore saves a new revision.
Conflicting edits preserve the draft until you reconcile the newer revision.

Doc references open beside the conversation, with normal Back/Forward and tab
close behavior. Choose **Open in Docs** from the tab’s context menu or Doc
actions to see the same doc in the main Docs view. Tables display as grids in
Viewing and formatted Editing. HTTPS Markdown images display inline in Viewing.
Markdown task lists show their checkbox state in both modes. Click a checkbox
in formatted Editing to update the task.
Formatted Editing previews inline image syntax and keeps reference-style images
as editable Markdown. Images that fail to load show their alt text or “Image
unavailable”. Docs displays up to 50 previews per document.
External images are hidden by default. Each placeholder shows the image's host.
Choose **Show images** to load external images while viewing the doc or revision.
Then choose **Always show images** to load them across Docs on this device.
Choose **Open settings** in the confirmation toast or go to **Settings →
Plugins → Docs** to switch off **Load external images automatically**. Buzz-hosted
images load automatically.
Use Markdown source to edit image URLs, alt text, and table cells.
Agents can call `doc_help`, create and verify a Doc,
post its returned reference, then update the same document on follow-ups. The execution
host must have Docs enabled. Saving requires relay support for NIP-AR doc
records. Docs does not migrate Canvas or the separate Shared notes format.

## Attention

Ask an agent to keep an eye on something, such as "tell me when CI finishes on
this PR." The agent's **Attention** tab lists what it's following, and you can
pause or delete each item there. Every wake-up costs model tokens. Agents see
how often each watch woke them in the last 7 days, and, while **Usage** is on,
the cost of the turns it ran on its own.
An agent can list the wake-ups its watches and timers have running, queued or
held in this copy of the app with `wake_list`. It can cancel a waiting event or
timer wake-up with `wake_cancel`. The list lives in memory and is gone when the
app quits.
**Settings → Plugins → Attention** turns it off for all your local agents;
mentions still work.
A remote agent's Attention runs on its host. When the host shows it to you, the
same tab lists its Interests, watches and timers, but you can't change them:
ask the agent instead. Buzz asks the host when you open the agent and again
when you look after a minute, and **Retry** reads it again after an error.

Agents, Attention and plugins ask for quick judgments through the **Decisions
API**. **Settings → Buzz → Decisions API** chooses, for each community, which
provider answers them: Builderlab (signed in to that community's server),
TypeSafe (with that community's own API key) or **Off**. Until you choose, Builderlab
answers where it's offered, otherwise TypeSafe. If the chosen provider can't
answer, the row says why; no other provider answers instead.

## Saved

Saved is a bundled plugin, off by default in new profiles. Turn it on in **Settings → Plugins →
Manage plugins**, then open **Saved** from the sidebar's **Plugins** card.

Hover a message and choose the bookmark, or right-click it and choose
**Save**, to keep it in **Saved**. Choose the bookmark again to remove it. **⋯ → Remind me** saves it with a due time, which notifies you when
it arrives, and **⋯ → Save and mark unread** also leaves it unread. Saved lists items under **Due now** and **Later**, and filters them
by label (**To-do**, **Follow up** or **Keep**) or shows **Completed** ones. Saving a completed message again moves it back out of Completed with its label. In a
private chat with just you and one of your agents running in this app, you can
also ask the agent to save a note, or a message you can both read, with an
optional due time and label. While a
decisions provider can answer (Builderlab with decisions, the default when
signed in, or one set up under **Settings → Buzz → Decisions API**), saving a
message with the bookmark, **Save and mark unread** or **Remind me**, or saving
again a completed one that has no label, sends up to 4,000 characters of its text to
that provider to pick the label and, when it's confident, a reminder time. A
label or time you chose stays. Saves from direct messages, Solo chats and system
channels are never sent. Without a provider, in those channels, or when it fails
or isn't sure, the item shows **No label** and appears only under **All**, as
does an item filed under a label this version doesn't offer; change its label
from the chip on its row. Saved items are stored encrypted on your relay so only
you can read them, and sync across your devices.

## Smart routing

Smart routing is a bundled plugin, off by default. Turn it on in **Settings →
Plugins → Manage plugins**. It routes only while a decisions provider is set up
under **Settings → Buzz → Decisions API** (such as Builderlab with decisions or
a TypeSafe key); **Settings → Plugins → Smart routing** shows whether it is
routing or waiting for a provider.

When you send an untagged message in a channel, Smart routing can pick one of
your running local agents in that channel and deliver your message to it
without editing what you sent, marked by an arrow and the agent's avatar beside
the timestamp. For top-level messages (tagged or untagged), it also decides
whether the reply goes at the top level or in a thread; replies inside a thread
stay in that thread. Open **⋯ → Smart routing** on a routed message to inspect
the decision; agents can read recent decisions with `smart_routing_log`.

## Connecting other tools

- **The `buzz` CLI** comes with the desktop app. `buzz auth desktop pair` asks
  you to **Allow** it, and then it can read and post as you.
- **External apps** connect from the app's side: you approve them in Buzz, for
  one community and agent, and they get that agent's full access. Approve only
  setups you started.
- **Settings → Security** and **Settings → External apps** list connections and
  revoke them.
- **Webhooks** post another service's events, such as PagerDuty incidents,
  into channels as cards. A card can carry action buttons, such as
  **Acknowledge** and **Resolve** on a PagerDuty incident, which run as you
  through the community's sign-in server. Where a community runs a webhook
  gateway, the **Webhooks** page lists them, and its **Create a webhook**
  keyboard shortcut creates one and shows its URL. In **Advanced formatting**,
  preview a **Message data expression** with a sample payload before creating
  the webhook. Open a webhook you own to edit its expressions, reset its
  signing secret or delete it. The **Webhooks** button in a channel's header
  chooses which integrations post there and filters them. Both need Buzz
  desktop, and creating a webhook needs the community to have a sign-in server.

## Troubleshooting

### Inspect the Buzz window on macOS

On macOS 13.3 or later, local development builds and tagged beta releases
(`-beta.N`) can opt in to Safari Web Inspector. The **Beta** update channel
serves preview builds (`-preview.N`), where the switch is unavailable.

Open **Settings → Security** and turn on **Allow Safari Web Inspector**.
Select the main Buzz window from Safari's **Develop** menu. Turn the switch
off or quit Buzz to end access.

### Buzz asks for FFmpeg when I upload a file

On macOS or Windows, select **Install** when a video, voice note or audio file needs FFmpeg.
For a HEIC photo, select **Install or update** to get FFmpeg 8 or newer.
Buzz uses Homebrew on macOS and Windows App Installer (winget) on Windows. Approve any system prompt. When installation
finishes, Buzz retries the selected file automatically.

On Linux, in a browser, or in a detached Huddle window, install or update FFmpeg on the
computer running Buzz, then select **Retry upload**.

### An agent ignores a mention

1. **Is it yours?** It won't do work for anyone but its owner.
2. **Was it notified?** Mention it from the **@** picker. It must be a member
   of the conversation.
3. **Is it running?** A local agent needs its owner's desktop app open. A grey
   avatar means it isn't. A message saying it couldn't finish gives the
   reason, and its **Activity** tab shows what happened.
4. **Is the harness set up?** Check its sign-in or API key in **Harness
   defaults**.
5. **For a workflow or a watch**, the workflow's **Runs** tab or the agent's
   **Attention** tab shows what happened.
6. **In a DM you're not in**, a desktop agent still answers mentions, but allow
   about a minute. It reads that DM as itself, which gives you no access to it.

### Can't open, sign in or connect

- **Buzz couldn't open** or **Buzz stopped working**: **Reload** or **Restart
  Buzz**. Messages and settings are safe.
- **Signed out, but some saved plugin credentials couldn't be removed**: the
  sign-out finished. Those credentials stay unavailable, even if you sign in
  again, and Buzz tries to remove them each time it opens. Allow access to
  the OS credential store and reopen Buzz.
- **Signed out, but some saved plugin credentials may not have been removed**:
  the sign-out finished, but some plugin credentials couldn't be removed, and
  Buzz won't try again. Saved plugin credentials stay unavailable until Buzz
  opens again; after that, restored storage or a later sign-in could make
  them usable.
- **Sign out of Buzz didn't finish**. Buzz stops before opening the account.
  Close other copies, allow access to the OS credential store and open Buzz
  again to retry.
- If **another sign-out interrupted your erase**, Buzz left data in place
  to protect a newer sign-in. Reopen Buzz and choose **Sign out and erase**
  again if you still want to remove the local data.
- **Buzz needs a newer version of macOS**: the Mac's web engine is older than
  Safari 17.4. Install every update in Software Update, including Safari on
  macOS 12 or 13, then reopen Buzz.
- **Having trouble connecting**: the conversation you have open says so in a
  small line above its message box. The same line shows in the sidebar list,
  in a conversation that is still loading and on Messages with nothing
  selected, when those can't load. Buzz keeps retrying on its own, and saved
  conversations stay readable meanwhile.
- **Refused by a community**: the notice says what to do, such as sign in,
  switch accounts, or ask an admin for access.
- **Asked to sign in again after a wake or a short outage**: if Buzz couldn't
  check a saved sign-in, it keeps it and tries again, and the notice says when
  secure storage or the clock needs attention. The first **Sign in again**
  checks the saved sign-in once more before it opens the browser.
- **Asked to sign in again often**: **Recent sign-in events** in **Settings →
  Identity** lists recent sign-ins that expired, were ended by the server or
  were signed out on this device, saved sign-ins this computer couldn't use
  (its secure key was missing or refused, or the server changed how it signs
  you in), and sign-in checks that couldn't finish, with why when Buzz knows.
  A failed check less than a day after the last one listed is merged into that
  entry, which keeps its time and reason, unless a sign-in ended in between.
  Each ending is listed once, however many Buzz windows saw it, after Buzz
  removes that sign-in from this device; while a sign-out couldn't finish, the
  list stays beside **Try again**. A saved sign-in this computer couldn't use
  is listed when Buzz first finds it, unless it had already ended, and stays
  saved until you sign in again or sign out. The list holds times and reasons,
  plus a random id for each saved sign-in it couldn't use, and removing your
  key from this device clears it.
- **Sign-in check couldn't finish**: **Check again** tries once more. After a
  network or clock problem, your sign-in is still saved on this device; for a
  clock problem, check your device's date and time settings first. After a
  secure storage problem, Buzz couldn't check for a saved sign-in: check your
  system's credential permissions, or close another Buzz instance, first.
- **Asked to sign in again on macOS**: some organization builds tie sign-in to
  a device key. If that key is missing, or the organization keeps refusing it,
  sign in again. A request for a recent sign-in before a sensitive action does
  not end the session. Not available with device-bound sign-in: the hosted
  browser, Decisions, voice transcription, Communities management, Known
  Communities, Remote Agents and the Apps control plane.

### A conversation change didn't send

- Retry a failed reaction with **Retry reaction** on its message.
- For an expired member invitation, add the person again from **People**.
- If a new chat's opening message didn't send, use **Retry** on it. After 15
  minutes it can't be sent, so send a new message instead. An agent that
  can't be made Admin keeps its current role; make it Admin from **Chat
  access**.
- **Clearing sends too old to retry**: this device had too many unsent
  changes. Buzz clears old reactions and other changes that carry no text,
  then you can send again. Failed messages and edits stay until you retry or
  discard them in their conversation.

Diagnostics and Outbox are developer tools, not available in release builds.

### Keychain prompts (macOS)

Buzz keeps your key, your agents' keys and saved API keys in the Keychain.
Choose **Always Allow**. Prompts come back after the app is replaced by a
differently signed build. On Linux, unlock a secret service such as GNOME
Keyring.

### Notifications aren't appearing (macOS)

For the selected community, the Dock badge counts unread conversations in
Activity: mentions, direct messages and replies in threads you follow. It
hides the number while Buzz is offline. Muted conversations count only explicit
mentions of you. When the count is zero, unread messages in unmuted
conversations show a dot; turn that off with
**Settings → Notifications → Show a dot for other unread messages**. An enabled
plugin can replace the badge with its own number, and its description explains
what the number counts. Buzz still owns badge permission.

Buzz shows the system permission prompt the first time you are in the app with
a community and the Buzz window is in front. It asks this way only once on a
Mac. Alerts that arrive while the prompt is up appear if you allow within a
minute. If that prompt is declined, or left unanswered for a minute, those
alerts are dropped, macOS reports notifications as off and Buzz cannot ask
again: in **Settings → Notifications**, choose **Open System Settings** and
turn on Buzz's notifications there. Buzz rechecks when you return to it.
**Allow notifications** works only while macOS has never been asked. When an
alert can't be shown because notifications are off, Buzz reminds you, at most
once a week, with a link to the settings that turn them back on. Windows and
Linux have no permission prompt, and a browser asks only from Settings.

### Huddle voice isn't working

Check microphone permission (macOS: **System Settings → Privacy & Security →
Microphone**) and the devices in the huddle's **Audio settings**. A dropped
huddle doesn't reconnect by itself, so click the headphone button again. A
silent agent must be your running Codex agent, or a Goose agent with voice on,
and a member of the huddle.

### Buzz is using a lot of memory

Each Claude agent runs a separate process for each active conversation, and
each process starts its own copies of the MCP servers you switched on for
the agent. A conversation's process stops after 15 minutes idle. To lower the
cost, remove MCP servers your agents don't need.

### An agent can't find a command

On macOS and Linux, agents get your login shell's PATH. To pass more variables, export
`BUZZ_LOGIN_SHELL_ADDITIONAL_EXPORTS` (comma-separated names) in your shell
profile, then quit and reopen Buzz. On Windows, agents get the PATH Buzz
started with, plus `%USERPROFILE%\.local\bin`.

## Limits

- DMs hold up to nine people; agents don't count.
- No one can remove a person from a DM, but anyone in it can remove any agent.
- 10 attachments per message. Paste long text as a file.
  On the macOS desktop app, you can also paste HEIC or TIFF screenshots as
  image attachments.
- A canvas holds up to 256 KiB.
- Agents only see conversations they're in.
