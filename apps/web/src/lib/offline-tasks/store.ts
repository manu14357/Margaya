// Where offline task work lives on the device: IndexedDB (in the browser and
// in the desktop app's server windows, which keep their own web storage per
// server), behind a small interface that tests replace with the in-memory
// store below. Everything is keyed by the signed-in user's id, and the whole
// database is wiped on sign-out, on an account switch and on a shared
// device (see runtime.ts).

export type OutboxState = "waiting" | "syncing" | "synced" | "attention";

export type OutboxKind =
  | "task.create"
  | "task.status"
  | "comment.create"
  | "attachment.upload"
  | "inspection.start"
  | "inspection.answer"
  | "inspection.complete"
  | "floor.start"
  | "floor.pause"
  | "floor.stop_reason"
  | "floor.report"
  | "floor.finish"
  | "floor.step"
  | "floor.end_shift"
  | "instruction.photo"
  | "instruction.answer"
  | "instruction.finish"
  | "service.move"
  | "service.work"
  | "service.part"
  | "service.time"
  | "service.complete"
  | "stock.issue"
  | "stock.return"
  | "stock.move"
  | "stock.count"
  | "stock.pick"
  | "stock.receipt";

export type OutboxError = {
  /** The server's HTTP status; null when the request never got an answer. */
  status: number | null;
  /** The server's reason, as it answered it. */
  message: string;
  /** Warnings a person may accept: sending again acknowledges them. */
  warnings?: string[];
};

export type OutboxItem = {
  /** Also the local id of what it creates: `outbox:<id>`. */
  id: string;
  userId: string;
  /** Replay order. */
  seq: number;
  kind: OutboxKind;
  payload: Record<string, unknown>;
  /** Sent as `Idempotency-Key`, so a retried request never runs twice. */
  idempotencyKey: string;
  workspaceId: string | null;
  projectId: string | null;
  /** The task it changes (a local id while that task waits to sync). */
  taskId: string | null;
  /** What the outbox panel shows: a title, a comment, a file name. */
  summary: string;
  state: OutboxState;
  attempts: number;
  nextAttemptAt: number;
  error: OutboxError | null;
  /** The server's answer, kept for changes that point at this one. */
  result: { id?: string } | null;
  /** Steps already done by a multi-step change (an upload). */
  progress: Record<string, unknown> | null;
  createdAt: number;
  syncedAt: number | null;
};

export type QuerySnapshot = {
  /** `${userId}|${JSON.stringify(queryKey)}` */
  key: string;
  userId: string;
  /** The kept project it belongs to, or null for workspace-wide data. */
  projectId: string | null;
  workspaceId: string | null;
  queryKey: unknown[];
  data: unknown;
  bytes: number;
  savedAt: number;
};

export type KeptProject = {
  /** `${userId}:${projectId}` */
  key: string;
  userId: string;
  projectId: string;
  workspaceId: string;
  name: string;
  /** Chosen with "Keep available offline"; otherwise recently opened. */
  pinned: boolean;
  openedAt: number;
};

export type OfflineTaskStore = {
  listOutbox: () => Promise<OutboxItem[]>;
  putOutbox: (item: OutboxItem) => Promise<void>;
  /** Removes the items and their photos. */
  removeOutbox: (ids: string[]) => Promise<void>;
  putBlob: (id: string, blob: Blob) => Promise<void>;
  getBlob: (id: string) => Promise<Blob | null>;
  removeBlob: (id: string) => Promise<void>;
  /** Bytes of the photos waiting on this device. */
  blobBytes: () => Promise<number>;
  listSnapshots: () => Promise<QuerySnapshot[]>;
  putSnapshots: (snapshots: QuerySnapshot[]) => Promise<void>;
  removeSnapshots: (keys: string[]) => Promise<void>;
  listKept: () => Promise<KeptProject[]>;
  putKept: (project: KeptProject) => Promise<void>;
  removeKept: (keys: string[]) => Promise<void>;
  clear: () => Promise<void>;
};

export function keptProjectKey(userId: string, projectId: string) {
  return `${userId}:${projectId}`;
}

export function snapshotKey(userId: string, queryKey: readonly unknown[]) {
  return `${userId}|${JSON.stringify(queryKey)}`;
}

// ---------------------------------------------------------------------------
// IndexedDB

const DB_NAME = "margaya-offline-tasks";
const DB_VERSION = 1;
const OUTBOX = "outbox";
const BLOBS = "blobs";
const SNAPSHOTS = "snapshots";
const KEPT = "kept";
const STORES = [OUTBOX, BLOBS, SNAPSHOTS, KEPT];

type BlobRecord = { id: string; blob: Blob };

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
      if (!db.objectStoreNames.contains(OUTBOX)) {
        db.createObjectStore(OUTBOX, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(BLOBS)) {
        db.createObjectStore(BLOBS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(SNAPSHOTS)) {
        db.createObjectStore(SNAPSHOTS, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(KEPT)) {
        db.createObjectStore(KEPT, { keyPath: "key" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Offline storage is blocked"));
  });
}

export function createIndexedDbStore(factory: IDBFactory): OfflineTaskStore {
  let database: Promise<IDBDatabase> | null = null;
  const db = () => {
    database ??= openDatabase(factory).catch((error: unknown) => {
      database = null;
      throw error;
    });
    return database;
  };

  async function getAll<T>(store: string): Promise<T[]> {
    const transaction = (await db()).transaction(store, "readonly");
    return requestResult(
      transaction.objectStore(store).getAll() as IDBRequest<T[]>,
    );
  }

  async function write(
    stores: string[],
    apply: (transaction: IDBTransaction) => void,
  ) {
    const transaction = (await db()).transaction(stores, "readwrite");
    apply(transaction);
    await done(transaction);
  }

  return {
    listOutbox: () => getAll<OutboxItem>(OUTBOX),
    putOutbox: (item) =>
      write([OUTBOX], (transaction) =>
        transaction.objectStore(OUTBOX).put(item),
      ),
    removeOutbox: (ids) =>
      write([OUTBOX, BLOBS], (transaction) => {
        for (const id of ids) {
          transaction.objectStore(OUTBOX).delete(id);
          transaction.objectStore(BLOBS).delete(id);
        }
      }),
    putBlob: (id, blob) =>
      write([BLOBS], (transaction) =>
        transaction.objectStore(BLOBS).put({ id, blob } satisfies BlobRecord),
      ),
    async getBlob(id) {
      const transaction = (await db()).transaction(BLOBS, "readonly");
      const record = await requestResult(
        transaction.objectStore(BLOBS).get(id) as IDBRequest<
          BlobRecord | undefined
        >,
      );
      return record?.blob ?? null;
    },
    removeBlob: (id) =>
      write([BLOBS], (transaction) =>
        transaction.objectStore(BLOBS).delete(id),
      ),
    async blobBytes() {
      const records = await getAll<BlobRecord>(BLOBS);
      return records.reduce((sum, record) => sum + record.blob.size, 0);
    },
    listSnapshots: () => getAll<QuerySnapshot>(SNAPSHOTS),
    putSnapshots: (snapshots) =>
      write([SNAPSHOTS], (transaction) => {
        for (const snapshot of snapshots) {
          transaction.objectStore(SNAPSHOTS).put(snapshot);
        }
      }),
    removeSnapshots: (keys) =>
      write([SNAPSHOTS], (transaction) => {
        for (const key of keys) transaction.objectStore(SNAPSHOTS).delete(key);
      }),
    listKept: () => getAll<KeptProject>(KEPT),
    putKept: (project) =>
      write([KEPT], (transaction) =>
        transaction.objectStore(KEPT).put(project),
      ),
    removeKept: (keys) =>
      write([KEPT], (transaction) => {
        for (const key of keys) transaction.objectStore(KEPT).delete(key);
      }),
    clear: () =>
      write(STORES, (transaction) => {
        for (const store of STORES) transaction.objectStore(store).clear();
      }),
  };
}

// ---------------------------------------------------------------------------
// In memory (tests)

export function createMemoryStore(): OfflineTaskStore & {
  outbox: Map<string, OutboxItem>;
  blobs: Map<string, Blob>;
  snapshots: Map<string, QuerySnapshot>;
  kept: Map<string, KeptProject>;
} {
  const outbox = new Map<string, OutboxItem>();
  const blobs = new Map<string, Blob>();
  const snapshots = new Map<string, QuerySnapshot>();
  const kept = new Map<string, KeptProject>();
  const copy = <T>(value: T): T => structuredClone(value);
  return {
    outbox,
    blobs,
    snapshots,
    kept,
    async listOutbox() {
      return [...outbox.values()].map(copy);
    },
    async putOutbox(item) {
      outbox.set(item.id, copy(item));
    },
    async removeOutbox(ids) {
      for (const id of ids) {
        outbox.delete(id);
        blobs.delete(id);
      }
    },
    async putBlob(id, blob) {
      blobs.set(id, blob);
    },
    async getBlob(id) {
      return blobs.get(id) ?? null;
    },
    async removeBlob(id) {
      blobs.delete(id);
    },
    async blobBytes() {
      return [...blobs.values()].reduce((sum, blob) => sum + blob.size, 0);
    },
    async listSnapshots() {
      return [...snapshots.values()].map(copy);
    },
    async putSnapshots(list) {
      for (const snapshot of list) snapshots.set(snapshot.key, copy(snapshot));
    },
    async removeSnapshots(keys) {
      for (const key of keys) snapshots.delete(key);
    },
    async listKept() {
      return [...kept.values()].map(copy);
    },
    async putKept(project) {
      kept.set(project.key, copy(project));
    },
    async removeKept(keys) {
      for (const key of keys) kept.delete(key);
    },
    async clear() {
      outbox.clear();
      blobs.clear();
      snapshots.clear();
      kept.clear();
    },
  };
}
