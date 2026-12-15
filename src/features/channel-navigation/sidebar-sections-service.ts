import type {
  SidebarContext,
  RegisteredSidebarContext,
} from "../sidebar/contracts";
import { Service, type Context } from "@deepseek-ai/cordis";
import type { ComponentType, ReactElement, ReactNode } from "react";
import type { OpenTarget } from "../navigation/targets";
import { isBundledOwner } from "../../plugins/provenance";
import type {
  SidebarSectionSource,
  RegisteredSidebarSectionSource,
} from "./sidebar-section-components";
import {
  createContributions,
  type Contribution,
} from "../../plugins/contributions.ts";
import { sidebarRowsCard } from "./SidebarRowsCard";
import type { SoloRegionHandle } from "./solo-navigation-contract";
import {
  soloRegionHandleToken,
  type SoloRegionHandleToken,
} from "./solo-navigation-handle";

export type SidebarSectionRow = Readonly<{
  id: string;
  label: string;
  icon?: ReactNode;
  badge?: string;
  count?: number;
  status?: string;
}>;

export type SidebarSectionAction = Readonly<{
  id: string;
  label: string;
  icon: ReactElement;
  onSelect: () => void | Promise<void>;
}>;

/** Rows the host draws as a card; a shorthand for a card with a row body. */
export type SidebarSectionContribution = Readonly<{
  version: 1;
  id: string;
  title: string;
  icon: ReactNode;
  rows: Readonly<{
    snapshot: () => readonly SidebarSectionRow[];
    subscribe: (listener: () => void) => () => void;
  }>;
  select: (row: SidebarSectionRow) => OpenTarget;
  actions?: readonly SidebarSectionAction[];
}>;

/** Live state a card reports to the host for visibility and header metadata. */
export type SidebarCardState = Readonly<{
  /** When true, the host hides the card while preserving its sidebar order. */
  hidden?: boolean | undefined;
  /** Quiet text shown in the card's header trailing slot, such as a count. */
  metadata?: string | undefined;
}>;

/**
 * An item a card puts in its header's More actions menu. It describes the
 * item; Buzz draws it as one of its own menu items.
 */
export type SidebarCardMenuAction = Readonly<{
  id: string;
  label: string;
  onSelect: () => void | Promise<void>;
}>;

/** Observable source for a card's live visibility and header metadata. */
export type SidebarCardStateSource = Readonly<{
  snapshot: () => SidebarCardState;
  subscribe: (listener: () => void) => () => void;
}>;

/** One entry in a card row action's dropdown menu. */
export type SidebarCardRowActionMenuItem = Readonly<{
  id: string;
  label: string;
  /** Optional section heading; items with the same group share one. */
  group?: string | undefined;
  /** Marks a radio choice inside its group. */
  checked?: boolean | undefined;
  /** Styled as a destructive choice. */
  tone?: "danger" | undefined;
  onSelect: () => void | Promise<void>;
}>;

/** An icon button revealed in a card row's trailing slot on hover or focus. */
export type SidebarCardRowAction = Readonly<{
  id: string;
  label: string;
  icon: ReactElement;
  onSelect: () => void | Promise<void>;
  /** Opens a menu from this button instead of running `onSelect` directly. */
  menu?: () => readonly SidebarCardRowActionMenuItem[];
}>;

/**
 * Conversation metadata for a host-drawn sidebar card row.
 *
 * When passed to `Row`, the host draws the conversation's native icon or
 * avatar, presence, live title, unread and working indicators, hover activity
 * popover, native row menu, and Solo inline rename.
 */
export type SidebarCardConversation = Readonly<{
  /** Channel ID in the sidebar's community. */
  channelId: string;
  /**
   * When set, this row represents a single thread inside `channelId` rather
   * than the whole channel. Thread-only rows use a distinct sidebar row ID
   * and select only while that thread is open.
   */
  threadRootId?: string | undefined;
  /**
   * Optional deep-link target within `channelId` opened when clicking a
   * whole-channel row. The row stays selected whenever `channelId` is open,
   * and its menu includes an "Open channel" item for the channel top level.
   */
  open?: Readonly<{
    threadRootId?: string | undefined;
    messageId?: string | undefined;
  }>;
  /**
   * Optional plugin actions revealed in the trailing slot on hover or focus,
   * beside the host's native row menu. At rest the trailing slot shows native
   * indicators and any `trailing` text.
   */
  actions?: readonly SidebarCardRowAction[];
  /**
   * When true on a whole-channel row, omits `channelId` from non-Favorites
   * built-in sidebar sections while this card is open and visible. Favorites
   * (Starred) is never suppressed, and multiple claiming cards share union
   * semantics without hiding one another's rows. Ignored on thread-only rows
   * (`threadRootId` set).
   */
  claim?: boolean | undefined;
}>;

/** Props for a row a card draws with the host's own sidebar row. */
export type SidebarCardRowProps =
  | Readonly<{
      label: string;
      icon?: ReactNode;
      /** Secondary muted line shown below the label. */
      subtitle?: string | undefined;
      /** Short text at the row's end, such as a count or a status. */
      trailing?: string | undefined;
      /** Opened on click. The row shows as selected while it is open. */
      destination: OpenTarget;
      conversation?: undefined;
    }>
  | Readonly<{
      /** Host-drawn conversation row built from the sidebar's shared row primitives. */
      conversation: SidebarCardConversation;
      /** Optional display label; defaults to the conversation's live host title. */
      label?: string | undefined;
      /** Optional icon; defaults to the conversation's native channel, DM or Solo icon. */
      icon?: ReactNode;
      /** Secondary muted line shown below the label, such as a message preview. */
      subtitle?: string | undefined;
      /** Short text at the row's end at rest, such as a relative time or status. */
      trailing?: string | undefined;
      /** Optional fallback destination when conversation host metadata is unavailable. */
      destination?: OpenTarget | undefined;
    }>;

/** What the host passes a card's body. */
export type SidebarCardBodyProps = Readonly<{
  /** What this sidebar has open; a conversation may name a message or thread. */
  target: OpenTarget;
  /** Open a destination. The card's header reports a failure. */
  open: (destination: OpenTarget) => void;
  /** False once the plugin is disabled or replaced. */
  active: () => boolean;
  /** The host's sidebar row, so a card's rows match every other card's. */
  Row: ComponentType<SidebarCardRowProps>;
  /**
   * Replace the items this body shows in its card header's More actions menu;
   * pass `[]` to remove them. Absent on a card without a header and on older
   * hosts (check `sidebarSections.cardMenuActions === true`).
   */
  setMenuActions?: (actions: readonly SidebarCardMenuAction[]) => void;
}>;

/**
 * A sidebar card. The host draws its frame: title, icon, header actions,
 * collapse, drag and order, and a Retry when the body fails. Either supply
 * `component` to draw the body yourself, or pass `soloRegion` with a handle
 * returned by `soloNavigation.registerSource` from the same plugin to host
 * that Solo region's native frame, actions and controls in a movable card.
 * A Solo-region card uses the same title as its source, including for reveal.
 *
 * With `header: false` the body is the whole card: no title row, so nothing
 * to collapse it with and no header actions. The title still names the card
 * to assistive technology and wherever the host lists it, and the card is
 * dragged by its body.
 *
 * With `padding: false` the body sits flush against the card's rounded edges
 * instead of inside the host's default padding. On a headerless card all four
 * sides bleed to the edge; on a titled card the host's header keeps its
 * standard padding and the body bleeds to the left, right and bottom edges.
 */
export type SidebarCardContribution =
  | Readonly<{
      id: string;
      title: string;
      /** Shown before the title; a card without one shows its title alone. */
      icon?: ReactNode;
      actions?: readonly SidebarSectionAction[];
      /** Live visibility and header metadata reported to the host. Absent on older hosts, which keep the card visible without header metadata. */
      state?: SidebarCardStateSource;
      /** False keeps the card expanded without a disclosure chevron and overrides persisted collapse state. Absent on older hosts, which keep the card collapsible. */
      collapsible?: false;
      /** False draws no title row. Absent on older hosts, which draw one. */
      header?: false;
      /** False removes host frame padding so the body sits flush against the card's rounded edges. Absent on older hosts, which draw default padding. */
      padding?: false;
      component: ComponentType<SidebarCardBodyProps>;
      soloRegion?: never;
    }>
  | Readonly<{
      id: string;
      title: string;
      /** Shown before the title; defaults to the Solo region source's icon. */
      icon?: ReactNode;
      /** Host-owned Solo region frame for a source registered by this same plugin. */
      soloRegion: SoloRegionHandle;
      actions?: never;
      state?: never;
      collapsible?: never;
      header?: never;
      padding?: never;
      component?: never;
    }>;

export type RegisteredSidebarCard = Contribution<SidebarCardContribution>;

/** Host-internal token when a registered card hosts a plugin's own Solo region. */
export function soloRegionCardToken(
  card: Pick<SidebarCardContribution, "soloRegion">,
): SoloRegionHandleToken | undefined {
  return soloRegionHandleToken(card.soloRegion);
}

export type SidebarSections = Readonly<{
  version: 1;
  /** Every card, from either `register` or `registerCard`. */
  snapshot: () => readonly RegisteredSidebarCard[];
  subscribe: (listener: () => void) => () => void;
  register: (section: SidebarSectionContribution) => void;
  /** Absent on older hosts. */
  registerCard?: (card: SidebarCardContribution) => void;
  /** `registerCard` accepts `{ soloRegion }` for a plugin's own Solo region handle. */
  soloRegionCards?: true;
  /** A card body gets `setMenuActions` for its header's More actions menu. */
  cardMenuActions?: true;
  /** `Row` accepts `{ conversation, subtitle }` for host-drawn conversation rows. */
  conversationRows?: true;
  /** `registerCard` accepts `state` (visibility and header metadata) and `collapsible: false`. */
  cardLifecycle?: true;
  /** `Row` with `conversation: { channelId, claim: true }` claims the channel from non-Favorites built-in sidebar sections while the card is open. */
  conversationClaiming?: true;
  registerContext?: (context: SidebarContext) => void;
  contextSnapshot?: () => readonly RegisteredSidebarContext[];
  contextSubscribe?: (listener: () => void) => () => void;
  /** Preview v2 component sources; likely to break. Absent on older hosts. */
  registerSource?: (source: SidebarSectionSource) => void;
  sourceSnapshot?: () => readonly RegisteredSidebarSectionSource[];
  sourceSubscribe?: (listener: () => void) => () => void;
}>;

declare module "@deepseek-ai/cordis" {
  interface Context {
    /** Read with `ctx.reflect.get("sidebarSections")` for old-host compatibility. */
    sidebarSections?: SidebarSections;
  }
}

const idPattern = /^[a-z0-9][a-z0-9._-]*$/;

function isComponent(value: unknown) {
  return (
    typeof value === "function" ||
    (typeof value === "object" &&
      value !== null &&
      "$$typeof" in value &&
      (value.$$typeof === Symbol.for("react.memo") ||
        value.$$typeof === Symbol.for("react.forward_ref")))
  );
}

function validActions(actions: unknown) {
  return (
    actions === undefined ||
    (Array.isArray(actions) &&
      actions.every(
        (action: SidebarSectionAction | undefined) =>
          !!action &&
          typeof action.id === "string" &&
          idPattern.test(action.id) &&
          typeof action.label === "string" &&
          !!action.label.trim() &&
          action.icon != null &&
          typeof action.onSelect === "function",
      ))
  );
}

/** Throws unless `actions` is a dense list of menu items with unique ids. */
export function checkCardMenuActions(
  actions: unknown,
): asserts actions is readonly SidebarCardMenuAction[] {
  const ids = new Set<string>();
  if (!Array.isArray(actions)) throw invalidMenuActions();
  // Index every slot: `every` would skip a sparse array's holes.
  for (let index = 0; index < actions.length; index++) {
    const action = actions[index] as SidebarCardMenuAction | undefined;
    if (
      !action ||
      typeof action.id !== "string" ||
      !idPattern.test(action.id) ||
      ids.has(action.id) ||
      typeof action.label !== "string" ||
      !action.label.trim() ||
      typeof action.onSelect !== "function"
    )
      throw invalidMenuActions();
    ids.add(action.id);
  }
}

const invalidMenuActions = () =>
  new Error("Sidebar card menu actions need unique ids, labels and onSelect");

export class SidebarSectionsService extends Service implements SidebarSections {
  private readonly cards;
  private readonly hostedRegions = new Set<object>();
  private readonly sources;
  private readonly contexts;
  readonly version = 1 as const;
  readonly soloRegionCards = true as const;
  readonly cardMenuActions = true as const;
  readonly conversationRows = true as const;
  readonly cardLifecycle = true as const;
  readonly conversationClaiming = true as const;

  constructor(ctx: Context) {
    super(ctx, "sidebarSections");
    this.cards = createContributions<SidebarCardContribution>(ctx);
    this.sources = createContributions<SidebarSectionSource>(ctx);
    this.contexts = createContributions<SidebarContext>(ctx);
  }

  snapshot = () => this.cards.snapshot();
  subscribe = (listener: () => void) => this.cards.subscribe(listener);
  sourceSnapshot = () => this.sources.snapshot();
  sourceSubscribe = (listener: () => void) => this.sources.subscribe(listener);

  contextSnapshot = () => this.contexts.snapshot();
  contextSubscribe = (listener: () => void) =>
    this.contexts.subscribe(listener);

  registerContext(context: SidebarContext) {
    if (!this.ctx.pluginOwner || !isBundledOwner(this.ctx.pluginOwner))
      throw new Error("Sidebar contexts are available only to bundled plugins");
    if (
      !context ||
      typeof context.id !== "string" ||
      !idPattern.test(context.id) ||
      typeof context.matches !== "function" ||
      !isComponent(context.component)
    )
      throw new Error("A sidebar context needs an id, matcher and component");
    this.contexts.register(this.ctx, context);
  }

  registerSource(source: SidebarSectionSource) {
    if (!this.ctx.pluginOwner || !isBundledOwner(this.ctx.pluginOwner))
      throw new Error(
        "Sidebar v2 sources are available only to bundled plugins",
      );
    if (
      source?.version !== 2 ||
      typeof source.id !== "string" ||
      !idPattern.test(source.id) ||
      (source.scope !== undefined && typeof source.scope !== "string") ||
      typeof source.context !== "string" ||
      !source.context.trim() ||
      !isComponent(source.component)
    )
      throw new Error("A sidebar source needs a v2 id, context and component");
    this.sources.register(this.ctx, source);
  }

  registerCard(card: SidebarCardContribution) {
    if (
      !card ||
      typeof card.id !== "string" ||
      !idPattern.test(card.id) ||
      typeof card.title !== "string" ||
      !card.title.trim()
    )
      throw new Error("A sidebar card needs an id, title and component");
    if ("soloRegion" in card && card.soloRegion !== undefined) {
      if (
        card.component !== undefined ||
        card.actions !== undefined ||
        card.state !== undefined ||
        card.collapsible !== undefined ||
        card.header !== undefined ||
        card.padding !== undefined
      )
        throw new Error(
          "A Solo region sidebar card cannot also set component, actions, state, collapsible, header or padding",
        );
      const token = soloRegionHandleToken(card.soloRegion);
      if (!token)
        throw new Error(
          "A sidebar card's soloRegion must come from soloNavigation.registerSource",
        );
      if (!this.ctx.pluginOwner || this.ctx.pluginOwner.id !== token.pluginId)
        throw new Error(
          "A sidebar card can only host its own plugin's Solo region",
        );
      if (token.composeWorkspaces)
        throw new Error(
          "A sidebar card cannot host a workspace-composing Solo region",
        );
      if (card.title !== token.title)
        throw new Error(
          "A Solo region sidebar card must use the same title as its source",
        );
      if (this.hostedRegions.has(token.identity))
        throw new Error("This Solo region already has a sidebar card");
      const release = this.ctx.effect(() => {
        this.hostedRegions.add(token.identity);
        return () => {
          this.hostedRegions.delete(token.identity);
        };
      });
      try {
        this.cards.register(this.ctx, card);
      } catch (error) {
        release();
        throw error;
      }
      return;
    }
    if (!isComponent(card.component) || !validActions(card.actions))
      throw new Error("A sidebar card needs an id, title and component");
    if (card.header !== undefined && card.header !== false)
      throw new Error("A sidebar card's header must be false or left out");
    if (card.padding !== undefined && card.padding !== false)
      throw new Error("A sidebar card's padding must be false or left out");
    if (card.collapsible !== undefined && card.collapsible !== false)
      throw new Error("A sidebar card's collapsible must be false or left out");
    if (
      card.state !== undefined &&
      (typeof card.state !== "object" ||
        card.state === null ||
        typeof card.state.snapshot !== "function" ||
        typeof card.state.subscribe !== "function")
    )
      throw new Error(
        "A sidebar card's state needs snapshot and subscribe functions",
      );
    if (card.header === false && card.actions?.length)
      throw new Error("A sidebar card without a header has no header actions");
    this.cards.register(this.ctx, card);
  }

  register(section: SidebarSectionContribution) {
    if (section?.version !== 1) {
      console.warn("Ignoring unsupported sidebar section contribution version");
      return;
    }
    if (
      section.icon == null ||
      !section.rows ||
      typeof section.rows.snapshot !== "function" ||
      typeof section.rows.subscribe !== "function" ||
      typeof section.select !== "function"
    )
      throw new Error(
        "A sidebar section needs an id, title, rows, and select action",
      );
    this.registerCard(sidebarRowsCard(section));
  }
}
