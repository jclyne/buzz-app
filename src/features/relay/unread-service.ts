// FOUNDATION: plugin-facing unread contributions. Plugins name inputs; the
// host keeps every unread, attention and notification decision.
import { Service, type Context } from "@deepseek-ai/cordis";
import { createContributions } from "../../plugins/contributions";
import { isBundledOwner } from "../../plugins/provenance";
import {
  createShadowReportRegistry,
  type ShadowReport,
  type ShadowReportRegistry,
} from "./activity-shadow";
import {
  createQuietAgentRegistry,
  type QuietAgentConversations,
  type QuietAgentRegistry,
} from "./quiet-agents";

export type {
  ShadowCarryoverStatus,
  ShadowDirection,
  ShadowHealth,
  ShadowKindCounts,
  ShadowMismatchCounts,
  ShadowMismatchKind,
  ShadowRelayStatus,
  ShadowReport,
  ShadowScope,
  ShadowSkippedCounts,
  ShadowSummary,
} from "./activity-shadow";

export interface Unread {
  /** While registered, agents' messages in the conversations it names are
   * quiet: see `QuietAgentConversations`. Returns a remover; disabling the
   * plugin removes it too. Check `typeof ctx.unread?.quietAgentConversations
   * === "function"`; older hosts count agents' messages like anyone's. */
  quietAgentConversations(contribution: QuietAgentConversations): () => void;
}
/** Host and bundled-plugin extension carrying read-only unread shadow
 * diagnostics; not part of the public third-party plugin contract. */
export interface BundledUnread extends Unread {
  shadow(): ShadowReport | undefined;
  subscribeShadow(listener: () => void): () => void;
}
declare module "@deepseek-ai/cordis" {
  interface Context {
    unread: Unread;
  }
}

export type UnreadHostRegistries = Readonly<{
  /** Host-only reader shared by unread, notifications and agent tools. */
  quietAgents: QuietAgentRegistry;
  /** Host-only registry collecting per-session unread shadow summaries. */
  shadowReports: ShadowReportRegistry;
}>;

/** Provides the frozen, read-only `unread` service to plugins while keeping
 * the mutable host registries (`quietAgents`, `shadowReports`) off the Cordis
 * proxy, following the same rules as `provideDeviceSettings`. Shadow
 * diagnostics are exposed only to host code and bundled plugins. */
export function provideUnread(ctx: Context): UnreadHostRegistries {
  const contributions = createContributions<QuietAgentConversations>(ctx);
  const quietAgents = createQuietAgentRegistry(contributions);
  const shadowReports = createShadowReportRegistry();
  ctx.effect(() => () => {
    quietAgents.dispose();
    shadowReports.dispose();
  });
  const readShadow = (): ShadowReport | undefined => shadowReports.snapshot();
  const watchShadow = (listener: () => void): (() => void) => {
    if (typeof listener !== "function")
      throw new Error("subscribeShadow needs a listener function");
    return shadowReports.subscribe(listener);
  };
  const allowBundled = (scope: Context) => {
    const owner = scope.pluginOwner;
    return !!owner && isBundledOwner(owner);
  };
  // Registries stay in this closure: cordis hands plugins a proxy that reads
  // any data property, private ones included.
  class UnreadService extends Service implements Unread {
    constructor() {
      super(ctx, "unread");
      // Frozen, so no plugin can replace a method for the others. cordis's
      // proxy answers `ctx` with the caller's scope, which a frozen data
      // property would forbid, so `ctx` becomes an accessor first.
      Object.defineProperty(this, "ctx", { get: () => ctx });
      Object.defineProperty(this, "shadow", {
        enumerable: false,
        configurable: false,
        get(this: { ctx: Context }) {
          return allowBundled(this.ctx) ? readShadow : undefined;
        },
      });
      Object.defineProperty(this, "subscribeShadow", {
        enumerable: false,
        configurable: false,
        get(this: { ctx: Context }) {
          return allowBundled(this.ctx) ? watchShadow : undefined;
        },
      });
      Object.freeze(this);
    }
    quietAgentConversations(contribution: QuietAgentConversations) {
      if (
        !contribution ||
        typeof contribution.id !== "string" ||
        !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(contribution.id) ||
        typeof contribution.conversations !== "function" ||
        typeof contribution.subscribe !== "function" ||
        (contribution.mentionsOfMe !== undefined &&
          typeof contribution.mentionsOfMe !== "function") ||
        (contribution.mentionRefusalHint !== undefined &&
          typeof contribution.mentionRefusalHint !== "string")
      )
        throw new Error(
          "Quiet agent conversations need an id, conversations() and subscribe()",
        );
      return contributions.register(this.ctx, contribution);
    }
  }
  Object.freeze(UnreadService.prototype);
  new UnreadService();
  return { quietAgents, shadowReports };
}
