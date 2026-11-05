import type { Context } from "@deepseek-ai/cordis";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Dialog } from "../../shared/design-system/ui/Dialog";
import { buzzLinkTarget } from "../navigation/buzz-links";
import { PanelView } from "../panels/PanelView";
import { panelOpening, type PanelOpening } from "../panels/service";
import type { ThreadPanelProps } from "../messages/ThreadPanel";
import { useConversationPresentation } from "./ConversationPresentation";
import type { MediaReview } from "./Conversation";

export type ConversationHostServices = Pick<
  Context,
  "panels" | "relay" | "navigation"
>;
export type ConversationInteractions = Required<
  Pick<ThreadPanelProps, "onOpenLink" | "canOpenLink" | "onOpenMediaReview">
>;
type ConversationHostProps = Pick<
  ThreadPanelProps,
  "session" | "scope" | "channelId" | "channelName"
> & {
  host: ConversationHostServices;
  threadId?: string | undefined;
  children(
    interactions: ConversationInteractions,
    mediaReview: MediaReview | undefined,
  ): ReactNode;
};

/** At most one modal surface: opening a panel or a media review replaces the other. */
type Overlay =
  | (PanelOpening & { media?: undefined })
  | {
      media: Pick<
        MediaReview,
        | "messageId"
        | "attachment"
        | "initialTime"
        | "hasComments"
        | "initialAttachments"
      >;
      panel?: undefined;
    };

export function ConversationHost({
  host,
  session,
  scope,
  channelId,
  channelName,
  threadId,
  children,
}: ConversationHostProps) {
  const presented = useConversationPresentation();
  const presentation = useRef(presented);
  const trigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!presented) setOverlay(undefined);
  }, [presented]);
  const viewer = scope.slice(-64);
  const relayUrl = scope.slice(0, -65);
  const panels = useSyncExternalStore(
    host.panels.subscribe,
    host.panels.snapshot,
  );
  const [overlay, setOverlay] = useState<Overlay>();
  // A panel never outlives its contribution.
  if (overlay?.panel && !panels.includes(overlay.panel)) setOverlay(undefined);
  // Captured callbacks may run late: nothing acts after unmount, and a plugin
  // panel acts only while it is still the overlay on screen.
  const mounted = useRef(false);
  const shown = useRef(overlay);
  useLayoutEffect(() => {
    mounted.current = true;
    shown.current = overlay;
    presentation.current = presented;
    return () => {
      mounted.current = false;
    };
  }, [overlay, presented]);
  // Rows are memoized on these callbacks, so they read the current state
  // through refs and keep their identity while `host` does, as a plugin's
  // embedded reader's context does. They depend on `host` itself because that
  // context returns a new proxy for each service read.
  const active = useCallback(() => {
    const connection = host.relay.snapshot();
    return (
      mounted.current &&
      presentation.current &&
      connection.status === "ready" &&
      connection.session === session &&
      connection.scope === scope
    );
  }, [host, session, scope]);
  // Focus returns to what opened the first overlay, not to a replaced one.
  const enter = useCallback(() => {
    if (!shown.current)
      trigger.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: host.panels.resolve reads the availability `panels` subscribes to.
  const canOpen = useCallback(
    (target: string) => !!host.panels.resolve(target),
    [host, panels],
  );
  /** Replacements stay in the opening message's thread, like Channels. */
  const open = useCallback(
    (url: string, rootId?: string) => {
      if (!active()) return false;
      const target = buzzLinkTarget(url, { viewer, communityOrigin: relayUrl });
      if (target) {
        setOverlay(undefined);
        void host.navigation.open(target);
        return true;
      }
      const next = panelOpening(host.panels, channelId, url, rootId);
      if (!next) return false;
      enter();
      setOverlay(next);
      return true;
    },
    [active, enter, host, channelId, viewer, relayUrl],
  );
  const onOpenLink = useCallback<ConversationInteractions["onOpenLink"]>(
    (url, origin) => open(url, origin?.rootId),
    [open],
  );
  const onOpenMediaReview = useCallback<
    ConversationInteractions["onOpenMediaReview"]
  >(
    (
      messageId,
      attachment,
      initialTime,
      hasComments = false,
      initialAttachments,
    ) => {
      if (active()) {
        enter();
        setOverlay({
          media: {
            messageId,
            attachment,
            initialTime,
            hasComments,
            initialAttachments,
          },
        });
      }
    },
    [active, enter],
  );
  return (
    <>
      {children(
        { onOpenLink, canOpenLink: canOpen, onOpenMediaReview },
        presented && overlay?.media
          ? {
              ...overlay.media,
              restoreFocus: trigger,
              // A panel the review opened has already replaced it.
              close: () =>
                setOverlay((current) => (current?.media ? undefined : current)),
            }
          : undefined,
      )}
      {presented && overlay?.panel && (
        <Dialog
          open
          title={overlay.panel.title}
          placement="right"
          height="stable"
          finalFocus={() =>
            trigger.current?.isConnected ? trigger.current : false
          }
          onOpenChange={(next) => {
            if (!next) setOverlay(undefined);
          }}
        >
          <PanelView
            panel={overlay.panel}
            opening={overlay}
            target={overlay.target}
            close={() => {
              if (shown.current === overlay) setOverlay(undefined);
            }}
            channelContext={{
              scope,
              channelId,
              channelName,
              viewer,
              relayUrl,
              ...(threadId ? { threadId } : {}),
            }}
            context={{
              channelId,
              ...(overlay.rootId && { rootId: overlay.rootId }),
              canOpen,
              open: (target) =>
                shown.current === overlay &&
                host.panels.snapshot().includes(overlay.panel) &&
                open(target, overlay.rootId),
            }}
          />
        </Dialog>
      )}
    </>
  );
}
