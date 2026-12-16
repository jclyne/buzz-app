import { afterEach, expect, it, vi } from "vitest";
import {
  ACTIVITY_MODE_OVERRIDE_KEY,
  activityV1BuildMode,
  activityV1Mode,
} from "./activity-flag";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const stubStorage = (values: Map<string, string>) =>
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });

it.each([
  [undefined, "off"],
  ["", "off"],
  ["0", "off"],
  ["off", "off"],
  ["unexpected", "off"],
  ["shadow", "shadow"],
  ["1", "on"],
  ["on", "on"],
] as const)(
  "parses VITE_BUZZ_RELAY_V1_UNREAD=%s as %s",
  (envValue, expected) => {
    vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", envValue ?? "");
    expect(activityV1BuildMode()).toBe(expected);
    expect(activityV1Mode()).toBe(expected);
  },
);

it("applies the localStorage override only when the build mode is not off", () => {
  const values = new Map<string, string>();
  stubStorage(values);

  // Build off: override cannot opt stable or OSS builds in.
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", "");
  values.set(ACTIVITY_MODE_OVERRIDE_KEY, "shadow");
  expect(activityV1Mode()).toBe("off");
  values.set(ACTIVITY_MODE_OVERRIDE_KEY, "on");
  expect(activityV1Mode()).toBe("off");

  // Build shadow: override can switch to off, shadow, or on.
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", "shadow");
  values.set(ACTIVITY_MODE_OVERRIDE_KEY, "off");
  expect(activityV1Mode()).toBe("off");
  values.set(ACTIVITY_MODE_OVERRIDE_KEY, "on");
  expect(activityV1Mode()).toBe("on");
  values.set(ACTIVITY_MODE_OVERRIDE_KEY, "shadow");
  expect(activityV1Mode()).toBe("shadow");

  // Invalid override falls back to build mode.
  values.set(ACTIVITY_MODE_OVERRIDE_KEY, "bogus");
  expect(activityV1Mode()).toBe("shadow");

  // Build on: override can downgrade to shadow or off.
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", "on");
  values.set(ACTIVITY_MODE_OVERRIDE_KEY, "shadow");
  expect(activityV1Mode()).toBe("shadow");
  values.set(ACTIVITY_MODE_OVERRIDE_KEY, "off");
  expect(activityV1Mode()).toBe("off");
});

it("falls back to build mode when localStorage throws", () => {
  vi.stubEnv("VITE_BUZZ_RELAY_V1_UNREAD", "shadow");
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
  });
  expect(activityV1Mode()).toBe("shadow");
});
