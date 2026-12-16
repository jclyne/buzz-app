import { prepareSoloMove } from "../channel-navigation/solo-navigation";
import { channelIdentity } from "../relay/channel-labels";
import { openMetadata } from "../relay/discovery";
import type { RelayEvent } from "../relay/events";
import { settledRosterSigner } from "./settled-roster-signer";
import type { RelaySession } from "../relay/session";
import { validSidebarChannelId } from "../relay/sidebar-edits";
import { workspaceSectionOrder } from "../relay/sidebar-preferences";
import { regionLabels } from "../solo/region-labels";
import {
  loadChannelSetup,
  loadChatSetup,
  shareableInstructions,
} from "../solo/workspace";
import type { AgentKey } from "./membership";
import type { AgentsNative } from "./native";
import type { Agent, Workspaces } from "./types";
import { workspaceLookups } from "./workspace-lookup";

/** Minimal community binding surface needed for fenced sidebar workspace operations. */
export type WorkspaceBinding = Readonly<{
  viewer: string;
  session: RelaySession;
  controller: AbortController;
}>;

export type AgentWorkspacesDeps = Readonly<{
  native: AgentsNative | undefined;
  bindingOf(agent: Agent): WorkspaceBinding | undefined;
  liveMember(key: AgentKey): unknown;
}>;

/** Names of the sidebar's built-in sections, by order key. */
const SIDEBAR_SECTION_NAMES: Readonly<Record<string, string>> = {
  pages: "Pages",
  solo: "Solo",
  starred: "Starred",
  channels: "Channels",
  forums: "Forums",
  dms: "Direct messages",
};

/** A workspace name, trimmed, as the New workspace dialog takes it. */
function workspaceName(name: string) {
  const trimmed = name.trim();
  if (!validSidebarChannelId(trimmed))
    throw new Error("A workspace name has 1 to 256 characters");
  return trimmed;
}

/** Creates the fenced sidebar-workspace control surface for an agent run. */
export function createAgentWorkspaces(
  agent: Agent,
  deps: AgentWorkspacesDeps,
): Workspaces | undefined {
  if (!deps.bindingOf(agent)) return undefined;
  // Each operation acts in the session live when it starts, which a
  // reload replaces; its later reads and writes stay fenced to it.
  const operation = () => {
    const binding = deps.bindingOf(agent);
    if (!binding)
      throw new Error(
        "The requesting agent's community is no longer connected",
      );
    return { binding, ...fenced(binding) };
  };
  const errorText = (error: unknown) =>
    error instanceof Error ? error.message : String(error);
  const fenced = (binding: WorkspaceBinding) => {
    const check = (signal: AbortSignal) => {
      signal.throwIfAborted();
      binding.controller.signal.throwIfAborted();
      if (deps.bindingOf(agent) !== binding || !deps.liveMember(agent.key))
        throw new Error(
          "The requesting agent's community is no longer connected",
        );
    };
    const readFiling = async (signal: AbortSignal) => {
      check(signal);
      if (!binding.session.snapshotRead || !binding.session.relayAuthor)
        throw new Error("Workspace authority is unavailable");
      const preferences = binding.session.sidebarPreferences;
      await preferences.refresh();
      check(signal);
      const state = preferences.snapshot();
      if (state.status !== "ready" || state.cached || !preferences.writable)
        throw new Error(state.error ?? "Workspaces are unavailable");
      return state.data ?? { sections: [], assignments: {} };
    };
    const list = async (signal: AbortSignal) =>
      (await readFiling(signal)).sections.map(({ id, name }) => ({
        id,
        name,
      }));
    const lookup = async (signal: AbortSignal) => {
      const authority = binding.session.relayAuthor;
      const native = deps.native;
      if (!native || !authority)
        throw new Error("Workspace authority is unavailable");
      const filing = await readFiling(signal);
      return workspaceLookups(
        filing,
        agent.pubkey,
        binding.viewer,
        authority,
        async (filters) => {
          check(signal);
          const events = await native.query(agent, filters);
          check(signal);
          return events;
        },
        binding.session.membershipAuthority === true,
        // NIP-MA: only the signer the viewer's chain settled on.
        async (channel, found, read) => {
          const signer = await settledRosterSigner(
            binding.session,
            channel,
            found,
            signal,
            read,
          );
          check(signal);
          return signer;
        },
      );
    };
    const known = async (workspace: string, signal: AbortSignal) => {
      if (!(await list(signal)).some(({ id }) => id === workspace))
        throw new Error("No such workspace; use workspace_list");
    };
    /** Relay-owned metadata and roster of `id`, read as the owner. */
    const conversation = async (id: string, signal: AbortSignal) => {
      const author = binding.session.relayAuthor ?? "";
      const events = await binding.session.snapshotRead?.(
        [
          {
            kinds: [39000, 39002],
            authors: [author],
            "#d": [id],
            limit: 2,
            consistency: "strong",
          },
        ],
        { signal },
      );
      check(signal);
      const find = (
        found: readonly RelayEvent[] | undefined,
        kind: number,
        signer: string,
      ) =>
        found?.find(
          (event) =>
            event.kind === kind &&
            event.pubkey === signer &&
            event.tags.some(([key, value]) => key === "d" && value === id),
        );
      const metadata = find(events, 39000, author);
      // NIP-MA: the channel's membership authority signs its roster, if any,
      // once the viewer's chain has settled on it.
      const signer = await settledRosterSigner(
        binding.session,
        id,
        metadata,
        signal,
      );
      const roster =
        signer === author
          ? find(events, 39002, author)
          : find(
              await binding.session.snapshotRead?.(
                [
                  {
                    kinds: [39002],
                    authors: [signer],
                    "#d": [id],
                    limit: 1,
                    consistency: "strong",
                  },
                ],
                { signal },
              ),
              39002,
              signer,
            );
      check(signal);
      const member = (key: string) =>
        !!roster?.tags.some(([name, value]) => name === "p" && value === key);
      return {
        metadata,
        member,
        // Filed only where the owner's sidebar can list it.
        visible:
          !!metadata && (member(binding.viewer) || openMetadata(metadata)),
        // A region's chats are placed by the region, as in Move to.
        regional:
          !!metadata &&
          regionLabels(channelIdentity(metadata).labels).length > 0,
      };
    };
    return { check, list, known, conversation, lookup };
  };
  return {
    list: async (signal: AbortSignal) => operation().list(signal),
    conversations: async (workspace, includeArchived, signal) =>
      (await operation().lookup(signal)).conversations(
        workspace,
        includeArchived,
      ),
    locate: async (channel, signal) =>
      (await operation().lookup(signal)).locate(channel),
    defaults: async (workspace, chat, signal) => {
      const { binding, check, known } = operation();
      await known(workspace, signal);
      // As New channel: without saved defaults here, there are none.
      if (!binding.session.channelKit.available)
        return { canvas: "", agents: [], skipped: [] };
      const { session } = binding;
      if (!chat.solo) {
        const setup = await loadChannelSetup(session, workspace);
        check(signal);
        return setup;
      }
      const setup = await loadChatSetup(session, workspace);
      check(signal);
      // Local folders stay with the owner and their own agents, as in
      // New chat; anyone else in the chat gets only the instructions.
      const own = () =>
        new Set([
          binding.viewer,
          agent.pubkey,
          ...setup.agents,
          ...session.agentChoices
            .snapshot()
            .identities.map(({ pubkey }) => pubkey),
        ]);
      let owned = own();
      if (chat.members.some((key) => !owned.has(key))) {
        await session.agentChoices.refresh();
        check(signal);
        owned = own();
      }
      return {
        canvas: chat.members.every((key) => owned.has(key))
          ? setup.canvas
          : shareableInstructions(setup.canvas),
        agents: setup.agents,
        skipped: setup.skipped,
      };
    },
    prepare: async (workspace, audience, signal) => {
      const { binding, check, known, conversation } = operation();
      if (!audience.open && !audience.members.includes(binding.viewer))
        throw new Error(
          "Your owner can't see this conversation; make it open, or include your owner in members",
        );
      await known(workspace, signal);
      const active = AbortSignal.any([signal, binding.controller.signal]);
      return async (created) => {
        let id: string | undefined;
        try {
          check(active);
          id = created.tags.find(([key]) => key === "h")?.[1];
          if (created.kind !== 9007 || created.pubkey !== agent.pubkey || !id)
            throw new Error("Not this agent's new conversation");
          // Read relay-owned authority, not an optimistic channel-list entry.
          const found = await conversation(id, active);
          if (
            !found.metadata ||
            found.regional ||
            !found.metadata.tags.some(
              ([key, value]) => key === "P" && value === agent.pubkey,
            ) ||
            !found.visible ||
            ![agent.pubkey, ...audience.members].every(found.member)
          )
            throw new Error(
              "New conversation's creator and members are not confirmed",
            );
        } catch (error) {
          return {
            status: "not-filed" as const,
            error: errorText(error),
          };
        }
        try {
          await binding.session.sidebarPreferences.assign(
            id,
            workspace,
            active,
          );
          check(active);
          return { status: "filed" as const };
        } catch (error) {
          // Assignment can enqueue durably before confirmation/cancellation fails.
          return {
            status: "unconfirmed" as const,
            error: errorText(error),
          };
        }
      };
    },
    move: async (id, workspace, signal) => {
      const { binding, check, list, known, conversation } = operation();
      if (workspace !== undefined) await known(workspace, signal);
      else await list(signal);
      const found = await conversation(id, signal);
      if (!found.visible)
        throw new Error("Your owner can't see this conversation");
      const managed = prepareSoloMove(binding.session, id);
      if (found.regional || managed)
        throw new Error(managed ?? "This chat is managed by its region.");
      const active = AbortSignal.any([signal, binding.controller.signal]);
      try {
        await binding.session.sidebarPreferences.assign(id, workspace, active);
        check(active);
        return { status: "filed" as const };
      } catch (error) {
        return {
          status: "unconfirmed" as const,
          error: errorText(error),
        };
      }
    },
    create: async (name, signal) => {
      const { binding, check, list } = operation();
      const trimmed = workspaceName(name);
      await list(signal);
      const preferences = binding.session.sidebarPreferences;
      const id = crypto.randomUUID();
      try {
        await preferences.createSection(
          { id, name: trimmed },
          AbortSignal.any([signal, binding.controller.signal]),
        );
      } catch (error) {
        // The store re-reads after an unconfirmed creation; a saved
        // workspace is created, so a retry makes no duplicate.
        if (
          !preferences
            .snapshot()
            .data?.sections.some((section) => section.id === id)
        )
          throw error;
      }
      check(signal);
      return id;
    },
    rename: async (workspace, name, signal) => {
      const { binding, check, known } = operation();
      const trimmed = workspaceName(name);
      await known(workspace, signal);
      await binding.session.sidebarPreferences.renameSection(
        workspace,
        trimmed,
        undefined,
        AbortSignal.any([signal, binding.controller.signal]),
      );
      check(signal);
    },
    remove: async (workspace, signal) => {
      const { binding, check, known } = operation();
      await known(workspace, signal);
      await binding.session.sidebarPreferences.removeSection(
        workspace,
        AbortSignal.any([signal, binding.controller.signal]),
      );
      check(signal);
    },
    order: async (keys, signal) => {
      const { binding, check, list } = operation();
      await list(signal);
      const preferences = binding.session.sidebarPreferences;
      const entries = () => {
        const data = preferences.snapshot().data;
        // Older layouts order only workspaces, not the built-in sections.
        if (!data || !Array.isArray(data.sectionOrder))
          throw new Error("Sidebar order is unavailable");
        const names = new Map(
          data.sections.map(({ id, name }) => [`group:${id}`, name]),
        );
        return workspaceSectionOrder(data).map((key) => ({
          key,
          name: names.get(key) ?? SIDEBAR_SECTION_NAMES[key] ?? key,
        }));
      };
      const current = entries();
      if (!keys) return current;
      const live = new Set(current.map(({ key }) => key));
      const unknown = keys.filter((key) => !live.has(key));
      if (unknown.length)
        throw new Error(
          `Not in the sidebar: ${unknown.join(", ")}; use workspace_order`,
        );
      if (!keys.length || new Set(keys).size !== keys.length)
        throw new Error("order must list sections once each");
      // The store projects the order it is given as the whole order, so
      // send the full list: the listed keys, then the rest in place.
      const wanted = new Set(keys);
      const full = [
        ...keys,
        ...current.map(({ key }) => key).filter((key) => !wanted.has(key)),
      ];
      await preferences.reorderSections(
        keys[0] ?? "",
        full,
        AbortSignal.any([signal, binding.controller.signal]),
      );
      check(signal);
      return entries();
    },
  };
}
