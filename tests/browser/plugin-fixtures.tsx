// Installed fixture code only; app composition, manager, contributions and UI remain production.
import { newChatFixture } from "./new-chat-fixture";
import { soloRegionFixture } from "./solo-region-fixture";
import { companionPlugins } from "./companion-fixture";
import { trailingBrief, trailingCard } from "./trailing-fixture";
import { AsideWidget, type AsideSize } from "./aside-fixture";
import * as shortcutCounter from "../../examples/plugins/shortcut-counter/plugin.js";
import shortcutManifest from "../../examples/plugins/shortcut-counter/manifest.json";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import type { BundledPlugin } from "../../src/plugins/manager";
import type { Navigation } from "../../src/features/navigation/controller";
import type { PageProps } from "../../src/features/pages/service";
import type { PageNavigation } from "../../src/features/navigation/service";
import type {
  ConversationWorkspaceHandle,
  PageTabTarget,
  WorkspaceMessageTarget,
} from "../../src/features/conversation/contracts";
import type { RelayData } from "../../src/features/relay/service";
import { ModelPicker } from "../../src/features/agents/ModelPicker";
import { PanelSubview } from "../../src/features/panels/PanelSubview";
import { FolderOpenIcon, NoteIcon } from "../../src/shared/design-system/icons";
import { Dialog } from "../../src/shared/design-system/ui/Dialog";
import { Button } from "../../src/shared/design-system/ui/Button";
import type { SidebarCardBodyProps } from "../../src/features/channel-navigation/sidebar-sections-service";
import type { PanelProps } from "../../src/features/panels/service";
import type { NotificationInput } from "../../src/features/notifications/service";

const fixtureBuilds = [
  { id: "main", label: "main", status: "Passing" },
  { id: "release", label: "release/1.2", status: "Failing" },
  { id: "docs", label: "docs-refresh", status: "Passing" },
];

/** A card body that offers "Edit filter…" from its header's menu. */
function MenuCardFixture({ Row, setMenuActions }: SidebarCardBodyProps) {
  const [failingOnly, setFailingOnly] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    setMenuActions?.([
      { id: "edit", label: "Edit filter…", onSelect: () => setEditing(true) },
    ]);
    return () => setMenuActions?.([]);
  }, [setMenuActions]);
  return (
    <>
      <p>Showing: {failingOnly ? "Failing only" : "All builds"}</p>
      {fixtureBuilds
        .filter((build) => !failingOnly || build.status === "Failing")
        .map((build) => (
          <Row
            key={build.id}
            label={build.label}
            trailing={build.status}
            destination={{
              version: 1,
              kind: "page",
              pluginId: "buzz.channels",
              pageId: "channels",
            }}
          />
        ))}
      <Dialog
        open={editing}
        onOpenChange={setEditing}
        title="Edit filter"
        actions={
          <Button
            onClick={() => {
              setFailingOnly(true);
              setEditing(false);
            }}
          >
            Failing only
          </Button>
        }
      >
        <p>Choose which builds this card shows.</p>
      </Dialog>
    </>
  );
}

function DrillInFixture({ target, context }: PanelProps) {
  const [log, setLog] = useState(false);
  const [model, setModel] = useState("");
  return (
    <>
      <p>Wrong match</p>
      {target.endsWith("/model-settings") && (
        <div style={{ padding: "14rem 0 20rem" }}>
          <ModelPicker
            models={Array.from({ length: 9 }, (_, i) => ({
              id: `gpt-6.${i}`,
              label: `GPT-6.${i} Codex`,
              description:
                "Fast, go-to model for coding and everyday work, with extra context.",
            }))}
            value={model}
            defaultModel="gpt-6.2"
            defaultLabel="Codex default"
            onChange={setModel}
          />
        </div>
      )}
      <input aria-label="Panel draft" defaultValue="" />
      <button
        type="button"
        onClick={(event) => {
          event.currentTarget.focus();
          context?.push?.(`${target}:detail`);
        }}
      >
        Open child detail
      </button>
      <button
        type="button"
        onClick={(event) => {
          event.currentTarget.focus();
          setLog(true);
        }}
      >
        Open local log
      </button>
      {log && (
        <PanelSubview
          title="Fixture log"
          backLabel="Back to detail"
          onBack={() => setLog(false)}
        >
          <p>Log contents</p>
        </PanelSubview>
      )}
    </>
  );
}

declare global {
  interface Window {
    fixtureLinkSetup?: (status: "checking" | "ready" | "needs-setup") => void;
    stalePanelClose?: () => void;
    fixtureNavigation?: Navigation;
    fixtureNotify?: (input: NotificationInput) => Promise<boolean>;
    /** Adds or removes the reader's aside in place; undefined follows the route. */
    fixtureAside?: (size: AsideSize | null | undefined) => void;
    fixtureReplyHold?: (held: boolean) => void;
    /** Set when the workspace refused the card's Open source message. */
    fixtureOpenSourceRefused?: true;
    fixturePageBroken?: boolean;
    fixtureSidebarWorkIconThrows?: boolean;
    fixtureSidebarRecovery?: boolean;
    /** Adds a tall sidebar card registered without a header. */
    fixtureHeaderlessCard?: boolean;
    /** Adds headerless and titled sidebar cards registered with `padding: false`. */
    fixtureUnpaddedCards?: boolean;
    /** Adds a sidebar card whose body puts an item in its header's menu. */
    fixtureMenuCard?: boolean;
    delayFixture?: { started: boolean; release?: () => void };
    stopFixtureDependency?: () => Promise<void>;
    startFixtureDependency?: () => void;
    capturedPendingRequest?: PageNavigation | undefined;
    pendingMounted?: boolean;
    fixtureRelay?: RelayData;
    fixtureReload?: { commands: number; mounts: number };
    revocationProbe?: "complete" | "resolve";
    revocationAccepted?: boolean;
    fixtureMessageLinks?: {
      mode: "match" | "decline" | "fail" | "invalid" | "hold";
      seen: unknown[];
      signal?: AbortSignal;
      release?: () => void;
    };
  }
}
declare module "@deepseek-ai/cordis" {
  interface Context {
    fixtureConnection: object;
  }
}
function PendingDestination({ navigation }: PageProps) {
  useEffect(() => {
    if (!navigation) return;
    window.capturedPendingRequest = navigation;
    window.pendingMounted = true;
    return () => {
      window.pendingMounted = false;
    };
  }, [navigation]);
  return <p>Pending provider destination</p>;
}
function Notes({ close, target }: PanelProps) {
  const [text, setText] = useState("");
  useEffect(() => {
    window.stalePanelClose = close;
  }, [close]);
  return (
    <label>
      Panel note ({target})
      <input
        aria-label="Panel note"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </label>
  );
}
function Legacy() {
  const [text, setText] = useState("");
  return (
    <label>
      Legacy page draft
      <input
        aria-label="Legacy page draft"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </label>
  );
}
function RetryPage() {
  const [broken, setBroken] = useState(false);
  if (broken || window.fixturePageBroken)
    throw new Error("Fixture page render failure");
  return (
    <button type="button" onClick={() => setBroken(true)}>
      Break fixture page
    </button>
  );
}

function SidebarWorkIcon() {
  if (window.fixtureSidebarWorkIconThrows)
    throw new Error("Fixture sidebar icon failure");
  return <FolderOpenIcon aria-hidden="true" />;
}

function MessageDestinationDraft({ companion }: Pick<PageProps, "companion">) {
  const [note, setNote] = useState("");
  return (
    <>
      <p>Contributed message destination</p>
      <input
        aria-label="Destination draft"
        value={note}
        onChange={(event) => setNote(event.currentTarget.value)}
      />
      {companion}
    </>
  );
}

// A plugin that owns chips in the draft: attach, revise and remove a plan.
const chipsFixture: BundledPlugin = {
  manifest: { id: "fixture.chips", name: "Plan chips", apiVersion: 1 },
  enabledByDefault: false,
  module: {
    inject: ["conversation"],
    apply(ctx) {
      ctx.conversation.registerAccessory({
        id: "plans",
        title: "Plans",
        chip: {
          icon: () => <NoteIcon size={14} />,
          component: ({ chip, remove, close }) => (
            <div data-chip-popover>
              <p>{chip.context}</p>
              <button type="button" onClick={close}>
                Done
              </button>
              <button type="button" onClick={() => void remove()}>
                Remove plan
              </button>
            </div>
          ),
        },
        component: ({ chips }) =>
          chips ? (
            <button
              type="button"
              onClick={() =>
                chips.list.some((chip) => chip.id === "launch")
                  ? chips.update({
                      id: "launch",
                      label: "Launch plan v2",
                      context: "Revised launch plan",
                    })
                  : chips.insert({
                      id: "launch",
                      label: "Launch plan",
                      context: "Ship the launch plan",
                    })
              }
            >
              {chips.list.length ? "Revise plan" : "Attach plan"}
            </button>
          ) : null,
      });
    },
  },
};

// A page that claims message links; with offerThreadOpens it is also offered
// the threads the reader opens.
function messageLinkFixture(
  id: string,
  name: string,
  offerThreadOpens: boolean,
): BundledPlugin {
  return {
    manifest: {
      id,
      name,
      apiVersion: 1,
    },
    enabledByDefault: false,
    module: {
      inject: ["pages"],
      apply(ctx) {
        const control: NonNullable<Window["fixtureMessageLinks"]> = {
          mode: "match",
          seen: [],
        };
        window.fixtureMessageLinks = control;
        ctx.pages.register({
          id: "message",
          title: "Message link fixture",
          companion: true,
          component: function MessageDestination({ companion, navigation }) {
            const target = navigation?.target;
            const messageId = target?.kind === "page" && target.route?.params;
            if (typeof messageId !== "string")
              return <p role="alert">This message address is invalid.</p>;
            return (
              <MessageDestinationDraft key={messageId} companion={companion} />
            );
          },
          route: {
            version: 1,
            validate: (params) => typeof params === "string",
            ...(offerThreadOpens && { offerThreadOpens }),
            async resolveMessageLink(link, signal) {
              control.seen.push(link);
              control.signal = signal;
              if (control.mode === "decline") return undefined;
              if (control.mode === "fail")
                throw new Error("Fixture declined with error");
              if (control.mode === "invalid") return { scope: null };
              if (control.mode === "hold")
                await new Promise<void>((release) => {
                  control.release = release;
                });
              return link.messageId;
            },
          },
        });
      },
    },
  };
}

export const fixturePlugins: readonly BundledPlugin[] = [
  {
    manifest: { id: "fixture.toolbar", name: "Toolbar fixture", apiVersion: 1 },
    enabledByDefault: false,
    module: {
      inject: ["navigationToolbar"],
      apply(ctx) {
        for (let index = 1; index <= 24; index++) {
          ctx.navigationToolbar?.register({
            id: `tool-${index}`,
            title: `Tool ${index}`,
            icon: <FolderOpenIcon />,
            content: () => <p>Plugin panel {index}</p>,
          });
        }
      },
    },
  },
  chipsFixture,
  messageLinkFixture("fixture.message-link", "Message link fixture", true),
  messageLinkFixture(
    "fixture.message-link-only",
    "Message link only fixture",
    false,
  ),
  soloRegionFixture,
  newChatFixture,
  {
    manifest: {
      id: "fixture.details-policy",
      name: "Details policy fixture",
      apiVersion: 1,
    },
    module: {
      inject: ["conversation"],
      apply(ctx) {
        // Opens only messages written for it, so other journeys are unchanged:
        // each kind of conversation opens its own prefix.
        const prefixes = {
          channel: "Policy brief",
          solo: "Solo policy brief",
          dm: "DM policy brief",
        };
        ctx.conversation.registerDetailsPolicy({
          id: "policy-brief",
          title: "Policy briefs",
          opensByDefault: (message, { conversationKind }) =>
            message.content.startsWith(prefixes[conversationKind])
              ? true
              : undefined,
        });
      },
    },
  },
  {
    manifest: {
      id: "fixture.row-button",
      name: "Row button fixture",
      apiVersion: 1,
    },
    module: {
      inject: ["panels"],
      apply(ctx) {
        const params = new URL(location.href).searchParams;
        if (!params.has("channel-row-button")) return;
        // The menu item and the row button have their own eligibility:
        // channels in row-button-off keep the item but lose the button.
        const off = params.getAll("row-button-off");
        ctx.panels.register({
          id: "row-button-panel",
          title: "New sketch",
          matches: () => false,
          channelPlacement: "side",
          channelMenu: {
            label: "New sketch",
            eligible: () => !params.has("row-button-ineligible"),
            rowButton: {
              text: "Sketch",
              eligible: (channel) => !off.includes(channel.id),
            },
          },
          component: ({ target }) => (
            <p data-fixture-row-button-panel={target}>
              New sketch for {target}
            </p>
          ),
        });
      },
    },
  },
  {
    manifest: {
      id: "fixture.notices",
      name: "Notice fixture",
      apiVersion: 1,
    },
    enabledByDefault: false,
    module: {
      apply(ctx) {
        const notices = ctx.reflect.get("notices");
        void notices
          ?.show({
            title: "Let Fixture delete a.txt?",
            actions: [
              { id: "once", label: "Allow once", prominent: true },
              { id: "deny", label: "Deny" },
            ],
          })
          .then((answer) =>
            notices.show({ title: `Answered ${answer ?? "nothing"}` }),
          );
        void notices?.show({ title: "Fixture is waiting" });
      },
    },
  },
  {
    manifest: {
      id: "fixture.provider",
      name: "Provider fixture",
      apiVersion: 1,
    },
    enabledByDefault: false,
    module: {
      inject: ["agents"],
      apply(ctx) {
        const state = { readiness: "ready" as const };
        ctx.agents.register({
          id: "sample",
          title: "Fixture provider",
          defaults: () => ({ config: {} }),
          provider: {
            snapshot: () => state,
            subscribe: () => () => {},
            check() {},
            DialogBody: ({ onClose }) => (
              <button type="button" onClick={onClose}>
                Done
              </button>
            ),
          },
        });
      },
    },
  },
  {
    manifest: {
      id: "fixture.sidebar-rows",
      name: "Host row fixture",
      apiVersion: 1,
    },
    enabledByDefault: false,
    module: {
      apply(ctx) {
        let exported = "";
        const listeners = new Set<() => void>();
        const subscribe = (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        };
        const recordExport = (value: string) => {
          exported = value;
          for (const listener of listeners) listener();
        };
        function DecoratedRow({ children }: { children: React.ReactNode }) {
          const last = useSyncExternalStore(subscribe, () => exported);
          return (
            <div
              data-plugin-row="decorated"
              data-plugin-row-exported={last || undefined}
              title="Tracked by this plugin"
            >
              {children}
            </div>
          );
        }
        ctx.reflect.get("sidebarRows")?.register({
          version: 1,
          id: "rows",
          render: (row, Default) =>
            row.id === "beta" ? (
              <DecoratedRow>{Default}</DecoratedRow>
            ) : (
              Default
            ),
          sortModes: [
            {
              id: "reverse",
              label: "Reverse name",
              compare: (a, b) => b.label.localeCompare(a.label),
            },
          ],
          sortModifiers: [
            {
              id: "beta-first",
              label: "Beta first",
              compare: (a, b) =>
                Number(b.id === "beta") - Number(a.id === "beta"),
            },
          ],
          menuItems: (row) => [
            {
              id: "export-text",
              label: "Text file",
              icon: <FolderOpenIcon size={14} />,
              group: [
                { id: "example.export", label: "Export" },
                { id: "formats", label: "Formats" },
              ],
              onSelect: () => recordExport(`${row.id}:text`),
            },
            {
              id: "export-calendar",
              label: "Calendar events",
              icon: <FolderOpenIcon size={14} />,
              group: [
                { id: "example.export", label: "Export" },
                { id: "formats", label: "Formats" },
              ],
              onSelect: () => recordExport(`${row.id}:calendar`),
            },
            {
              id: "export-summary",
              label: "Summary",
              icon: <FolderOpenIcon size={14} />,
              group: [
                { id: "example.export", label: "Export" },
                { id: "single", label: "Single" },
              ],
              onSelect: () => recordExport(`${row.id}:summary`),
            },
          ],
        });
      },
    },
  },
  {
    manifest: {
      id: "fixture.sidebar-sections",
      name: "Sidebar section fixture",
      apiVersion: 1,
    },
    module: {
      apply(ctx) {
        const rows = [
          {
            id: "work",
            label: "Queue",
            badge: "New",
            count: 2,
            status: "Active",
          },
        ];
        const listeners = new Set<() => void>();
        ctx.reflect.get("sidebarSections")?.register({
          version: 1,
          id: "work",
          title: "Workspace",
          icon: <SidebarWorkIcon />,
          rows: {
            snapshot: () => rows,
            subscribe(listener) {
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
          },
          select: () => ({
            version: 1,
            kind: "page",
            pluginId: "buzz.channels",
            pageId: "channels",
          }),
        });
        const reviewRows = [{ id: "review", label: "Review queue item" }];
        ctx.reflect.get("sidebarSections")?.register({
          version: 1,
          id: "review",
          title: "Review queue",
          icon: <FolderOpenIcon aria-hidden="true" />,
          rows: {
            snapshot: () => reviewRows,
            subscribe: () => () => {},
          },
          select: () => ({
            version: 1,
            kind: "page",
            pluginId: "buzz.channels",
            pageId: "channels",
          }),
        });
        if (window.fixtureHeaderlessCard)
          ctx.reflect.get("sidebarSections")?.registerCard?.({
            id: "agenda",
            title: "Agenda",
            header: false,
            component: AgendaCardFixture,
          });
        if (window.fixtureMenuCard)
          ctx.reflect.get("sidebarSections")?.registerCard?.({
            id: "builds",
            title: "Builds",
            component: MenuCardFixture,
          });
        if (window.fixtureUnpaddedCards) {
          ctx.reflect.get("sidebarSections")?.registerCard?.({
            id: "bleed-scene",
            title: "Scene",
            header: false,
            padding: false,
            component: () => (
              <div
                data-bleed-body="headerless"
                style={{
                  minHeight: "7rem",
                  background: "var(--surface-sidebar-selected)",
                  color: "var(--text-sidebar-selected)",
                  padding: "var(--space-3)",
                }}
              >
                Headerless bleed
              </div>
            ),
          });
          ctx.reflect.get("sidebarSections")?.registerCard?.({
            id: "bleed-titled",
            title: "Live preview",
            padding: false,
            component: () => (
              <div
                data-bleed-body="titled"
                style={{
                  minHeight: "6rem",
                  background: "var(--surface-sidebar-selected)",
                  color: "var(--text-sidebar-selected)",
                  padding: "var(--space-3)",
                }}
              >
                Titled bleed
              </div>
            ),
          });
        }
      },
    },
  },
  {
    manifest: {
      id: "fixture.page-placement",
      name: "Page placement fixture",
      apiVersion: 1,
    },
    enabledByDefault: false,
    module: {
      inject: ["pages"],
      apply(ctx) {
        for (const [id, title, placement] of [
          ["wide", "A deliberately long topbar destination", "topbar"],
          ["tool", "Toolbar destination", "toolbar"],
        ] as const)
          ctx.pages.register({
            id,
            title,
            placement,
            primary: true,
            component: () => <h1>{title}</h1>,
          });
        // Listed in the Messages sidebar, with no sidebar of its own.
        ctx.pages.register({
          id: "listed",
          title: "Listed destination",
          primary: true,
          component: () => <h1>Listed destination</h1>,
        });
        ctx.pages.register({
          id: "sidebar",
          title: "Sidebar playground",
          primary: true,
          component: () => <h1>Sidebar playground</h1>,
          sidebar: ({ target, children }) => {
            if (window.fixtureSidebarRecovery)
              throw new Error("Fixture page render failure");
            return (
              <div className="shell-sidebar-default">
                <aside
                  aria-label="Fixture sidebar"
                  className="flex h-full min-h-0 flex-col gap-3 bg-surface-panel p-3 text-standard"
                >
                  <p>
                    Target:{" "}
                    {target.kind === "page" ? target.pageId : target.kind}
                  </p>
                  <button type="button" tabIndex={0}>
                    Fixture sidebar action
                  </button>
                  {children}
                </aside>
              </div>
            );
          },
        });
        if (window.fixtureSidebarRecovery)
          for (let index = 1; index <= 12; index += 1)
            ctx.pages.register({
              id: `recovery-${index}`,
              title: `Recovery entry ${String(index).padStart(2, "0")}`,
              primary: true,
              component: () => <h1>Recovery destination</h1>,
            });
      },
    },
  },
  {
    manifest: {
      id: "fixture.notifications",
      name: "Notification fixture",
      apiVersion: 1,
    },
    module: {
      inject: ["notifications"],
      apply(ctx) {
        const producer = ctx.notifications.register({
          id: "updates",
          label: "Fixture updates",
        });
        window.fixtureNotify = producer.submit;
      },
    },
  },
  {
    manifest: {
      id: "fixture.dependency",
      name: "Dependency fixture",
      apiVersion: 1,
    },
    module: {
      apply(ctx) {
        const start = () =>
          ctx.plugin((child) => {
            child.provide("fixtureConnection", {});
          });
        let provider = start();
        window.stopFixtureDependency = async () => {
          await provider.dispose();
        };
        window.startFixtureDependency = () => {
          provider = start();
        };
      },
    },
  },
  {
    manifest: { id: "fixture.pending", name: "Pending fixture", apiVersion: 1 },
    module: {
      inject: ["pages", "fixtureConnection", "relay"],
      apply(ctx) {
        window.fixtureRelay = ctx.relay;
        ctx.pages.register({
          id: "pending",
          title: "Pending fixture",
          primary: true,
          handlesNavigation: true,
          component: PendingDestination,
        });
      },
    },
  },
  {
    manifest: { id: "fixture.session", name: "Session fixture", apiVersion: 1 },
    module: {
      inject: ["pages", "relay", "conversation", "navigation"],
      apply(ctx) {
        const relay = ctx.relay;
        window.fixtureRelay = relay;
        function SessionPage({ navigation }: PageProps) {
          const connection = useSyncExternalStore(
            relay.subscribe,
            relay.snapshot,
          );
          const bound = navigation?.forSession(relay, connection);
          return connection.status === "ready" ? (
            <PendingDestination
              key={`${connection.scope}:${connection.generation}`}
              navigation={bound}
            />
          ) : (
            <p>Session pending reconnect</p>
          );
        }
        function ThreadFocusPage({ navigation }: PageProps) {
          const connection = useSyncExternalStore(
            relay.subscribe,
            relay.snapshot,
          );
          const Tabs = ctx.conversation.ui.Tabs;
          const target = navigation?.target;
          const threadId =
            target?.kind === "page" ? target.route?.params : undefined;
          useEffect(() => {
            navigation?.complete({ status: "opened" });
          }, [navigation]);
          if (
            connection.status !== "ready" ||
            !Tabs ||
            typeof threadId !== "string"
          )
            return null;
          return (
            <Tabs
              id="focus-fixture"
              session={connection.session}
              scope={connection.scope}
              label="Focus fixture"
            >
              {(open) => (
                <>
                  <input aria-label="Page draft" />
                  <button
                    type="button"
                    onClick={() => open({ channelId: "beta", threadId })}
                  >
                    Open cold thread
                  </button>
                </>
              )}
            </Tabs>
          );
        }
        function ReaderPage({ navigation }: PageProps) {
          const [request, setRequest] = useState<{
            opening: AbortSignal | undefined;
            signal: AbortSignal;
          }>();
          const connection = useSyncExternalStore(
            relay.subscribe,
            relay.snapshot,
          );
          const Workspace = ctx.conversation.ui.Workspace;
          const route = navigation?.target;
          const opening = navigation?.signal;
          const params =
            route?.kind === "page"
              ? (route.route?.params as PageTabTarget & {
                  trailing?: "none" | "short" | "long";
                  aside?: AsideSize;
                  hold?: boolean;
                  embeddedChannel?: string;
                  /** The message the trailing card is about. */
                  source?: WorkspaceMessageTarget;
                  /** Each item gets its own workspace, as an item page does. */
                  item?: string;
                })
              : undefined;
          // A page confirming its target holds replies until it releases them.
          const [innerHold, setInnerHold] = useState(true);
          const [replyHold, setReplyHold] = useState<boolean>();
          useEffect(() => {
            window.fixtureReplyHold = setReplyHold;
            return () => {
              delete window.fixtureReplyHold;
            };
          }, []);
          const held =
            ctx.conversation.workspaceSlots?.replyHold === true &&
            (replyHold ?? !!params?.hold);
          const embeddedChannel = params?.embeddedChannel;
          const trailing = params?.trailing;
          // A plugin adds or removes its aside in place, as its content arrives.
          const [shownAside, setShownAside] = useState<AsideSize | null>();
          // The page's own control drives the aside, as the contract asks.
          const [asideOpen, setAsideOpen] = useState(true);
          const [asideFloating, setAsideFloating] = useState<boolean>();
          useEffect(() => {
            window.fixtureAside = setShownAside;
            return () => {
              delete window.fixtureAside;
            };
          }, []);
          const asideSize =
            shownAside === undefined
              ? params?.aside
              : (shownAside ?? undefined);
          // The route's own target, kept stable across renders.
          const target = useMemo(() => {
            if (!params) return undefined;
            const {
              trailing: _,
              aside: __,
              hold: ___,
              item: ____,
              source: _____,
              embeddedChannel: ______,
              ...target
            } = params;
            return target;
          }, [params]);
          // Approving removes the card in place, as a plugin's own card does.
          const [approved, setApproved] = useState<string>();
          const workspace = useRef<ConversationWorkspaceHandle>(null);
          const source = params?.source;
          const card = useMemo(
            () =>
              trailing &&
              trailing !== approved &&
              trailingCard(
                trailingBrief(trailing),
                () => setApproved(trailing),
                source &&
                  (() => {
                    if (!workspace.current?.openMessage(source))
                      window.fixtureOpenSourceRefused = true;
                  }),
              ),
            [trailing, approved, source],
          );
          useEffect(() => {
            if (connection.status === "ready" && Workspace && params)
              navigation?.complete({ status: "opened" });
          }, [connection.status, Workspace, params, navigation]);
          if (connection.status !== "ready" || !Workspace || !params)
            return null;
          return (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                height: "100%",
              }}
            >
              <button
                type="button"
                onClick={() =>
                  flushSync(() =>
                    setRequest({
                      opening,
                      signal: new AbortController().signal,
                    }),
                  )
                }
              >
                Jump retained transcript
              </button>
              {asideSize && (
                <button
                  type="button"
                  aria-expanded={asideOpen}
                  data-aside-floating={asideFloating}
                  onClick={() => setAsideOpen(!asideOpen)}
                >
                  {asideOpen ? "Hide plan" : "Show plan"}
                </button>
              )}
              <div style={{ flex: 1, minHeight: 0 }}>
                <Workspace
                  id={
                    params.item
                      ? `reader-fixture:${params.item}`
                      : "reader-fixture"
                  }
                  session={connection.session}
                  scope={connection.scope}
                  label="Transcript fixture"
                  body={
                    embeddedChannel
                      ? () => (
                          <div
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              flex: 1,
                              minHeight: 0,
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => setInnerHold(false)}
                            >
                              Confirm reader
                            </button>
                            <Workspace
                              id="inner-reader"
                              embedded
                              session={connection.session}
                              scope={connection.scope}
                              label="Embedded conversation"
                              target={{ channelId: embeddedChannel }}
                              replyHold={innerHold}
                            />
                          </div>
                        )
                      : undefined
                  }
                  target={target as PageTabTarget}
                  ref={workspace}
                  {...(held ? { replyHold: true } : {})}
                  {...(card ? { trailing: card } : {})}
                  {...(asideSize
                    ? {
                        aside: <AsideWidget size={asideSize} />,
                        asideOpen,
                        onAsideOpenChange: setAsideOpen,
                        onAsideFloatingChange: setAsideFloating,
                      }
                    : {})}
                  latestRequest={
                    request && request.opening === opening
                      ? request.signal
                      : navigation?.traversal
                        ? undefined
                        : opening
                  }
                />
              </div>
            </div>
          );
        }
        ctx.pages.register({
          id: "reader",
          title: "Transcript fixture",
          layout: "workspace",
          handlesNavigation: true,
          route: {
            version: 1,
            validate: (params) =>
              !!params && typeof params === "object" && "channelId" in params,
          },
          component: ReaderPage,
          sidebar: ({ target }) => (
            <button
              type="button"
              onClick={() => void ctx.navigation.open(target)}
            >
              Reselect transcript
            </button>
          ),
        });
        ctx.pages.register({
          id: "thread-focus",
          title: "Thread focus fixture",
          primary: true,
          handlesNavigation: true,
          route: {
            version: 1,
            validate: (params) => typeof params === "string",
          },
          component: ThreadFocusPage,
        });
        ctx.pages.register({
          id: "session",
          title: "Session fixture",
          primary: true,
          handlesNavigation: true,
          component: SessionPage,
        });
      },
    },
  },
  {
    manifest: { id: "fixture.delayed", name: "Delayed fixture", apiVersion: 1 },
    module: {
      inject: ["pages", "agents"],
      async apply(ctx) {
        const gate = window.delayFixture;
        if (gate)
          await new Promise<void>((resolve) => {
            gate.started = true;
            gate.release = resolve;
          });
        const state = { readiness: "ready" as const };
        ctx.agents.register({
          id: "provider",
          title: "Delayed provider",
          defaults: () => ({ config: {} }),
          provider: {
            snapshot: () => state,
            subscribe: () => () => {},
            check() {},
            DialogBody: () => <p>Delayed provider controls</p>,
          },
        });
        ctx.pages.register({
          id: "slow",
          title: "Delayed fixture",
          primary: true,
          component: () => <p>Delayed destination presented</p>,
        });
      },
    },
  },
  { manifest: { ...shortcutManifest, apiVersion: 1 }, module: shortcutCounter },
  {
    manifest: {
      id: "fixture.navigation",
      name: "Navigation fixture",
      apiVersion: 1,
    },
    module: {
      inject: ["pages", "navigation"],
      apply(ctx) {
        window.fixtureNavigation = ctx.navigation;
        // Run in the contribution notification itself, before React unmount cleanup.
        ctx.effect(() =>
          ctx.pages.subscribe(() => {
            const request = window.capturedPendingRequest;
            if (
              !request ||
              !window.revocationProbe ||
              ctx.pages
                .snapshot()
                .some((page) => page.key === "fixture.pending/pending")
            )
              return;
            window.revocationAccepted =
              window.revocationProbe === "complete"
                ? request.complete({ status: "opened" })
                : request.resolve({
                    version: 1,
                    kind: "settings",
                    section: "appearance",
                  });
            delete window.revocationProbe;
          }),
        );
        ctx.pages.register({
          id: "retry",
          title: "Retry fixture",
          primary: true,
          component: RetryPage,
        });
      },
    },
  },
  {
    manifest: { id: "fixture.notes", name: "Notes fixture", apiVersion: 1 },
    module: {
      inject: ["panels", "pages"],
      apply(ctx) {
        // Order -10 on purpose: a global resolve(target) launcher bug must hit this instead.
        ctx.panels.register({
          id: "catch-all",
          title: "Wrong panel",
          matches: () => true,
          order: -10,
          component: DrillInFixture,
        });
        ctx.panels.register({
          id: "notes",
          title: "Notes",
          matches: () => false,
          launcher: { icon: "/bestie.png", target: "not-an-agent-api" },
          component: Notes,
        });
        ctx.pages.register({
          id: "legacy",
          title: "Legacy",
          primary: true,
          component: Legacy,
        });
      },
    },
  },
  {
    manifest: {
      id: "fixture.link-setup",
      name: "Tracker previews",
      apiVersion: 1,
    },
    module: {
      inject: ["conversation", "settingsCards"],
      apply(ctx) {
        let status: "checking" | "ready" | "needs-setup" = "needs-setup";
        const listeners = new Set<() => void>();
        const set = (next: typeof status) => {
          status = next;
          for (const listener of [...listeners]) listener();
        };
        window.fixtureLinkSetup = set;
        ctx.conversation.registerLinkPreview({
          id: "tracker",
          title: "Tracker",
          matches: (url) => new URL(url).host === "tracker.example",
          order: 0,
          status: () => status,
          subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          settings: "setup",
          component: ({ url, dismiss }) => (
            <p data-tracker-card>
              Tracker issue {new URL(url).pathname}
              {dismiss ? (
                <button
                  type="button"
                  aria-label="Remove preview"
                  onClick={() => void dismiss()}
                >
                  Remove
                </button>
              ) : null}
            </p>
          ),
        });
        // A web-card stand-in the composer draws for a draft, filling its slot.
        ctx.conversation.registerLinkPreview({
          id: "pages",
          title: "Pages",
          matches: (url) => new URL(url).host === "pages.example",
          drafts: true,
          component: ({ url, dismiss }) => (
            <p
              data-page-card
              style={{ width: "100%", height: "100%", margin: 0 }}
            >
              <a href={url}>Page {new URL(url).pathname}</a>
              {dismiss ? (
                <button
                  type="button"
                  aria-label="Remove preview"
                  onClick={() => void dismiss()}
                >
                  Remove
                </button>
              ) : null}
            </p>
          ),
        });
        function TrackerSetup() {
          const current = useSyncExternalStore(
            (listener) => {
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
            () => status,
          );
          return current === "ready" ? (
            <p>Signed in to Tracker</p>
          ) : (
            <button type="button" onClick={() => set("ready")}>
              Sign in to Tracker
            </button>
          );
        }
        ctx.settingsCards.register({
          id: "setup",
          title: "Tracker previews",
          group: "Plugins",
          component: TrackerSetup,
        });
      },
    },
  },
  {
    manifest: {
      id: "fixture.surface-reload",
      name: "Reload fixture",
      apiVersion: 1,
    },
    enabledByDefault: false,
    module: {
      inject: ["pages", "shortcuts"],
      apply(ctx) {
        const observed = { commands: 0, mounts: 0 };
        window.fixtureReload = observed;
        ctx.shortcuts.onReload?.(() => {
          observed.commands++;
        });
        let counts = { first: 0, second: 0 };
        const listeners = new Set<() => void>();
        const subscribe = (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        };
        const bump = (which: keyof typeof counts) => {
          counts = { ...counts, [which]: counts[which] + 1 };
          for (const listener of [...listeners]) listener();
        };
        function ReloadSurface({
          which,
          title,
          navigation,
        }: {
          which: keyof typeof counts;
          title: string;
          navigation?: PageNavigation;
        }) {
          useEffect(() => {
            observed.mounts++;
          }, []);
          const snapshot = useSyncExternalStore(subscribe, () => counts);
          const [consume, setConsume] = useState(true);
          const [draft, setDraft] = useState("");
          const consumeRef = useRef(consume);
          consumeRef.current = consume;
          useEffect(
            () =>
              navigation?.onReload?.(() => {
                if (!consumeRef.current) return false;
                bump(which);
                return true;
              }),
            [navigation, which],
          );
          return (
            <section>
              <h1>{title}</h1>
              <output>
                {`First reloads: ${snapshot.first}; Second reloads: ${snapshot.second}`}
              </output>
              <label>
                <input
                  type="checkbox"
                  checked={consume}
                  onChange={(event) => setConsume(event.target.checked)}
                />
                Handle reload
              </label>
              <label>
                {`${title} draft`}
                <input
                  aria-label={`${title} draft`}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                />
              </label>
            </section>
          );
        }
        ctx.pages.register({
          id: "first",
          title: "Reload surface A",
          primary: true,
          component: ({ navigation }) => (
            <ReloadSurface
              which="first"
              title="Reload surface A"
              navigation={navigation}
            />
          ),
        });
        ctx.pages.register({
          id: "second",
          title: "Reload surface B",
          primary: true,
          component: ({ navigation }) => (
            <ReloadSurface
              which="second"
              title="Reload surface B"
              navigation={navigation}
            />
          ),
        });
      },
    },
  },
  ...companionPlugins,
];

/** A card body tall enough that a preview sized to it would show. */
function AgendaCardFixture() {
  const [prepared, setPrepared] = useState(false);
  return (
    <div className="grid gap-2 py-2">
      {["Standup", "Design review", "Planning", "Retro", "Demo"].map((item) => (
        <p key={item} className="m-0">
          {item}
        </p>
      ))}
      <label>
        <input
          type="checkbox"
          checked={prepared}
          onChange={(event) => setPrepared(event.currentTarget.checked)}
        />{" "}
        Prepared
      </label>
      <input aria-label="Agenda note" />
    </div>
  );
}
