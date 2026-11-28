// Where offline copies of page and whiteboard documents live: IndexedDB in
// the browser (and in the desktop app's server windows, which have their own
// web storage per server), behind a small interface that tests replace with
// the in-memory backend below.

export type OfflineDocKind = "page" | "whiteboard";

export type OfflineDocMeta = {
  /** `${userId}:${kind}:${id}`: one copy per person and document. */
  key: string;
  userId: string;
  kind: OfflineDocKind;
  id: string;
  /** Bytes of the stored updates (an estimate between compactions). */
  bytes: number;
  /** The copy has been in sync with the server at least once. */
  synced: boolean;
  /** It holds local edits the server has not received yet. */
  dirty: boolean;
  /** Last opened (ms); the least recently opened copies go first. */
  openedAt: number;
};

export type StoredDoc = { meta: OfflineDocMeta | null; updates: Uint8Array[] };

export type OfflineDocBackend = {
  load: (key: string) => Promise<StoredDoc>;
  /** Adds one update; resolves with the number of stored updates. */
  append: (meta: OfflineDocMeta, update: Uint8Array) => Promise<number>;
  /** Replaces the stored updates with `merge(updates)` in one transaction. */
  compact: (
    meta: OfflineDocMeta,
    merge: (updates: Uint8Array[]) => Uint8Array,
  ) => Promise<number>;
  putMeta: (meta: OfflineDocMeta) => Promise<void>;
  listMeta: () => Promise<OfflineDocMeta[]>;
  remove: (keys: string[]) => Promise<void>;
  clear: () => Promise<void>;
};

export function offlineDocKey(
  userId: string,
  kind: OfflineDocKind,
  id: string,
): string {
  return `${userId}:${kind}:${id}`;
}

// ---------------------------------------------------------------------------
// IndexedDB

const DB_NAME = "margaya-offline-docs";
const DB_VERSION = 1;
const DOCS = "docs";
const UPDATES = "updates";
const BY_KEY = "byKey";

type UpdateRecord = { key: string; data: Uint8Array };

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Transaction aborted"));
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DOCS)) {
        db.createObjectStore(DOCS, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(UPDATES)) {
        db.createObjectStore(UPDATES, { autoIncrement: true }).createIndex(
          BY_KEY,
          "key",
        );
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab upgrading (or deleting) the database: let it.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Offline storage is blocked"));
  });
}

function deleteUpdatesOf(updates: IDBObjectStore, key: string) {
  const cursor = updates.index(BY_KEY).openKeyCursor(IDBKeyRange.only(key));
  cursor.onsuccess = () => {
    const current = cursor.result;
    if (!current) return;
    updates.delete(current.primaryKey);
    current.continue();
  };
}

export function createIndexedDbBackend(factory: IDBFactory): OfflineDocBackend {
  let database: Promise<IDBDatabase> | null = null;
  const db = () => {
    database ??= openDatabase(factory).catch((error: unknown) => {
      database = null;
      throw error;
    });
    return database;
  };

  return {
    async load(key) {
      const transaction = (await db()).transaction([DOCS, UPDATES], "readonly");
      const [meta, records] = await Promise.all([
        requestResult(
          transaction.objectStore(DOCS).get(key) as IDBRequest<
            OfflineDocMeta | undefined
          >,
        ),
        requestResult(
          transaction
            .objectStore(UPDATES)
            .index(BY_KEY)
            .getAll(IDBKeyRange.only(key)) as IDBRequest<UpdateRecord[]>,
        ),
      ]);
      return {
        meta: meta ?? null,
        updates: records.map((record) => new Uint8Array(record.data)),
      };
    },

    async append(meta, update) {
      const transaction = (await db()).transaction(
        [DOCS, UPDATES],
        "readwrite",
      );
      const updates = transaction.objectStore(UPDATES);
      transaction.objectStore(DOCS).put(meta);
      updates.add({ key: meta.key, data: update } satisfies UpdateRecord);
      const count = requestResult(
        updates.index(BY_KEY).count(IDBKeyRange.only(meta.key)),
      );
      await done(transaction);
      return count;
    },

    async compact(meta, merge) {
      const transaction = (await db()).transaction(
        [DOCS, UPDATES],
        "readwrite",
      );
      const updates = transaction.objectStore(UPDATES);
      let bytes = 0;
      // Read, merge and rewrite inside one transaction, so an update another
      // tab adds meanwhile is either merged or kept.
      const index = updates.index(BY_KEY);
      const request = index.getAll(IDBKeyRange.only(meta.key));
      // Requests in one transaction settle in order: both are in by the time
      // the second succeeds. Deleting by primary key, not a cursor, so the
      // merged record added below is never visited and deleted too.
      const keysRequest = index.getAllKeys(IDBKeyRange.only(meta.key));
      keysRequest.onsuccess = () => {
        const records = request.result as UpdateRecord[];
        if (records.length === 0) return;
        const merged = merge(
          records.map((record) => new Uint8Array(record.data)),
        );
        bytes = merged.byteLength;
        for (const primaryKey of keysRequest.result) updates.delete(primaryKey);
        updates.add({ key: meta.key, data: merged } satisfies UpdateRecord);
        transaction.objectStore(DOCS).put({ ...meta, bytes });
      };
      await done(transaction);
      return bytes;
    },

    async putMeta(meta) {
      const transaction = (await db()).transaction(DOCS, "readwrite");
      transaction.objectStore(DOCS).put(meta);
      await done(transaction);
    },

    async listMeta() {
      const transaction = (await db()).transaction(DOCS, "readonly");
      return requestResult(
        transaction.objectStore(DOCS).getAll() as IDBRequest<OfflineDocMeta[]>,
      );
    },

    async remove(keys) {
      if (keys.length === 0) return;
      const transaction = (await db()).transaction(
        [DOCS, UPDATES],
        "readwrite",
      );
      const docs = transaction.objectStore(DOCS);
      const updates = transaction.objectStore(UPDATES);
      for (const key of keys) {
        docs.delete(key);
        deleteUpdatesOf(updates, key);
      }
      await done(transaction);
    },

    async clear() {
      const transaction = (await db()).transaction(
        [DOCS, UPDATES],
        "readwrite",
      );
      transaction.objectStore(DOCS).clear();
      transaction.objectStore(UPDATES).clear();
      await done(transaction);
    },
  };
}

// ---------------------------------------------------------------------------
// In memory (tests)

export function createMemoryBackend(): OfflineDocBackend & {
  docs: Map<string, OfflineDocMeta>;
  updates: Map<string, Uint8Array[]>;
} {
  const docs = new Map<string, OfflineDocMeta>();
  const updates = new Map<string, Uint8Array[]>();
  return {
    docs,
    updates,
    async load(key) {
      return {
        meta: docs.get(key) ?? null,
        updates: [...(updates.get(key) ?? [])],
      };
    },
    async append(meta, update) {
      docs.set(meta.key, { ...meta });
      const list = updates.get(meta.key) ?? [];
      list.push(update);
      updates.set(meta.key, list);
      return list.length;
    },
    async compact(meta, merge) {
      const list = updates.get(meta.key) ?? [];
      if (list.length === 0) return 0;
      const merged = merge(list);
      updates.set(meta.key, [merged]);
      docs.set(meta.key, { ...meta, bytes: merged.byteLength });
      return merged.byteLength;
    },
    async putMeta(meta) {
      docs.set(meta.key, { ...meta });
    },
    async listMeta() {
      return [...docs.values()].map((meta) => ({ ...meta }));
    },
    async remove(keys) {
      for (const key of keys) {
        docs.delete(key);
        updates.delete(key);
      }
    },
    async clear() {
      docs.clear();
      updates.clear();
    },
  };
}
