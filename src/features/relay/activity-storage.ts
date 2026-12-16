/** Where one community's `/buzz/v1` activity list, carryover flags, and queued
 * writes are kept across restarts. The list cache lives in IndexedDB (off the
 * origin-shared `localStorage` quota); tiny monotone flags and the bounded
 * write queue remain in separate `localStorage` keys. */

import { byteSize } from "./budget";
import { createCacheDatabase } from "./cache-idb";

/** Whether the carryover and mute move ran, kept apart from the list: a
 * corrupt or forgotten list never loses them, and they only ever turn on. */
export interface ActivityFlagStorage {
  load(): unknown;
  /** False when the value could not be saved, such as over quota. */
  save(value: unknown): boolean;
}

export interface ActivityStorage {
  load(): unknown | Promise<unknown>;
  /** False when the list could not be saved. */
  save(value: unknown): boolean | Promise<boolean>;
  /** Forgets the list only, never `flags` or `queue`. */
  clear(): void | Promise<void>;
  close?(): void;
  flags?: ActivityFlagStorage | undefined;
  /** Pending read-state writes (`held` read marks and `pendingMutes`), kept
   * apart from durable one-time carryover `flags`. */
  queue?: ActivityFlagStorage | undefined;
}

const ACTIVITY_DB = "buzz-activity-list-v1";
const ACTIVITY_STORE = "lists";
const activityStorageKey = (scope: string) => `buzz-activity-v2:${scope}`;
const activityFlagsKey = (scope: string) => `buzz-activity-flags-v1:${scope}`;
const activityQueueKey = (scope: string) => `buzz-activity-queue-v1:${scope}`;

type SavedListRecord = {
  scope: string;
  bytes: number;
  value: unknown;
};

function hasIndexedDb() {
  return (
    typeof indexedDB !== "undefined" && typeof indexedDB.open === "function"
  );
}

function openActivityDatabase() {
  return createCacheDatabase(ACTIVITY_DB, 1, (db) => {
    if (!db.objectStoreNames.contains(ACTIVITY_STORE))
      db.createObjectStore(ACTIVITY_STORE, { keyPath: "scope" });
  });
}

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

function safeRemove(key: string) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(key);
  } catch {
    // Unavailable storage holds nothing to remove.
  }
}

/** Browser storage under one partition: the activity list lives in IndexedDB
 * when available (migrating and clearing any legacy `buzz-activity-v2:*`
 * `localStorage` entry) so a 5,000-row list never starves `localStorage`
 * quota. Falls back to `localStorage` only where `indexedDB` is absent. */
export function browserActivityStorage(scope: string): ActivityStorage {
  const listKey = activityStorageKey(scope);
  const flagsKey = activityFlagsKey(scope);
  const queueKey = activityQueueKey(scope);
  let db: ReturnType<typeof openActivityDatabase> | undefined;
  const database = () => {
    db ??= openActivityDatabase();
    return db;
  };
  return {
    load() {
      if (!hasIndexedDb()) return safeLoad(listKey);
      return database()
        .transact<{ found: boolean; value: unknown }>(
          "readonly",
          ACTIVITY_STORE,
          (tx, done, then) => {
            const store = tx.objectStore(ACTIVITY_STORE);
            then(store.get(scope), (record: SavedListRecord | undefined) => {
              if (record !== undefined) {
                safeRemove(listKey);
                done({ found: true, value: record.value });
                return;
              }
              done({ found: false, value: null });
            });
          },
        )
        .then(async ({ found, value }) => {
          if (found) return value;
          const legacy = safeLoad(listKey);
          if (legacy == null) return null;
          // Persist legacy list into IndexedDB BEFORE removing localStorage so
          // a no-change upgrade launch or concurrent window never loads empty.
          let bytes = 0;
          try {
            bytes = byteSize(legacy);
          } catch {
            return legacy;
          }
          try {
            await database().transact<void>(
              "readwrite",
              ACTIVITY_STORE,
              (tx, done) => {
                tx.objectStore(ACTIVITY_STORE).put({
                  scope,
                  bytes,
                  value: legacy,
                } satisfies SavedListRecord);
                done(undefined);
              },
            );
            safeRemove(listKey);
          } catch {
            // Keep legacy key intact if IndexedDB migration write fails.
          }
          return legacy;
        })
        .catch(() => safeLoad(listKey));
    },
    save(value) {
      if (!hasIndexedDb()) return safeSave(listKey, value);
      let bytes = 0;
      try {
        bytes = byteSize(value);
      } catch {
        return false;
      }
      return database()
        .transact<boolean>("readwrite", ACTIVITY_STORE, (tx, done) => {
          tx.objectStore(ACTIVITY_STORE).put({
            scope,
            bytes,
            value,
          } satisfies SavedListRecord);
          done(true);
        })
        .then((ok) => {
          if (ok) safeRemove(listKey);
          return ok;
        })
        .catch(() => false);
    },
    clear() {
      safeRemove(listKey);
      if (!hasIndexedDb()) return;
      return database()
        .transact<void>("readwrite", ACTIVITY_STORE, (tx, done) => {
          tx.objectStore(ACTIVITY_STORE).delete(scope);
          done(undefined);
        })
        .catch(() => {});
    },
    close() {
      db?.close();
      db = undefined;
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

/** Bytes saved in IndexedDB for this partition's activity list cache. */
export async function activityCacheUsage(scope: string): Promise<number> {
  if (!hasIndexedDb()) return 0;
  const db = openActivityDatabase();
  try {
    return await db.transact<number>(
      "readonly",
      ACTIVITY_STORE,
      (tx, done, then) => {
        then(
          tx.objectStore(ACTIVITY_STORE).get(scope),
          (record: SavedListRecord | undefined) => {
            done(
              typeof record?.bytes === "number" && Number.isFinite(record.bytes)
                ? Math.max(0, record.bytes)
                : 0,
            );
          },
        );
      },
    );
  } catch {
    return 0;
  } finally {
    db.close();
  }
}

/** Clear cache: forget the saved list so the next read starts from page one,
 * keeping carryover flags and queued writes intact so one-time carryover never
 * reruns. */
export async function forgetActivityList(scope: string): Promise<void> {
  if (typeof localStorage !== "undefined")
    localStorage.removeItem(activityStorageKey(scope));
  if (!hasIndexedDb()) return;
  const db = openActivityDatabase();
  try {
    await db.transact<void>("readwrite", ACTIVITY_STORE, (tx, done) => {
      tx.objectStore(ACTIVITY_STORE).delete(scope);
      done(undefined);
    });
  } finally {
    db.close();
  }
}

/** Sign-out and partition erase: forget the saved list, carryover flags, and
 * queued writes for this partition. Removes the localStorage flags and queue
 * keys first so an IndexedDB delete failure never leaves them behind. */
export async function purgeActivityStorage(scope: string): Promise<void> {
  let firstError: unknown;
  const run = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      firstError ??= error;
    }
  };
  if (typeof localStorage !== "undefined") {
    run(() => localStorage.removeItem(activityFlagsKey(scope)));
    run(() => localStorage.removeItem(activityQueueKey(scope)));
  }
  try {
    await forgetActivityList(scope);
  } catch (error) {
    firstError ??= error;
  }
  if (firstError !== undefined) throw firstError;
}
