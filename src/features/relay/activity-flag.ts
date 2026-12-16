/**
 * How this build uses the relay's `/buzz/v1` activity list:
 * - `"off"`: NIP-RS alone; no `/buzz/v1` requests, no shadow comparison.
 * - `"shadow"`: reads and writes `/buzz/v1` in the background while keeping
 *   NIP-RS on screen and comparing the two.
 * - `"on"`: displays `/buzz/v1` rows and badge totals.
 *
 * A `localStorage` override (`buzz-relay-v1-unread-mode`) applies only when
 * the build mode is not `"off"`, so stable and open-source builds never opt in.
 *
 * Functions, not constants, so tests can stub the env and storage per case.
 */

export type ActivityV1Mode = "off" | "shadow" | "on";

export const ACTIVITY_MODE_OVERRIDE_KEY = "buzz-relay-v1-unread-mode";

function parseBuildMode(raw: unknown): ActivityV1Mode {
  // `"on"` stays clamped to `"shadow"` until one-time NIP-RS carryover opens
  // the write hold (follow-up #5737), so no build displays relay rows while
  // marks cannot reach the relay.
  if (raw === "shadow" || raw === "1" || raw === "on") return "shadow";
  return "off";
}

function parseOverride(raw: string | null): ActivityV1Mode | undefined {
  if (raw === "off") return "off";
  if (raw === "shadow" || raw === "on") return "shadow";
  return undefined;
}

/** The mode compiled into this build via `VITE_BUZZ_RELAY_V1_UNREAD`. */
export const activityV1BuildMode = (): ActivityV1Mode =>
  parseBuildMode(import.meta.env.VITE_BUZZ_RELAY_V1_UNREAD);

const modeListeners = new Set<() => void>();

/** The active mode, allowing a `localStorage` override only when the build
 * mode is not `"off"`. */
export function activityV1Mode(): ActivityV1Mode {
  const build = activityV1BuildMode();
  if (build === "off") return "off";
  try {
    if (typeof localStorage === "undefined") return build;
    return (
      parseOverride(localStorage.getItem(ACTIVITY_MODE_OVERRIDE_KEY)) ?? build
    );
  } catch {
    return build;
  }
}

/** Updates the `localStorage` mode override when the build allows it. Returns
 * `false` when the build mode is `"off"` or storage is unavailable. */
export function setActivityV1ModeOverride(
  mode: ActivityV1Mode | null,
): boolean {
  if (activityV1BuildMode() === "off") return false;
  try {
    if (typeof localStorage === "undefined") return false;
    if (mode === null) localStorage.removeItem(ACTIVITY_MODE_OVERRIDE_KEY);
    else localStorage.setItem(ACTIVITY_MODE_OVERRIDE_KEY, mode);
    for (const listener of [...modeListeners]) listener();
    return true;
  } catch {
    return false;
  }
}

export function subscribeActivityV1Mode(listener: () => void): () => void {
  modeListeners.add(listener);
  return () => void modeListeners.delete(listener);
}
