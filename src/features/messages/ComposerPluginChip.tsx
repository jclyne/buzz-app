import { useRef, useState, useSyncExternalStore } from "react";
import {
  PopoverPopup,
  PopoverRoot,
  PopoverTrigger,
} from "../../shared/design-system/ui/Popover";
import { InlineChipFrame } from "../../shared/design-system/ui/InlineChip";
import type {
  ComposerAccessory,
  ComposerChip,
  ContributionReader,
} from "../conversation/contracts";
import { ContributionBoundary } from "../conversation/ContributionBoundary";
import type { ComposerToken } from "./composer-token";

type PluginToken = Extract<ComposerToken, { kind: "plugin" }>;

export const pluginChip = (token: PluginToken): ComposerChip =>
  Object.freeze({
    id: token.id,
    label: token.label,
    ...(token.context !== undefined ? { context: token.context } : {}),
  });

/** A plugin's chip in the draft. The host draws the chip; pressing it opens
 * the owning accessory's chip `component` in a popover, or calls its `open`.
 * A chip whose owner is gone (disabled, removed) still shows its label. */
export function ComposerPluginChip({
  token,
  registry,
  remove,
  returnCaret,
}: {
  token: PluginToken;
  registry: ContributionReader<ComposerAccessory> | undefined;
  remove(): boolean;
  returnCaret(): boolean;
}) {
  const entries = useSyncExternalStore(
    registry?.subscribe ?? noSubscribe,
    registry?.snapshot ?? none,
    registry?.snapshot ?? none,
  );
  const owner = entries.find((entry) => entry.key === token.owner);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const chip = pluginChip(token);
  const Icon = owner?.chip?.icon;
  const frame = {
    kind: "plugin" as const,
    label: token.label,
    icon: Icon ? (
      <ContributionBoundary fallback={null}>
        <Icon chip={chip} />
      </ContributionBoundary>
    ) : undefined,
    "aria-label": token.label,
  };
  /** Whether focus still belongs to the chip: on its trigger or details, or
   * nowhere. */
  const focusReturning = () => {
    const active = trigger.current?.ownerDocument.activeElement;
    return (
      !active ||
      active === trigger.current ||
      active === active.ownerDocument.body ||
      !!popup.current?.contains(active)
    );
  };
  const Component = owner?.chip?.component;
  if (Component)
    return (
      <PopoverRoot open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          ref={trigger}
          render={<InlineChipFrame {...frame} as="button" />}
        />
        <PopoverPopup
          ref={popup}
          aria-label={token.label}
          // Focus bound for the chip goes on to the text after it. Focus the
          // user moved elsewhere stays there.
          finalFocus={() => {
            // A function here replaces Base UI's own check, so focus moved
            // elsewhere must be left alone explicitly.
            if (!focusReturning()) return false;
            return !returnCaret();
          }}
        >
          <ContributionBoundary
            fallback={<p role="status">{owner.title} unavailable</p>}
          >
            <Component
              chip={chip}
              // The chip goes with its details; the caret takes its place.
              // A remove kept past a disabled or reloaded owner does nothing.
              remove={() => {
                if (
                  registry?.snapshot().find((e) => e.key === token.owner) !==
                  owner
                )
                  return false;
                // Read before the trigger goes: a remove that finishes after
                // the user typed elsewhere leaves their caret alone.
                const returning = focusReturning();
                const removed = remove();
                if (removed && returning) returnCaret();
                return removed;
              }}
              close={() => setOpen(false)}
            />
          </ContributionBoundary>
        </PopoverPopup>
      </PopoverRoot>
    );
  const onOpen = owner?.chip?.open;
  if (onOpen)
    return (
      <InlineChipFrame
        {...frame}
        as="button"
        onClick={() => {
          try {
            onOpen(chip);
          } catch (error) {
            console.warn(`Chip ${owner.key} failed to open`, error);
          }
        }}
      />
    );
  return <InlineChipFrame {...frame} />;
}

const none = () => noEntries;
const noEntries: readonly never[] = [];
const noSubscribe = () => () => {};
