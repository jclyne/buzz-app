import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Button } from "../../shared/design-system/ui/Button";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import { MenuItem, MenuSeparator } from "../../shared/design-system/ui/Menu";
import { SpringLoadedNavigationItem } from "./SpringLoadedNavigationItem";
import { OwnedContribution } from "../../plugins/OwnedContribution";
import styles from "../../bundled/channels/Channels.module.css";
import rowStyles from "../../bundled/channels/ChannelSidebarRow.module.css";
import { contributedSidebarSectionKey } from "../../bundled/channels/sidebar-sections";
import { SidebarCardFrame } from "../../bundled/channels/SidebarCardFrame";
import type { Navigation } from "../navigation/controller";
import { targetKey, type OpenTarget } from "../navigation/targets";
import { relayPartition } from "../relay/partition";
import {
  checkCardMenuActions,
  type RegisteredSidebarCard,
  type SidebarCardMenuAction,
  type SidebarCardRowProps,
  type SidebarCardStateSource,
  type SidebarSections,
} from "./sidebar-sections-service";
import {
  SidebarCardConversationRow,
  type SidebarCardConversationHost,
} from "./SidebarCardConversationRow";
import {
  DroppableSidebarSection,
  useSidebarCardDnd,
} from "./ChannelSidebarDnd";
import { sidebarTarget } from "./routes";

export type { SidebarCardConversationHost };

type NormalizedCardState = Readonly<{
  hidden: boolean;
  metadata: string | undefined;
}>;

const defaultCardState: NormalizedCardState = Object.freeze({
  hidden: false,
  metadata: undefined,
});

function readCardState(
  source: SidebarCardStateSource | undefined,
): NormalizedCardState {
  if (!source) return defaultCardState;
  try {
    const raw = source.snapshot();
    const hidden = raw?.hidden === true;
    const metadata =
      typeof raw?.metadata === "string" && raw.metadata.trim()
        ? raw.metadata.trim()
        : undefined;
    if (!hidden && metadata === undefined) return defaultCardState;
    return { hidden, metadata };
  } catch {
    return defaultCardState;
  }
}

const noopSubscribe = () => () => {};

/** Ref-stabilized subscription to a card's optional state observable. */
function useSidebarCardState(
  source: SidebarCardStateSource | undefined,
): NormalizedCardState {
  const cached = useRef<NormalizedCardState>(defaultCardState);
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!source) return noopSubscribe();
      try {
        const unsubscribe = source.subscribe(listener);
        return typeof unsubscribe === "function"
          ? () => {
              try {
                unsubscribe();
              } catch {
                // Never let a plugin teardown break sidebar updates.
              }
            }
          : noopSubscribe();
      } catch {
        return noopSubscribe();
      }
    },
    [source],
  );
  const getSnapshot = useCallback(() => {
    const next = readCardState(source);
    const prev = cached.current;
    if (prev.hidden === next.hidden && prev.metadata === next.metadata)
      return prev;
    cached.current = next;
    return next;
  }, [source]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const emptyHiddenKeys: ReadonlySet<string> = new Set();

/** Section keys of contributed cards currently reporting `state.hidden === true`. */
export function useHiddenSidebarCardKeys(
  entries: readonly RegisteredSidebarCard[],
): ReadonlySet<string> {
  const cached = useRef<ReadonlySet<string>>(emptyHiddenKeys);
  const stateful = useMemo(
    () =>
      entries.filter(
        (
          entry,
        ): entry is RegisteredSidebarCard & { state: SidebarCardStateSource } =>
          "state" in entry && !!entry.state,
      ),
    [entries],
  );
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!stateful.length) return noopSubscribe();
      const unsubscribes: Array<() => void> = [];
      for (const entry of stateful) {
        try {
          const unsubscribe = entry.state.subscribe(listener);
          if (typeof unsubscribe === "function") unsubscribes.push(unsubscribe);
        } catch {
          // Ignore faulty plugin state subscriptions so sibling cards stay healthy.
        }
      }
      return () => {
        for (const unsubscribe of unsubscribes) {
          try {
            unsubscribe();
          } catch {
            // Ignore plugin teardown failures.
          }
        }
      };
    },
    [stateful],
  );
  const getSnapshot = useCallback(() => {
    if (!stateful.length) {
      cached.current = emptyHiddenKeys;
      return emptyHiddenKeys;
    }
    const next = new Set<string>();
    for (const entry of stateful) {
      if (readCardState(entry.state).hidden)
        next.add(contributedSidebarSectionKey(entry.key));
    }
    const prev = cached.current;
    if (prev.size === next.size && [...prev].every((key) => next.has(key)))
      return prev;
    cached.current = next;
    return next;
  }, [stateful]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function isWholeChannelDestination(
  destination: OpenTarget,
): destination is Extract<OpenTarget, { kind: "conversation" }> {
  return (
    destination.kind === "conversation" &&
    targetKey(destination) === targetKey(sidebarTarget(destination))
  );
}

function isSelectedDestination(destination: OpenTarget, target: OpenTarget) {
  const selectedKey = targetKey(target);
  if (targetKey(destination) === selectedKey) return true;
  if (isWholeChannelDestination(destination) && target.kind === "conversation")
    return targetKey(destination) === targetKey(sidebarTarget(target));
  if (
    destination.kind !== "page" ||
    target.kind !== "page" ||
    destination.scope !== undefined ||
    target.scope === undefined ||
    target.scope === null
  )
    return false;

  // An omitted page scope retains the current community.
  return targetKey({ ...destination, scope: target.scope }) === selectedKey;
}

type Move = { up?: () => void; down?: () => void } | undefined;

/** Every sidebar card's frame: Buzz's own chrome around the card's body. */
export function SidebarCard({
  entry,
  registry,
  scope,
  navigator,
  target,
  open,
  onToggle,
  groupIndex,
  reorderable,
  move,
  onRowsCommitted,
  conversationHost,
}: {
  entry: RegisteredSidebarCard;
  registry: Pick<SidebarSections, "snapshot">;
  /** The sidebar's community and viewer partition, for matching host rows. */
  scope?: string | undefined;
  navigator: Navigation;
  target: OpenTarget;
  open: boolean;
  onToggle: (open: boolean) => void;
  groupIndex: number;
  reorderable: boolean;
  move: Move;
  onRowsCommitted?: () => void;
  conversationHost?: SidebarCardConversationHost | undefined;
}) {
  // A failed card stops rendering its body; Retry renders it again.
  const [attempt, setAttempt] = useState(0);
  const retry = useRef<HTMLButtonElement>(null);
  const sectionKey = `plugin:${entry.key}`;
  const cardState = useSidebarCardState(
    "state" in entry ? entry.state : undefined,
  );
  const collapsible = !("collapsible" in entry && entry.collapsible === false);
  const effectiveOpen = entry.header === false || !collapsible ? true : open;
  const cardOpenRef = useRef(effectiveOpen);
  cardOpenRef.current = effectiveOpen;
  const inFallbackRef = useRef(false);
  const isHoldEligible = useCallback(
    () =>
      cardOpenRef.current &&
      !inFallbackRef.current &&
      registry.snapshot().includes(entry),
    [entry, registry],
  );
  useLayoutEffect(() => {
    // Retry remounts the card: focus the new Retry, or the recovered header.
    if (!attempt || document.activeElement !== document.body) return;
    (
      retry.current ??
      document.querySelector<HTMLElement>(
        `[data-sidebar-section="${CSS.escape(sectionKey)}"] details > summary`,
      )
    )?.focus({ preventScroll: true });
  }, [attempt, sectionKey]);
  if (cardState.hidden) return null;
  const place = { sectionKey, title: entry.title, reorderable, groupIndex };
  // Cards move among Buzz's own sections, but no conversation drops on one.
  const titled = {
    ...place,
    accepts: [],
    open: effectiveOpen,
    collapsible,
    headerMetadata: cardState.metadata,
    onToggle,
    // Move up and Move down show only on a card that can move.
    move: reorderable ? move : undefined,
    hideMoreActions: !reorderable,
  };
  return (
    <OwnedContribution
      entry={entry}
      registry={registry}
      resetIdentity={attempt}
      fallback={
        // Even a card without a header fails into a titled frame: its Retry
        // needs the card's name beside it.
        <DroppableSidebarSection {...titled}>
          <FallbackRenderMarker
            onRender={() => {
              inFallbackRef.current = true;
            }}
          />
          <p role="alert">
            {entry.title} is unavailable. Other sidebar sections remain
            available.
          </p>
          <Button
            ref={retry}
            size="sm"
            onClick={() => setAttempt((count) => count + 1)}
          >
            Retry
          </Button>
        </DroppableSidebarSection>
      }
    >
      {(card, active) => (
        <CardContents
          entry={card}
          active={active}
          scope={scope}
          navigator={navigator}
          target={target}
          place={place}
          titled={titled}
          cardOpen={effectiveOpen}
          isHoldEligible={isHoldEligible}
          onHealthyRender={() => {
            inFallbackRef.current = false;
          }}
          onRowsCommitted={onRowsCommitted}
          conversationHost={conversationHost}
        />
      )}
    </OwnedContribution>
  );
}

function FallbackRenderMarker({ onRender }: { onRender: () => void }) {
  onRender();
  return null;
}

type CardState = {
  current: OpenTarget;
  scope: string | undefined;
  navigator: Navigation;
  open: (destination: OpenTarget) => void;
  run: (action: () => unknown) => void;
  active: () => boolean;
  rowCommitted: () => void;
  cardOpen: boolean;
  isHoldEligible: () => boolean;
  conversationHost: SidebarCardConversationHost | undefined;
};
const Card = createContext<CardState | undefined>(undefined);

function CardContents({
  entry,
  active,
  scope,
  navigator,
  target,
  place,
  titled,
  cardOpen,
  isHoldEligible,
  onHealthyRender,
  onRowsCommitted,
  conversationHost,
}: {
  entry: RegisteredSidebarCard;
  active: () => boolean;
  scope: string | undefined;
  navigator: Navigation;
  target: OpenTarget;
  place: CardPlace;
  titled: Omit<
    Parameters<typeof DroppableSidebarSection>[0],
    "children" | "icon"
  >;
  cardOpen: boolean;
  isHoldEligible: () => boolean;
  onHealthyRender: () => void;
  onRowsCommitted: (() => void) | undefined;
  conversationHost: SidebarCardConversationHost | undefined;
}) {
  onHealthyRender();
  // The sidebar's target names only the open conversation; a row may name a
  // message or thread in it. Elsewhere, as under Settings, keep the target:
  // there a conversation's rows stay current, but a message's do not.
  const current = useSyncExternalStore(navigator.subscribe, () => {
    const open = navigator.snapshot().entry.target;
    return targetKey(sidebarTarget(open)) === targetKey(target) ? open : target;
  });
  const [actionError, setActionError] = useState(false);
  // While a body that already rendered suspends again, React hides it but
  // keeps its effects, so its items still name what it showed before.
  const [suspended, setSuspended] = useState(false);
  const [menuItems, setMenuItems] = useState<readonly SidebarCardMenuAction[]>(
    [],
  );
  // Bad items fail the card wherever the body passes them, even from an
  // event handler, where a throw alone would never reach the card's boundary.
  const [menuError, setMenuError] = useState<{ error: unknown }>();
  if (menuError) throw menuError.error;
  // Stable for the body's lifetime, so its effect doesn't rerun whenever the
  // sidebar renders.
  const isActive = useRef(active);
  isActive.current = active;
  const setMenuActions = useCallback(
    (actions: readonly SidebarCardMenuAction[]) => {
      try {
        checkCardMenuActions(actions);
      } catch (error) {
        setMenuError({ error });
        throw error;
      }
      if (!isActive.current()) return;
      setMenuItems([...actions]);
    },
    [],
  );
  const run = useCallback(
    (action: () => unknown) => {
      if (!active()) return;
      setActionError(false);
      try {
        void Promise.resolve(action()).catch(() => setActionError(true));
      } catch {
        setActionError(true);
      }
    },
    [active],
  );
  const openDestination = useCallback(
    (destination: OpenTarget) =>
      run(async () => {
        const result = await navigator.open(destination);
        // A page that shows its own failure in place needs no second notice.
        if (result.status === "failed" && !result.presented)
          throw new Error(`Couldn't open: ${result.reason}`);
      }),
    [navigator, run],
  );
  // Rows commit together: retry a pending reveal once per commit, not per row.
  const revealScheduled = useRef(false);
  const rowCommitted = useCallback(() => {
    if (revealScheduled.current || !onRowsCommitted) return;
    revealScheduled.current = true;
    queueMicrotask(() => {
      revealScheduled.current = false;
      onRowsCommitted();
    });
  }, [onRowsCommitted]);
  const sidebarScope =
    scope ??
    ("scope" in target && target.scope
      ? relayPartition(target.scope.communityOrigin, target.scope.viewer)
      : undefined);
  const state = useMemo(
    () => ({
      current,
      scope: sidebarScope,
      navigator,
      open: openDestination,
      run,
      active,
      rowCommitted,
      cardOpen,
      isHoldEligible,
      conversationHost,
    }),
    [
      current,
      sidebarScope,
      navigator,
      openDestination,
      run,
      active,
      rowCommitted,
      cardOpen,
      isHoldEligible,
      conversationHost,
    ],
  );
  const notice = actionError && (
    <p className={styles.contributionFeedback} role="alert">
      This sidebar action couldn’t finish.
    </p>
  );
  const Body = entry.component;
  // Publishing menu items rerenders the card but not its body: the same
  // element bails out, so a body that publishes on every render doesn't loop.
  const body = useMemo(
    () =>
      Body && (
        <Card value={state}>
          {/* A tall body scrolls inside its card instead of pushing the cards
          below it away. */}
          <div
            className={styles.contributionCardBody}
            data-contribution-body=""
          >
            {/* A body that suspends waits in its own card, not the sidebar's. */}
            <Suspense fallback={<SuspendedBody onShown={setSuspended} />}>
              <Body
                target={current}
                open={openDestination}
                active={active}
                Row={SidebarCardRow}
                {...(entry.header === false ? {} : { setMenuActions })}
              />
            </Suspense>
          </div>
        </Card>
      ),
    [
      Body,
      state,
      current,
      openDestination,
      active,
      entry.header,
      setMenuActions,
    ],
  );
  if (!body) return null;
  const unpadded = entry.padding === false;
  if (entry.header === false)
    return (
      <HeaderlessCard {...place} unpadded={unpadded} notice={notice}>
        {body}
      </HeaderlessCard>
    );
  const actions = (entry.actions ?? []).map((action) => (
    <IconButton
      key={action.id}
      size="compact"
      aria-label={action.label}
      title={action.label}
      icon={action.icon}
      onClick={() => run(() => action.onSelect())}
    />
  ));
  // The body's items follow Buzz's own Move up and Move down.
  const menuActions =
    menuItems.length && !suspended
      ? (dismiss: () => void) => (
          <>
            {titled.move && <MenuSeparator />}
            {menuItems.map((action) => (
              <MenuItem
                key={action.id}
                onClick={() => {
                  dismiss();
                  run(() => action.onSelect());
                }}
              >
                {action.label}
              </MenuItem>
            ))}
          </>
        )
      : undefined;
  return (
    <DroppableSidebarSection
      {...titled}
      hideMoreActions={!!titled.hideMoreActions && !menuActions}
      menuActions={menuActions}
      unpadded={unpadded}
      icon={entry.icon}
      headerActions={actions}
      headerNotice={notice}
    >
      {body}
    </DroppableSidebarSection>
  );
}

/** A suspended body's fallback: draws nothing, and says while it shows. */
function SuspendedBody({ onShown }: { onShown: (shown: boolean) => void }) {
  useLayoutEffect(() => {
    onShown(true);
    return () => onShown(false);
  }, [onShown]);
  return null;
}

type CardPlace = {
  sectionKey: string;
  title: string;
  reorderable: boolean;
  groupIndex: number;
};

/**
 * A card registered without a header: its body is the whole card. It is
 * named by its title, always shown, and moved by its body.
 */
function HeaderlessCard({
  sectionKey,
  title,
  reorderable,
  groupIndex,
  unpadded = false,
  notice,
  children,
}: CardPlace & {
  unpadded?: boolean;
  notice: ReactNode;
  children: ReactNode;
}) {
  const { frame, handle } = useSidebarCardDnd({
    sectionKey,
    reorderable,
    groupIndex,
    accepts: [],
    headerless: true,
    unpadded,
  });
  return (
    <SidebarCardFrame {...frame} headerless unpadded={unpadded}>
      {notice}
      {/* biome-ignore lint/a11y/useSemanticElements: a card body holds any content, not a form's fields. */}
      <div
        ref={handle?.ref}
        {...handle?.listeners}
        role="group"
        aria-label={title}
        className={styles.sectionContent}
      >
        {children}
      </div>
    </SidebarCardFrame>
  );
}

/** The host's sidebar row, handed to every card body as `Row`. */
function SidebarCardRow(props: SidebarCardRowProps) {
  const card = useContext(Card);
  if (!card) throw new Error("A sidebar card row renders inside its card");
  if (props.conversation) {
    const channel = card.conversationHost?.channels.find(
      (item) => item.id === props.conversation.channelId,
    );
    if (card.conversationHost && channel) {
      return (
        <SidebarCardConversationRow
          channel={channel}
          conversation={props.conversation}
          label={props.label}
          icon={props.icon}
          subtitle={props.subtitle}
          trailing={props.trailing}
          destination={props.destination}
          host={card.conversationHost}
          current={card.current}
          scope={card.scope}
          navigator={card.navigator}
          open={card.open}
          run={card.run}
          active={card.active}
          rowCommitted={card.rowCommitted}
          cardOpen={card.cardOpen}
          isHoldEligible={card.isHoldEligible}
        />
      );
    }
    if (!props.destination || !props.label) return null;
  }
  const { label, icon, subtitle, trailing, destination } = props as {
    label: string;
    icon?: ReactNode;
    subtitle?: string | undefined;
    trailing?: string | undefined;
    destination: OpenTarget;
  };
  return (
    <PlainSidebarCardRow
      card={card}
      label={label}
      icon={icon}
      subtitle={subtitle}
      trailing={trailing}
      destination={destination}
    />
  );
}

function PlainSidebarCardRow({
  card,
  label,
  icon,
  subtitle,
  trailing,
  destination,
}: {
  card: CardState;
  label: string;
  icon?: ReactNode;
  subtitle?: string | undefined;
  trailing?: string | undefined;
  destination: OpenTarget;
}) {
  const selected = isSelectedDestination(destination, card.current);
  const conversation = destination.kind === "conversation";
  const wholeChannel = isWholeChannelDestination(destination);
  const inSidebarScope =
    conversation &&
    card.scope !== undefined &&
    relayPartition(
      destination.scope.communityOrigin,
      destination.scope.viewer,
    ) === card.scope;
  const rowId = conversation
    ? wholeChannel && inSidebarScope
      ? destination.channelId
      : targetKey(destination)
    : undefined;
  // A body's own store updates rerender it, not the sidebar that reveals the
  // open destination: committed rows retry a pending reveal.
  const item = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    card.rowCommitted();
  });
  // A selected row past the card's limit scrolls into the card's own view,
  // so the sidebar's reveal finds it where the card shows it.
  useLayoutEffect(() => {
    const row = item.current;
    const body = row?.closest<HTMLElement>("[data-contribution-body]");
    if (!selected || !row || !body) return;
    const rowBox = row.getBoundingClientRect();
    const bodyBox = body.getBoundingClientRect();
    if (rowBox.top < bodyBox.top) body.scrollTop -= bodyBox.top - rowBox.top;
    else if (rowBox.bottom > bodyBox.bottom)
      body.scrollTop += rowBox.bottom - bodyBox.bottom;
  }, [selected]);
  const trimmedSubtitle = subtitle?.trim();
  return (
    <div ref={item} className={styles.contributionNavigationItem}>
      <SpringLoadedNavigationItem
        data-sidebar-row-id={rowId}
        data-sidebar-channel-id={wholeChannel ? rowId : undefined}
        multiline={!!trimmedSubtitle}
        label={
          trimmedSubtitle ? (
            <span className={rowStyles.labelStack}>
              <span>{label}</span>
              <span className={rowStyles.subtitle} data-row-subtitle="">
                {trimmedSubtitle}
              </span>
            </span>
          ) : (
            label
          )
        }
        icon={icon}
        trailing={
          trailing?.trim() ? (
            <span className={styles.contributionMetadata}>{trailing}</span>
          ) : undefined
        }
        selected={selected}
        onClick={() => card.open(destination)}
        // Only a conversation has a composer for the dragged files.
        onSpring={
          destination.kind === "conversation"
            ? () => card.open(destination)
            : undefined
        }
      />
    </div>
  );
}
