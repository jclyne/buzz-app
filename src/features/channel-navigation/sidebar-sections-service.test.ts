import { Context } from "@deepseek-ai/cordis";
import { afterEach, expect, it, vi } from "vitest";
import { SidebarSectionsService } from "./sidebar-sections-service";

const rows = {
  snapshot: () => [{ id: "row", label: "Row" }],
  subscribe: () => () => {},
};
const section = {
  version: 1 as const,
  id: "work",
  title: "Work",
  icon: "W",
  rows,
  select: () => ({ version: 1 as const, kind: "home" as const }),
};

function rootContext() {
  const root = new Context();
  root.provide("pluginStatus", {
    isActive: () => true,
    subscribe: () => () => {},
  });
  return root;
}

afterEach(() => vi.restoreAllMocks());

it("registers rows and custom cards from any plugin as one list of cards, disposed with the plugin", async () => {
  const root = rootContext();
  const registry = new SidebarSectionsService(root);
  const scope = root.extend({
    pluginOwner: { id: "example.plugin", revision: "one" },
  });
  const Body = () => null;
  const fiber = scope.plugin((ctx) => {
    ctx.sidebarSections?.register(section);
    ctx.sidebarSections?.registerCard?.({
      id: "chart",
      title: "Chart",
      component: Body,
    });
    expect(() =>
      ctx.sidebarSections?.registerCard?.({
        id: "work",
        title: "Taken",
        icon: "T",
        component: Body,
      }),
    ).toThrow();
    expect(() =>
      ctx.sidebarSections?.registerCard?.({
        id: "bare",
        title: "Bare",
        icon: "B",
      } as never),
    ).toThrow();
  });
  await fiber.await();

  expect(registry.snapshot()).toMatchObject([
    {
      id: "work",
      title: "Work",
      key: "example.plugin/work",
      pluginId: "example.plugin",
      revision: "one",
    },
    { id: "chart", key: "example.plugin/chart", component: Body },
  ]);
  await fiber.dispose();
  expect(registry.snapshot()).toEqual([]);
  await root.fiber.dispose();
});

it("ignores an unsupported contribution version without failing plugin activation", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const root = rootContext();
  const registry = new SidebarSectionsService(root);
  const applied = vi.fn();
  const fiber = root
    .extend({ pluginOwner: { id: "example.plugin", revision: "one" } })
    .plugin((ctx) => {
      ctx.reflect.get("sidebarSections")?.register({
        ...section,
        version: 2,
      } as never);
      applied();
    });

  await fiber.await();
  expect(registry.snapshot()).toEqual([]);
  expect(applied).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledOnce();
  await root.fiber.dispose();
});

it("lets a plugin use an older host that does not provide sidebar sections", async () => {
  const root = new Context();
  const registerPage = vi.fn();
  root.provide("pages", { register: registerPage } as never);
  const fiber = root
    .extend({ pluginOwner: { id: "example.plugin", revision: "one" } })
    .plugin((ctx) => {
      ctx.reflect.get("sidebarSections")?.register(section);
      ctx.pages.register({
        id: "page",
        title: "Page",
        component: () => null,
      });
    });

  await fiber.await();
  expect(registerPage).toHaveBeenCalledWith(
    expect.objectContaining({ id: "page", title: "Page" }),
  );
  await root.fiber.dispose();
});

it("limits preview sources to bundled owners and removes them on disposal", async () => {
  const { bundledOwner } = await import("../../plugins/provenance");
  const root = rootContext();
  const registry = new SidebarSectionsService(root);
  const source = {
    version: 2 as const,
    id: "inventory",
    scope: "team" as const,
    context: "buzz.channels/messages",
    component: () => null,
  };
  const unbundled = root.extend({
    pluginOwner: { id: "example.plugin", revision: "one" },
  });
  expect(() => unbundled.sidebarSections?.registerSource?.(source)).toThrow(
    /bundled/,
  );
  // Claiming the bundled plugin's public name is not provenance.
  expect(() =>
    root
      .extend({ pluginOwner: { id: "buzz.channels", revision: "bundled" } })
      .sidebarSections?.registerSource?.(source),
  ).toThrow(/bundled/);
  expect(registry.sourceSnapshot()).toEqual([]);
  const fiber = root
    .extend({
      pluginOwner: bundledOwner({ id: "buzz.channels", revision: "bundled" }),
    })
    .plugin((ctx) => ctx.sidebarSections?.registerSource?.(source));
  await fiber.await();
  expect(registry.sourceSnapshot()).toMatchObject([
    { key: "buzz.channels/inventory", pluginId: "buzz.channels" },
  ]);
  expect(registry.snapshot()).toEqual([]);
  await fiber.dispose();
  expect(registry.sourceSnapshot()).toEqual([]);
  await root.fiber.dispose();
});

it("owns neutral sidebar contexts as bundled contributions and removes them on disposal", async () => {
  const { bundledOwner } = await import("../../plugins/provenance");
  const root = rootContext();
  const registry = new SidebarSectionsService(root);
  const context = {
    id: "navigation",
    matches: () => true,
    component: () => null,
  };
  expect(() =>
    root
      .extend({ pluginOwner: { id: "example.plugin", revision: "one" } })
      .sidebarSections?.registerContext?.(context),
  ).toThrow(/bundled/);
  const fiber = root
    .extend({
      pluginOwner: bundledOwner({ id: "example.navigation", revision: "one" }),
    })
    .plugin((ctx) => {
      ctx.sidebarSections?.registerContext?.(context);
    });
  await fiber.await();
  expect(registry.contextSnapshot()).toEqual([
    expect.objectContaining({
      key: "example.navigation/navigation",
      component: context.component,
    }),
  ]);
  await fiber.dispose();
  expect(registry.contextSnapshot()).toEqual([]);
  await root.fiber.dispose();
});

it("scopes soloRegion sidebar cards to the owning plugin's non-composing handle", async () => {
  const { createSoloRegionFixture } = await import("./solo-navigation-testing");
  const solo = createSoloRegionFixture();
  const listeners = new Set<() => void>();
  vi.spyOn(solo.root.pluginStatus, "subscribe").mockImplementation(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  );
  const registry = new SidebarSectionsService(solo.root);
  expect(registry.soloRegionCards).toBe(true);

  const owned = await solo.register({ id: "board", title: "Board" }, "alpha");
  const composing = await solo.register(
    { id: "composed", title: "Composed", composeWorkspaces: true },
    "alpha",
  );
  const alphaCtx = solo.root.extend({
    pluginOwner: { id: "alpha", revision: "one" },
  });
  const betaCtx = solo.root.extend({
    pluginOwner: { id: "beta", revision: "one" },
  });

  // Forged handle, cross-plugin handle, composing handle, and mixed card props are rejected.
  expect(() =>
    alphaCtx.sidebarSections?.registerCard?.({
      id: "forged",
      title: "Forged",
      soloRegion: { ...owned.handle },
    }),
  ).toThrow(/soloNavigation\.registerSource/);
  expect(() =>
    betaCtx.sidebarSections?.registerCard?.({
      id: "stolen",
      title: "Stolen",
      soloRegion: owned.handle,
    }),
  ).toThrow(/own plugin/);
  expect(() =>
    alphaCtx.sidebarSections?.registerCard?.({
      id: "composed",
      title: "Composed",
      soloRegion: composing.handle,
    }),
  ).toThrow(/workspace-composing/);
  expect(() =>
    alphaCtx.sidebarSections?.registerCard?.({
      id: "mixed",
      title: "Mixed",
      soloRegion: owned.handle,
      component: () => null,
    } as never),
  ).toThrow(/component, actions, state, collapsible, header or padding/);
  expect(() =>
    alphaCtx.sidebarSections?.registerCard?.({
      id: "unpadded-solo",
      title: "Board",
      soloRegion: owned.handle,
      padding: false,
    } as never),
  ).toThrow(/component, actions, state, collapsible, header or padding/);
  expect(() =>
    alphaCtx.sidebarSections?.registerCard?.({
      id: "stateful-solo",
      title: "Board",
      soloRegion: owned.handle,
      state: { snapshot: () => ({}), subscribe: () => () => {} },
    } as never),
  ).toThrow(/component, actions, state, collapsible, header or padding/);
  expect(() =>
    alphaCtx.sidebarSections?.registerCard?.({
      id: "fixed-solo",
      title: "Board",
      soloRegion: owned.handle,
      collapsible: false,
    } as never),
  ).toThrow(/component, actions, state, collapsible, header or padding/);

  const active = vi
    .spyOn(solo.root.pluginStatus, "isActive")
    .mockReturnValue(false);
  const fiber = alphaCtx.plugin((ctx) => {
    expect(() =>
      ctx.sidebarSections?.registerCard?.({
        id: "renamed",
        title: "Different title",
        soloRegion: owned.handle,
      }),
    ).toThrow(/same title/);
    ctx.sidebarSections?.registerCard?.({
      id: "board",
      title: "Board",
      soloRegion: owned.handle,
    });
    expect(() =>
      ctx.sidebarSections?.registerCard?.({
        id: "board-copy",
        title: "Board",
        soloRegion: owned.handle,
      }),
    ).toThrow(/already has a sidebar card/);
  });
  await fiber.await();

  expect(registry.snapshot()).toEqual([]);
  active.mockReturnValue(true);
  for (const listener of listeners) listener();
  expect(registry.snapshot()).toMatchObject([
    { id: "board", key: "alpha/board", soloRegion: owned.handle },
  ]);
  await fiber.dispose();
  expect(registry.snapshot().some((card) => card.pluginId === "alpha")).toBe(
    false,
  );
  const replacement = alphaCtx.plugin((ctx) => {
    ctx.sidebarSections?.registerCard?.({
      id: "replacement",
      title: "Board",
      soloRegion: owned.handle,
    });
  });
  await replacement.await();
  expect(registry.snapshot().some((card) => card.id === "replacement")).toBe(
    true,
  );
  await solo.dispose();
});

it("accepts padding: false on titled and headerless cards and rejects other values", async () => {
  const root = rootContext();
  const registry = new SidebarSectionsService(root);
  const scope = root.extend({
    pluginOwner: { id: "example.plugin", revision: "one" },
  });
  const Body = () => null;
  const fiber = scope.plugin((ctx) => {
    ctx.sidebarSections?.registerCard?.({
      id: "titled-bleed",
      title: "Titled bleed",
      padding: false,
      component: Body,
    });
    ctx.sidebarSections?.registerCard?.({
      id: "headerless-bleed",
      title: "Headerless bleed",
      header: false,
      padding: false,
      component: Body,
    });
    for (const padding of [true, "none", 0, null]) {
      expect(() =>
        ctx.sidebarSections?.registerCard?.({
          id: "invalid-padding",
          title: "Invalid padding",
          padding,
          component: Body,
        } as never),
      ).toThrow(/padding must be false or left out/);
    }
  });
  await fiber.await();

  expect(registry.snapshot()).toMatchObject([
    { id: "titled-bleed", padding: false },
    { id: "headerless-bleed", header: false, padding: false },
  ]);
  await root.fiber.dispose();
});

it("publishes conversationRows and cardLifecycle markers and validates state and collapsible", async () => {
  const root = rootContext();
  const registry = new SidebarSectionsService(root);
  expect(registry.conversationRows).toBe(true);
  expect(registry.cardLifecycle).toBe(true);
  expect(registry.conversationClaiming).toBe(true);
  const scope = root.extend({
    pluginOwner: { id: "example.plugin", revision: "one" },
  });
  const Body = () => null;
  const state = {
    snapshot: () => ({ hidden: false, metadata: "3" }),
    subscribe: () => () => {},
  };
  const fiber = scope.plugin((ctx) => {
    ctx.sidebarSections?.registerCard?.({
      id: "queue",
      title: "Review queue",
      collapsible: false,
      state,
      component: Body,
    });
    for (const collapsible of [true, "never", 0, null]) {
      expect(() =>
        ctx.sidebarSections?.registerCard?.({
          id: "bad-collapse",
          title: "Bad collapse",
          collapsible,
          component: Body,
        } as never),
      ).toThrow(/collapsible must be false or left out/);
    }
    for (const badState of [
      null,
      {},
      { snapshot: () => ({}) },
      { subscribe: () => () => {} },
    ]) {
      expect(() =>
        ctx.sidebarSections?.registerCard?.({
          id: "bad-state",
          title: "Bad state",
          state: badState,
          component: Body,
        } as never),
      ).toThrow(/state needs snapshot and subscribe functions/);
    }
  });
  await fiber.await();

  expect(registry.snapshot()).toMatchObject([
    { id: "queue", collapsible: false, state },
  ]);
  await root.fiber.dispose();
});
