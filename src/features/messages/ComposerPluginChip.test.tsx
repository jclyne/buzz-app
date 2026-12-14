// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type {
  ComposerAccessory,
  ComposerChipProps,
} from "../conversation/contracts";
import { ComposerPluginChip } from "./ComposerPluginChip";

afterEach(cleanup);

const token = {
  kind: "plugin" as const,
  id: "plan",
  label: "Launch plan",
  owner: "example/plans",
  context: "Ship it",
};

function setup(
  remove: () => boolean,
  icon?: NonNullable<ComposerAccessory["chip"]>["icon"],
  keep?: (remove: () => boolean) => void,
) {
  const returnCaret = vi.fn(() => true);
  function Details({ remove, close }: ComposerChipProps) {
    return (
      <>
        <button type="button" onClick={() => remove()}>
          Remove
        </button>
        <button type="button" onClick={close}>
          Done
        </button>
        <button type="button" onClick={() => keep?.(remove)}>
          Later
        </button>
      </>
    );
  }
  const entry = {
    key: token.owner,
    pluginId: "example",
    revision: "1",
    id: "plans",
    title: "Plans",
    component: () => null,
    chip: { component: Details, icon },
  } as unknown as ComposerAccessory & {
    key: string;
    pluginId: string;
    revision: string;
  };
  const entries = [entry];
  render(
    <>
      <button type="button">Elsewhere</button>
      <ComposerPluginChip
        token={token}
        registry={{ snapshot: () => entries, subscribe: () => () => {} }}
        remove={remove}
        returnCaret={returnCaret}
      />
    </>,
  );
  return { returnCaret, entries };
}

it("names its details after the chip and returns the caret once a removal succeeds", async () => {
  const user = userEvent.setup();
  const remove = vi.fn(() => true);
  const { returnCaret } = setup(remove);
  await user.click(screen.getByRole("button", { name: "Launch plan" }));
  expect(
    await screen.findByRole("dialog", { name: "Launch plan" }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Remove" }));
  expect(remove).toHaveBeenCalledOnce();
  expect(returnCaret).toHaveBeenCalled();
});

it("leaves the caret alone when a removal fails, and removes nothing once its owner reloads", async () => {
  const user = userEvent.setup();
  const remove = vi.fn(() => false);
  const { returnCaret, entries } = setup(remove);
  await user.click(screen.getByRole("button", { name: "Launch plan" }));
  await user.click(await screen.findByRole("button", { name: "Remove" }));
  expect(returnCaret).not.toHaveBeenCalled();
  // Details still open from the old owner can't remove the chip.
  entries[0] = { ...entries[0] } as (typeof entries)[0];
  await user.click(screen.getByRole("button", { name: "Remove" }));
  expect(remove).toHaveBeenCalledOnce();
});

it("keeps focus the user moved elsewhere when the details close", async () => {
  const user = userEvent.setup();
  const { returnCaret } = setup(() => true);
  await user.click(screen.getByRole("button", { name: "Launch plan" }));
  await screen.findByRole("dialog", { name: "Launch plan" });
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  await act(async () => {});
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(returnCaret).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
});

it("leaves the caret alone when a removal finishes after focus moved elsewhere", async () => {
  const user = userEvent.setup();
  let later: (() => boolean) | undefined;
  const remove = vi.fn(() => true);
  const { returnCaret } = setup(remove, undefined, (removeChip) => {
    later = removeChip;
  });
  await user.click(screen.getByRole("button", { name: "Launch plan" }));
  await user.click(await screen.findByRole("button", { name: "Later" }));
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  await act(async () => {});
  expect(returnCaret).not.toHaveBeenCalled();
  let removed: boolean | undefined;
  act(() => {
    removed = later?.();
  });
  expect(removed).toBe(true);
  expect(remove).toHaveBeenCalledOnce();
  expect(returnCaret).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
});

it("keeps a chip whose icon fails labelled and openable", async () => {
  const user = userEvent.setup();
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  setup(
    () => true,
    () => {
      throw new Error("icon failed");
    },
  );
  await user.click(screen.getByRole("button", { name: "Launch plan" }));
  expect(
    await screen.findByRole("dialog", { name: "Launch plan" }),
  ).toBeInTheDocument();
  quiet.mockRestore();
});
