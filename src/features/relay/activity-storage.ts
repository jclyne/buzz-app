/** Where one community's `/buzz/v1` activity list and carryover flags are kept
 * across restarts. */

/** Whether the carryover and mute move ran, kept apart from the list: a
 * corrupt or forgotten list never loses them, and they only ever turn on. */
export interface ActivityFlagStorage {
  load(): unknown;
  /** False when the value could not be saved, such as over quota. */
  save(value: unknown): boolean;
}

export interface ActivityStorage {
  load(): unknown;
  /** False when the list could not be saved. */
  save(value: unknown): boolean;
  /** Forgets the list only, never `flags` or `queue`. */
  clear(): void;
  flags?: ActivityFlagStorage | undefined;
  /** Pending read-state writes (`held` read marks and `pendingMutes`), kept
   * apart from durable one-time carryover `flags`. */
  queue?: ActivityFlagStorage | undefined;
}

const activityStorageKey = (scope: string) => `buzz-activity-v2:${scope}`;
const activityFlagsKey = (scope: string) => `buzz-activity-flags-v1:${scope}`;
const activityQueueKey = (scope: string) => `buzz-activity-queue-v1:${scope}`;

function safeLoad(key: string): unknown {
  try {
    if (typeof localStorage === "undefined") return;
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return;
  }
}

function safeSave(key: string, value: unknown): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Over quota or unavailable: keep in memory and let callers retry.
    return false;
  }
}

/** `localStorage` under one partition; a full or blocked store keeps the list
 * in memory only. */
export function browserActivityStorage(scope: string): ActivityStorage {
  const listKey = activityStorageKey(scope);
  const flagsKey = activityFlagsKey(scope);
  const queueKey = activityQueueKey(scope);
  return {
    load: () => safeLoad(listKey),
    save: (value) => safeSave(listKey, value),
    clear() {
      try {
        forgetActivityList(scope);
      } catch {
        // Unavailable storage holds nothing to forget.
      }
    },
    flags: {
      load: () => safeLoad(flagsKey),
      save: (value) => safeSave(flagsKey, value),
    },
    queue: {
      load: () => safeLoad(queueKey),
      save: (value) => safeSave(queueKey, value),
    },
  };
}

/** Clear cache: forget the saved list so the next read starts from page one,
 * keeping carryover flags and queued writes intact so one-time carryover never
 * reruns. */
export function forgetActivityList(scope: string) {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(activityStorageKey(scope));
}

/** Sign-out and partition erase: forget the saved list, carryover flags, and
 * queued writes for this partition. */
export function purgeActivityStorage(scope: string) {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(activityStorageKey(scope));
  localStorage.removeItem(activityFlagsKey(scope));
  localStorage.removeItem(activityQueueKey(scope));
}
