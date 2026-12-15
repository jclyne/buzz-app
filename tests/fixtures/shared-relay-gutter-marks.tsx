import { createRoot } from "react-dom/client";
import { useMemo, useRef, useState } from "react";
import { ChannelHeaderMenu } from "../../src/bundled/channels/ChannelHeaderMenu";
import { ConversationWorkspace } from "../../src/bundled/channels/PageTabs";
import { ChannelTimeline } from "../../src/features/messages/ChannelTimeline";
import { ThreadPanel } from "../../src/features/messages/ThreadPanel";
import { createRelaySession } from "../../src/features/relay/session";
import { keypair, metadata, roster } from "../../src/features/relay/testing";
import type {
  ChannelMessage,
  ChannelSummary,
  ChannelWindow,
  Profile,
} from "../../src/features/relay/contracts";
import type {
  ThreadSnapshot,
  ThreadView,
} from "../../src/features/relay/threads";
import type { ConversationHostServices } from "../../src/features/conversation/ConversationHost";
import { Button } from "../../src/shared/design-system/ui/Button";
import { useKeyboardFocusVisibility } from "../../src/shared/design-system/useKeyboardFocusVisibility";
import { createAppearance } from "../../src/shared/theme/service";
import styles from "../../src/features/messages/Messages.module.css";
import "../../src/shared/styles/globals.css";

const params = new URLSearchParams(location.search);
const view = params.get("view") ?? "timeline";
const scrollBottom = params.has("scroll-bottom");
const appearance = createAppearance();
const initialTheme = params.get("theme");
if (initialTheme === "light" || initialTheme === "dark")
  appearance.setMode(initialTheme);

const viewer = keypair();
const relay = keypair();
const peer = keypair();
const nova = keypair();
const pixel = keypair();
const workChannelId = "work-channel";
const accessibleSourceId = "release-ops-source";
const restrictedSourceId = "restricted-private-source";

const sourceDetails = metadata(relay, accessibleSourceId, "release-ops");
const sourceRoster = roster(relay, accessibleSourceId, [
  viewer.pubkey,
  nova.pubkey,
]);
const workDetails = metadata(relay, workChannelId, "product-updates");
const workRoster = roster(relay, workChannelId, [
  viewer.pubkey,
  peer.pubkey,
  nova.pubkey,
  pixel.pubkey,
]);

const owner = createRelaySession({
  viewer: viewer.pubkey,
  relayAuthor: relay.pubkey,
  media: () => undefined,
  query: async (filters) =>
    filters.flatMap((filter) =>
      [sourceDetails, sourceRoster, workDetails, workRoster].filter((event) =>
        filter.kinds?.includes(event.kind),
      ),
    ),
});

const profileMap = new Map<string, Profile>([
  [viewer.pubkey, { name: "Avery" }],
  [peer.pubkey, { name: "Blake" }],
  [nova.pubkey, { name: "Nova", isAgent: true }],
  [pixel.pubkey, { name: "Pixel", isAgent: true }],
]);

const channelsList: { status: "ready"; channels: ChannelSummary[] } = {
  status: "ready",
  channels: [
    {
      id: workChannelId,
      name: "product-updates",
      channelType: "stream",
      members: [viewer.pubkey, peer.pubkey, nova.pubkey, pixel.pubkey],
      owners: [viewer.pubkey],
      viewerRole: "owner",
    },
    {
      id: accessibleSourceId,
      name: "release-ops",
      channelType: "stream",
      members: [viewer.pubkey, nova.pubkey],
      owners: [viewer.pubkey],
      viewerRole: "owner",
    },
  ],
};

const baseRow = (
  id: string,
  authorId: string,
  offset: number,
  content: string,
  extra: Partial<ChannelMessage> = {},
): ChannelMessage => ({
  id,
  channelId: workChannelId,
  authorId,
  createdAt: 1792152000 + offset * 60,
  content,
  mentions: [],
  participants: [],
  attachments: [],
  reactions: [],
  replyCount: 0,
  ...extra,
});

const timelineRows: ChannelMessage[] = [
  baseRow(
    "1".repeat(64),
    peer.pubkey,
    0,
    "Morning check-in: ready to review the rollout queue before lunch.",
  ),
  baseRow(
    "2".repeat(64),
    viewer.pubkey,
    1,
    "Release checklist for next week's cut",
    {
      threadTitle: true,
      replyCount: 3,
      participants: [peer.pubkey, nova.pubkey],
    },
  ),
  baseRow(
    "3".repeat(64),
    viewer.pubkey,
    2,
    "Relayed for Nova\n\nAll verification gates passed on **release-candidate-4**.\n\nAttached the signed summary report for sign-off.",
    {
      mentions: [peer.pubkey],
      attachments: [
        {
          url: "https://example.org/files/release-audit.pdf",
          kind: "file",
          name: "release-audit.pdf",
          size: 18432,
          mimeType: "application/pdf",
        },
      ],
      relayedFrom: {
        agent: nova.pubkey,
        channelId: accessibleSourceId,
        verified: true,
        notice: "Relayed for Nova",
      },
    },
  ),
  baseRow(
    "4".repeat(64),
    viewer.pubkey,
    3,
    "Relayed for Pixel\n\nDependency licenses checked with zero blockers.",
    {
      relayedFrom: {
        agent: pixel.pubkey,
        channelId: restrictedSourceId,
        verified: true,
        notice: "Relayed for Pixel",
      },
    },
  ),
  baseRow(
    "5".repeat(64),
    peer.pubkey,
    4,
    "Looks solid. I will share the changelog once staging settles.",
  ),
  baseRow(
    "6".repeat(64),
    viewer.pubkey,
    5,
    "Relayed for Nova\n\nStaging health checks green across all regions.",
    {
      relayedFrom: {
        agent: nova.pubkey,
        channelId: accessibleSourceId,
        verified: true,
        notice: "Relayed for Nova",
      },
    },
  ),
  baseRow(
    "7".repeat(64),
    peer.pubkey,
    6,
    "Great, marking this milestone ready.",
  ),
];

const threadRoot = baseRow(
  "a".repeat(64),
  peer.pubkey,
  0,
  "Coordinate final staging sign-off for release-candidate-4",
  { replyCount: 5, participants: [viewer.pubkey, nova.pubkey, pixel.pubkey] },
);
const threadBranchParent = baseRow(
  "d".repeat(64),
  viewer.pubkey,
  3,
  "Relayed for Nova\n\nRollback script dry-run completed with one follow-up.",
  {
    threadRootId: threadRoot.id,
    replyParentId: threadRoot.id,
    replyCount: 1,
    relayedFrom: {
      agent: nova.pubkey,
      channelId: accessibleSourceId,
      verified: true,
      notice: "Relayed for Nova",
    },
  },
);
const threadReplies: ChannelMessage[] = [
  ...(scrollBottom
    ? Array.from({ length: 14 }, (_, index) =>
        baseRow(
          `8${String(index).padStart(63, "0")}`,
          peer.pubkey,
          index + 1,
          `Earlier thread note ${index + 1}: verifying staging logs and rollout steps.`,
          {
            threadRootId: threadRoot.id,
            replyParentId: threadRoot.id,
          },
        ),
      )
    : []),
  baseRow(
    "b".repeat(64),
    viewer.pubkey,
    20,
    "Relayed for Nova\n\nCanary metrics look steady after 30 minutes.",
    {
      threadRootId: threadRoot.id,
      replyParentId: threadRoot.id,
      relayedFrom: {
        agent: nova.pubkey,
        channelId: accessibleSourceId,
        verified: true,
        notice: "Relayed for Nova",
      },
    },
  ),
  baseRow(
    "c".repeat(64),
    viewer.pubkey,
    21,
    "Relayed for Pixel\n\nSecurity checklist cleared for public launch.",
    {
      threadRootId: threadRoot.id,
      replyParentId: threadRoot.id,
      relayedFrom: {
        agent: pixel.pubkey,
        channelId: restrictedSourceId,
        verified: true,
        notice: "Relayed for Pixel",
      },
    },
  ),
  ...(scrollBottom
    ? [
        baseRow(
          "9".repeat(64),
          viewer.pubkey,
          22,
          "Relayed for Nova\n\nFinal rollout summary ready for review after extended load soak.",
          {
            threadRootId: threadRoot.id,
            replyParentId: threadRoot.id,
            relayedFrom: {
              agent: nova.pubkey,
              channelId: accessibleSourceId,
              verified: true,
              notice: "Relayed for Nova",
            },
          },
        ),
      ]
    : [
        threadBranchParent,
        baseRow(
          "e".repeat(64),
          viewer.pubkey,
          24,
          "Relayed for Pixel\n\nNested branch note: rollback script flag updated.",
          {
            threadRootId: threadRoot.id,
            replyParentId: threadBranchParent.id,
            relayedFrom: {
              agent: pixel.pubkey,
              channelId: restrictedSourceId,
              verified: true,
              notice: "Relayed for Pixel",
            },
          },
        ),
      ]),
  baseRow("f".repeat(64), peer.pubkey, 25, "Thanks, all clear to ship.", {
    threadRootId: threadRoot.id,
    replyParentId: threadRoot.id,
  }),
];

const timelineWindow: ChannelWindow = {
  channelId: workChannelId,
  rows: timelineRows,
  status: "ready",
  hasMore: false,
  loadingOlder: false,
  freshness: "verified",
  error: undefined,
};

const threadSnapshot: ThreadSnapshot = {
  status: "ready",
  root: threadRoot,
  replies: threadReplies,
  error: undefined,
  canLoadMore: false,
  limited: false,
  loadingMore: false,
};

const staticThreadView: ThreadView = {
  snapshot: () => threadSnapshot,
  subscribe: () => () => {},
  refresh: async () => {},
  loadMore: async () => {},
  retarget: async () => "selected",
  dispose: () => {},
};

const threadViews = new Map<string, ThreadView>([
  [threadRoot.id, staticThreadView],
]);

function threadViewFor(rootId: string): ThreadView {
  const existing = threadViews.get(rootId);
  if (existing) return existing;
  const root = timelineRows.find((row) => row.id === rootId) ?? threadRoot;
  const snapshot: ThreadSnapshot = {
    status: "ready",
    root,
    replies: [
      baseRow(
        "d".repeat(64),
        peer.pubkey,
        root.createdAt + 1,
        "Checklist signed off for release.",
        {
          threadRootId: root.id,
          replyParentId: root.id,
        },
      ),
    ],
    error: undefined,
    canLoadMore: false,
    limited: false,
    loadingMore: false,
  };
  const next: ThreadView = {
    snapshot: () => snapshot,
    subscribe: () => () => {},
    refresh: async () => {},
    loadMore: async () => {},
    retarget: async () => "selected",
    dispose: () => {},
  };
  threadViews.set(rootId, next);
  return next;
}

const session = {
  ...owner.session,
  profiles: {
    ...owner.session.profiles,
    snapshot: () => profileMap,
    subscribe: () => () => {},
    ensure: async () => {},
  },
  channels: {
    ...owner.session.channels,
    list: () => channelsList,
    subscribeList: () => () => {},
    get: (id: string) => channelsList.channels.find((c) => c.id === id),
    window: () => timelineWindow,
    subscribeWindow: () => () => {},
    open: () => () => {},
    loadOlder: () => {},
  },
  thread: (_channelId: string, rootId: string) => threadViewFor(rootId),
};

const emptyPanels = [] as const;
const readyConnection = {
  status: "ready" as const,
  session,
  scope: session.scope,
};
const host: ConversationHostServices = {
  relay: {
    snapshot: () => readyConnection,
    subscribe: () => () => {},
  } as unknown as ConversationHostServices["relay"],
  panels: {
    snapshot: () => emptyPanels,
    subscribe: () => () => {},
    resolve: () => undefined,
    open: () => false,
    handleOpenRequests: () => () => {},
  } as unknown as ConversationHostServices["panels"],
  navigation: {
    open: () => ({ status: "opened" }),
  } as unknown as ConversationHostServices["navigation"],
};

function Fixture() {
  useKeyboardFocusVisibility();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState<string>();
  const [threadOpen, setThreadOpen] = useState(true);
  const channel = useMemo(() => {
    const first = channelsList.channels[0];
    if (!first) throw new Error("Missing fixture channel");
    return first;
  }, []);

  return (
    <main
      style={{
        height: "100dvh",
        display: "flex",
        flexDirection: "column",
        padding: view === "workspace" ? 12 : 20,
        gap: 8,
        background: "var(--surface-base)",
      }}
    >
      <nav
        style={{
          display: "flex",
          gap: 8,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <Button onClick={() => appearance.setDensity("default")}>
          Bubbles
        </Button>
        <Button onClick={() => appearance.setDensity("compact")}>
          Compact
        </Button>
        <Button onClick={() => appearance.setMode("light")}>Light</Button>
        <Button onClick={() => appearance.setMode("dark")}>Dark</Button>
        {view !== "workspace" && (
          <ChannelHeaderMenu
            session={session}
            channel={channel}
            trigger={menuTrigger}
            openDetails={() => {}}
          />
        )}
      </nav>
      {view === "timeline" ? (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "grid",
            gridTemplateColumns: opened
              ? "minmax(0, 1fr) minmax(0, 1fr)"
              : "minmax(0, 1fr)",
            gap: 8,
          }}
        >
          <div
            className={styles.thread}
            style={{
              minHeight: 0,
              background: "var(--surface-panel)",
              borderRadius: "var(--radius-panel)",
            }}
          >
            <ChannelTimeline
              transient
              viewer={viewer.pubkey}
              channelId={workChannelId}
              scope={session.scope}
              queries={session}
              marksRead={false}
              window={timelineWindow}
              onOpenLink={() => false}
              onOpenThread={(_id, rootId) => setOpened(rootId)}
            />
          </div>
          {opened && (
            <div
              style={{
                minHeight: 0,
                display: "grid",
                background: "var(--surface-panel)",
                borderRadius: "var(--radius-panel)",
              }}
            >
              <ThreadPanel
                active
                session={session}
                scope={session.scope}
                channelName={channel.name}
                channelId={workChannelId}
                messageId={opened}
                close={() => setOpened(undefined)}
                onOpenLink={() => false}
              />
            </div>
          )}
        </div>
      ) : view === "thread" ? (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "grid",
            background: "var(--surface-panel)",
            borderRadius: "var(--radius-panel)",
          }}
        >
          {threadOpen && (
            <ThreadPanel
              active
              session={session}
              scope={session.scope}
              channelName={channel.name}
              channelId={workChannelId}
              messageId={threadRoot.id}
              close={() => setThreadOpen(false)}
              onOpenLink={() => false}
            />
          )}
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: "grid" }}>
          <ConversationWorkspace
            id="dedicated-work"
            session={session}
            scope={session.scope}
            target={{ channelId: workChannelId }}
            label="Work channel"
            host={host}
            asideWidth={260}
            aside={
              <aside
                aria-label="Work summary"
                style={{
                  padding: "var(--space-3)",
                  color: "var(--text-standard)",
                }}
              >
                <p>Milestone details</p>
                <p style={{ color: "var(--text-subtle)" }}>
                  Docked summary pane beside the work conversation.
                </p>
              </aside>
            }
          />
        </div>
      )}
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root");
createRoot(root).render(<Fixture />);
