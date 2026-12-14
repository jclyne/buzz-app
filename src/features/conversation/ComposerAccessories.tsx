import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Contribution } from "../../plugins/contributions";
import type {
  ComposerAccessory,
  ComposerAccessoryProps,
  ComposerChip,
  ComposerChips,
  ContributionReader,
} from "./contracts";
import { ContributionBoundary, contributionKey } from "./ContributionBoundary";

/** The composer's commands for plugin chips, keyed by the owning
 * contribution; `ComposerAccessories` hands each owner only its own. */
export type DraftChips = Readonly<{
  list: readonly (ComposerChip & { owner: string })[];
  insert(owner: string, chip: ComposerChip): boolean;
  remove(owner: string, id: string): boolean;
  update(owner: string, chip: ComposerChip): boolean;
}>;

export function ComposerAccessories({
  registry,
  placement,
  draftChips,
  ...props
}: ComposerAccessoryProps & {
  registry: ContributionReader<ComposerAccessory>;
  placement?: ComposerAccessory["placement"];
  draftChips?: DraftChips | undefined;
}) {
  const entries = useSyncExternalStore(
    registry.subscribe,
    registry.snapshot,
    registry.snapshot,
  );
  if (entries.length === 0) return props.renderMessageSummary?.() ?? null;
  const order = (entry: ComposerAccessory) =>
    Number.isFinite(entry.order) ? (entry.order ?? 0) : 0;
  const ordered = entries
    .filter(
      (entry) =>
        (entry.placement ?? "composer") ===
        (placement ?? (props.message ? "message" : "composer")),
    )
    .sort(
      (a, b) =>
        order(a) - order(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
  const decorator = props.renderMessageSummary
    ? ordered.find((entry) => entry.decoratesMessageSummary)
    : undefined;
  return (
    <>
      {!decorator && props.renderMessageSummary?.()}
      {ordered.map((entry) => (
        <ContributionBoundary
          key={`${contributionKey(entry)}:${props.scope}:${props.channelId}:${props.message?.id ?? props.threadRootId ?? ""}`}
          fallback={
            <>
              {entry === decorator && props.renderMessageSummary?.()}
              <p role="status">{entry.title} unavailable</p>
            </>
          }
        >
          <OwnedAccessory
            entry={entry}
            registry={registry}
            {...props}
            draftChips={entry.chip ? draftChips : undefined}
            renderMessageSummary={
              entry === decorator ? props.renderMessageSummary : undefined
            }
          />
        </ContributionBoundary>
      ))}
    </>
  );
}
const OwnedAccessory = memo(function OwnedAccessory({
  entry,
  registry,
  draftChips,
  ...props
}: ComposerAccessoryProps & {
  entry: Contribution<ComposerAccessory>;
  registry: ContributionReader<ComposerAccessory>;
  draftChips?: DraftChips | undefined;
}) {
  const current = useRef(props);
  useLayoutEffect(() => {
    current.current = props;
  });
  const canOpenThread = !!props.openThread;
  const [commands, setCommands] =
    useState<
      Pick<ComposerAccessoryProps, "open" | "openThread" | "onFocusedRemoval">
    >();
  useLayoutEffect(() => {
    let live = true;
    const session = props.session;
    const active = () =>
      live &&
      registry.snapshot().includes(entry) &&
      current.current.session === session;
    setCommands({
      open: (target) => active() && current.current.open(target),
      onFocusedRemoval: () => {
        if (active()) current.current.onFocusedRemoval?.();
      },
      openThread: canOpenThread
        ? () => active() && (current.current.openThread?.() ?? false)
        : undefined,
    });
    return () => {
      live = false;
    };
  }, [entry, registry, props.session, canOpenThread]);
  // Availability is read during render, so it follows this render's host;
  // dispatch goes through the committed one. Both end when this mount retires.
  const retired = useRef(false);
  useLayoutEffect(() => {
    retired.current = false;
    return () => {
      retired.current = true;
    };
  }, []);
  const hostCanOpen = props.canOpen;
  const canOpen = useMemo(
    () => (target: string) =>
      !retired.current &&
      registry.snapshot().includes(entry) &&
      hostCanOpen(target),
    [registry, entry, hostCanOpen],
  );
  const owned = useOwnedChips(draftChips, entry, registry);
  const Accessory = entry.component;
  return commands ? (
    <Accessory
      {...props}
      {...commands}
      canOpen={canOpen}
      {...(owned ? { chips: owned } : {})}
    />
  ) : (
    (props.renderMessageSummary?.() ?? null)
  );
});

/** One owner's chips: the list keeps its identity while they don't change,
 * and the commands end when the contribution retires. */
function useOwnedChips(
  draft: DraftChips | undefined,
  entry: Contribution<ComposerAccessory>,
  registry: ContributionReader<ComposerAccessory>,
): ComposerChips | undefined {
  const latest = useRef(draft);
  useLayoutEffect(() => {
    latest.current = draft;
  });
  const mine = (draft?.list ?? []).filter((chip) => chip.owner === entry.key);
  const signature = JSON.stringify(
    mine.map(({ id, label, context }) => [id, label, context ?? null]),
  );
  // Parsed back from the signature, so the list changes only when it does.
  const list = useMemo(
    () =>
      Object.freeze(
        (JSON.parse(signature) as [string, string, string | null][]).map(
          ([id, label, context]) =>
            Object.freeze({
              id,
              label,
              ...(context !== null ? { context } : {}),
            }),
        ),
      ),
    [signature],
  );
  const enabled = !!draft;
  return useMemo(() => {
    if (!enabled) return undefined;
    const live = () => registry.snapshot().includes(entry);
    return Object.freeze({
      list,
      insert: (chip: ComposerChip) =>
        live() && (latest.current?.insert(entry.key, chip) ?? false),
      remove: (id: string) =>
        live() && (latest.current?.remove(entry.key, id) ?? false),
      update: (chip: ComposerChip) =>
        live() && (latest.current?.update(entry.key, chip) ?? false),
    });
  }, [enabled, list, entry, registry]);
}
