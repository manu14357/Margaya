import type { PreviewSource } from "../types";
import type { CadModel } from "./model-cad-worker-source";

// Parsed CAD models kept in the browser, so opening the same file again
// skips the kernel (seconds to minutes for a large assembly). A cache is an
// optimisation only: every failure (no IndexedDB, private mode, a full
// disk, an old schema, a hung open) counts as a miss and the file is parsed
// as usual.

const MB = 1024 * 1024;

export const CAD_CACHE_MAX_ENTRIES = 8;
/** Models with more vertex data than this are not stored. */
export const CAD_CACHE_MAX_BYTES = 64 * MB;
/** A cache slower than this to answer is skipped for this file. */
const READ_TIMEOUT_MS = 1500;

/** Where entries live; IndexedDB in the browser, a fake in tests. */
export type CadCacheStore = {
  read: (key: string) => Promise<unknown>;
  write: (key: string, value: unknown, lastUsed: number) => Promise<void>;
  touch: (key: string, lastUsed: number) => Promise<void>;
  /** Every key, least recently used first. */
  keysByAge: () => Promise<string[]>;
  remove: (keys: readonly string[]) => Promise<void>;
  clear: () => Promise<void>;
};

export type CadCache = {
  get: (key: string) => Promise<CadModel | null>;
  put: (key: string, model: CadModel) => Promise<void>;
  clear: () => Promise<void>;
};

/**
 * The cache key of a file, or null when it has no stable address: files
 * handed over through `load` (an archive entry, a local file) aren't kept.
 */
export function cadCacheKey(source: PreviewSource): string | null {
  if (source.load || !source.url) return null;
  return JSON.stringify([
    // v2: colours are kept as the kernel gives them, in linear light.
    "cad-v2",
    source.url,
    source.size ?? null,
    source.name,
  ]);
}

/** Bytes of vertex data in a model. */
export function cadModelBytes(model: CadModel): number {
  let bytes = 0;
  for (const mesh of model.meshes) {
    const { position, normal, color, index } = mesh.geometry;
    for (const array of [position, normal, color, index]) {
      bytes += array?.byteLength ?? 0;
    }
  }
  return bytes;
}

function isCadModel(value: unknown): value is CadModel {
  const model = value as CadModel | null;
  return (
    typeof model === "object" &&
    model !== null &&
    Array.isArray(model.meshes) &&
    typeof model.root === "object" &&
    model.root !== null &&
    typeof model.root.id === "string" &&
    model.meshes.every(
      (mesh) =>
        // A tag check, not instanceof: stored values may come from another realm.
        Object.prototype.toString.call(mesh?.geometry?.position) ===
          "[object Float32Array]" && typeof mesh.triangles === "number",
    )
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function createCadCache(
  store: CadCacheStore | null,
  options: {
    maxEntries?: number;
    maxBytes?: number;
    now?: () => number;
    readTimeoutMs?: number;
  } = {},
): CadCache {
  const maxEntries = options.maxEntries ?? CAD_CACHE_MAX_ENTRIES;
  const maxBytes = options.maxBytes ?? CAD_CACHE_MAX_BYTES;
  const readTimeout = options.readTimeoutMs ?? READ_TIMEOUT_MS;
  // Strictly increasing, so two uses in one millisecond still order.
  let last = 0;
  const now = () => {
    last = Math.max(last + 1, options.now?.() ?? Date.now());
    return last;
  };

  return {
    async get(key) {
      if (!store) return null;
      try {
        const value = await withTimeout(store.read(key), readTimeout);
        if (!isCadModel(value)) return null;
        void store.touch(key, now()).catch(() => {});
        return value;
      } catch {
        return null;
      }
    },
    async put(key, model) {
      if (!store || cadModelBytes(model) > maxBytes) return;
      try {
        await store.write(key, model, now());
        const keys = await store.keysByAge();
        if (keys.length > maxEntries) {
          await store.remove(keys.slice(0, keys.length - maxEntries));
        }
      } catch {
        // Not kept this time; the model still shows.
      }
    },
    async clear() {
      try {
        await store?.clear();
      } catch {
        // Nothing to clear, or nowhere to clear it from.
      }
    },
  };
}

const DB_NAME = "margaya-file-preview-cad";
const DB_VERSION = 1;
const MODELS = "models";
const USES = "uses";

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

/** The browser's IndexedDB as a cache store, or null where there is none. */
export function indexedDbCadStore(): CadCacheStore | null {
  if (typeof indexedDB === "undefined") return null;
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of [...db.objectStoreNames]) db.deleteObjectStore(name);
        db.createObjectStore(MODELS);
        db.createObjectStore(USES).createIndex("lastUsed", "lastUsed");
      };
      request.onsuccess = () => {
        const db = request.result;
        // Another tab upgrading the schema: step aside, reopen next time.
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("blocked"));
    }).catch((error: unknown) => {
      opening = null;
      throw error;
    });
    return opening;
  };

  return {
    async read(key) {
      const db = await open();
      return requestResult(
        db.transaction(MODELS, "readonly").objectStore(MODELS).get(key),
      );
    },
    async write(key, value, lastUsed) {
      const db = await open();
      const transaction = db.transaction([MODELS, USES], "readwrite");
      transaction.objectStore(MODELS).put(value, key);
      transaction.objectStore(USES).put({ lastUsed }, key);
      await transactionDone(transaction);
    },
    async touch(key, lastUsed) {
      const db = await open();
      const transaction = db.transaction(USES, "readwrite");
      transaction.objectStore(USES).put({ lastUsed }, key);
      await transactionDone(transaction);
    },
    async keysByAge() {
      const db = await open();
      const keys = await requestResult(
        db
          .transaction(USES, "readonly")
          .objectStore(USES)
          .index("lastUsed")
          .getAllKeys(),
      );
      return keys.map(String);
    },
    async remove(keys) {
      const db = await open();
      const transaction = db.transaction([MODELS, USES], "readwrite");
      for (const key of keys) {
        transaction.objectStore(MODELS).delete(key);
        transaction.objectStore(USES).delete(key);
      }
      await transactionDone(transaction);
    },
    async clear() {
      const db = await open();
      const transaction = db.transaction([MODELS, USES], "readwrite");
      transaction.objectStore(MODELS).clear();
      transaction.objectStore(USES).clear();
      await transactionDone(transaction);
    },
  };
}

let shared: CadCache | null = null;

/** The page's cache of parsed CAD models. */
export function sharedCadCache(): CadCache {
  shared ??= createCadCache(indexedDbCadStore());
  return shared;
}

/**
 * Forgets every parsed CAD model kept in this browser. Hosts call it when
 * someone signs out, so models from private files don't outlive the session.
 */
export function clearCadCache(): Promise<void> {
  return sharedCadCache().clear();
}
