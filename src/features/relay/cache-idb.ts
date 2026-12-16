/** `handler` must issue follow-up requests synchronously (IDB auto-commits). */
export type CacheThen = <R>(
  request: IDBRequest<R>,
  handler: (result: R) => void,
) => void;

export function createCacheDatabase(
  name: string,
  version: number,
  upgrade: (db: IDBDatabase) => void,
) {
  let closed = false;
  let opening: Promise<IDBDatabase> | undefined;
  function database() {
    if (closed || typeof indexedDB === "undefined")
      return Promise.reject(new Error("Cache unavailable"));
    if (!opening) {
      const pending = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name, version);
        let expired = false;
        const timeout = setTimeout(() => {
          expired = true;
          reject(new Error("Cache open timed out"));
        }, 1500);
        request.onupgradeneeded = () => upgrade(request.result);
        request.onerror = () => {
          clearTimeout(timeout);
          reject(request.error ?? new Error("Cache open failed"));
        };
        request.onblocked = () => {
          expired = true;
          clearTimeout(timeout);
          reject(new Error("Cache blocked"));
        };
        request.onsuccess = () => {
          clearTimeout(timeout);
          if (closed || expired) {
            request.result.close();
            reject(new Error("Cache closed"));
            return;
          }
          request.result.onversionchange = () => {
            request.result.close();
            if (opening === pending) opening = undefined;
          };
          resolve(request.result);
        };
      });
      opening = pending;
      void pending.catch(() => {
        if (opening === pending) opening = undefined;
      });
    }
    return opening;
  }
  async function transact<T>(
    mode: IDBTransactionMode,
    names: string | string[],
    work: (
      tx: IDBTransaction,
      done: (value: T) => void,
      then: CacheThen,
    ) => void,
  ): Promise<T> {
    const db = await database();
    if (closed) throw new Error("Cache closed");
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(names, mode);
      let result: T;
      let ended = false;
      const timeout = setTimeout(() => {
        ended = true;
        try {
          tx.abort();
        } catch (error) {
          // Native completion can precede its queued event. Let that event
          // settle the operation when the transaction can no longer abort.
          if (
            !(
              error instanceof DOMException &&
              error.name === "InvalidStateError"
            )
          )
            reject(error);
        }
      }, 2000);
      tx.oncomplete = () => {
        clearTimeout(timeout);
        resolve(result);
      };
      tx.onabort = tx.onerror = () => {
        ended = true;
        clearTimeout(timeout);
        reject(tx.error ?? new Error("Cache transaction aborted"));
      };
      work(
        tx,
        (value) => {
          result = value;
        },
        (request, handler) => {
          request.onsuccess = () => {
            if (ended) return;
            try {
              handler(request.result);
            } catch (error) {
              // WebKit delivers a queued success after a browser-initiated abort.
              if (
                !(
                  error instanceof DOMException &&
                  error.name === "TransactionInactiveError"
                )
              )
                throw error;
              ended = true;
            }
          };
        },
      );
    });
  }
  return {
    transact,
    close() {
      closed = true;
      void opening?.then(
        (db) => db.close(),
        () => {},
      );
    },
  };
}
