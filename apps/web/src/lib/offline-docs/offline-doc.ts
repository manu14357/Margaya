import * as Y from "yjs";
import {
  createIndexedDbBackend,
  type OfflineDocBackend,
  type OfflineDocKind,
  type OfflineDocMeta,
  offlineDocKey,
} from "./backend";

// An offline copy of one open page or whiteboard document. Every update is
// written to the device, so edits made while disconnected survive a reload,
// a closed tab or the desktop app's offline page, and reach the server
// (Yjs merges them) the next time the document opens online.

/** The origin of updates applied from the stored copy. */
export const OFFLINE_DOC_ORIGIN = Symbol("offline-doc");

export const OFFLINE_DOC_LIMITS = {
  /** Updates are batched for this long before they are written. */
  flushMs: 250,
  /** Stored updates per document before they are merged into one. */
  compactAfter: 64,
  /** A document larger than this is not kept on the device. */
  maxDocBytes: 12 * 1024 * 1024,
  /** Documents kept per browser profile, least recently opened go first. */
  maxDocs: 50,
  maxTotalBytes: 64 * 1024 * 1024,
  /** Copies not opened for this long are deleted... */
  maxAgeMs: 30 * 24 * 60 * 60 * 1000,
  /** ...or this long when they hold edits that never synced. */
  maxDirtyAgeMs: 90 * 24 * 60 * 60 * 1000,
};

export type OfflineDocLimits = typeof OFFLINE_DOC_LIMITS;

let sharedBackend: OfflineDocBackend | null | undefined;

/** IndexedDB, or null where there is none (tests, old browsers). */
export function getOfflineDocBackend(): OfflineDocBackend | null {
  if (sharedBackend === undefined) {
    sharedBackend =
      typeof indexedDB === "undefined"
        ? null
        : createIndexedDbBackend(indexedDB);
  }
  return sharedBackend;
}

// Bumped by a sign-out: writes queued before it never land after it.
let epoch = 0;
const inFlight = new Set<Promise<unknown>>();
const openKeys = new Map<string, number>();
const prunedFor = new Set<string>();

function track(promise: Promise<unknown>) {
  inFlight.add(promise);
  void promise.finally(() => inFlight.delete(promise));
}

function retain(key: string) {
  openKeys.set(key, (openKeys.get(key) ?? 0) + 1);
}

function release(key: string) {
  const count = (openKeys.get(key) ?? 0) - 1;
  if (count > 0) openKeys.set(key, count);
  else openKeys.delete(key);
}

/** One compact update: deleted content is garbage-collected on the way. */
export function compactUpdates(updates: Uint8Array[]): Uint8Array {
  const doc = new Y.Doc();
  try {
    for (const update of updates) Y.applyUpdate(doc, update);
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

export type LoadedCopy = {
  /** A copy that was in sync with the server once: safe to edit. */
  hasCopy: boolean;
  /** It holds edits the server has not received yet. */
  dirty: boolean;
};

export type OfflineDoc = {
  /** The stored copy, applied to the document. Never rejects. */
  loaded: Promise<LoadedCopy>;
  /** The document is in sync with the server now. */
  markSynced: () => void;
  /** Local edits were made that the server has not received. */
  markDirty: () => void;
  /** Deletes the copy and stops writing (access lost, edits refused). */
  forget: () => Promise<void>;
  /** Writes what is pending and stops listening. */
  destroy: () => Promise<void>;
};

type OpenOptions = {
  backend: OfflineDocBackend;
  doc: Y.Doc;
  userId: string;
  kind: OfflineDocKind;
  id: string;
  limits?: Partial<OfflineDocLimits>;
  now?: () => number;
};

export function openOfflineDoc({
  backend,
  doc,
  userId,
  kind,
  id,
  limits: overrides,
  now = Date.now,
}: OpenOptions): OfflineDoc {
  const limits = { ...OFFLINE_DOC_LIMITS, ...overrides };
  const key = offlineDocKey(userId, kind, id);
  const ownEpoch = epoch;
  let meta: OfflineDocMeta = {
    key,
    userId,
    kind,
    id,
    bytes: 0,
    synced: false,
    dirty: false,
    openedAt: now(),
  };
  let pending: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let accepting = true;
  let writable = true;
  let released = false;
  let chain: Promise<unknown> = Promise.resolve();
  retain(key);

  const releaseOnce = () => {
    if (released) return;
    released = true;
    release(key);
  };

  const stopListening = () => {
    accepting = false;
    if (timer) clearTimeout(timer);
    timer = null;
    doc.off("update", onUpdate);
  };

  /** Queues a storage task; a failing store disables the copy. */
  const run = <T>(
    task: () => Promise<T>,
    force = false,
  ): Promise<T | undefined> => {
    const next = chain.then(async () => {
      if (ownEpoch !== epoch || (!writable && !force)) return undefined;
      try {
        return await task();
      } catch (error) {
        // Storage refused (full, private mode, blocked): keep editing
        // without an offline copy.
        console.warn("Offline copy disabled:", error);
        writable = false;
        stopListening();
        return undefined;
      }
    });
    chain = next;
    track(next);
    return next;
  };

  const compactNow = async () => {
    const bytes = await backend.compact(meta, compactUpdates);
    meta = { ...meta, bytes };
    if (bytes > limits.maxDocBytes) {
      // Too large for the device: no copy rather than a partial one.
      writable = false;
      stopListening();
      await backend.remove([key]);
    }
  };

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (pending.length === 0) return;
    const batch = pending.length === 1 ? pending[0] : Y.mergeUpdates(pending);
    pending = [];
    void run(async () => {
      meta = { ...meta, bytes: meta.bytes + batch.byteLength };
      const count = await backend.append(meta, batch);
      if (count > limits.compactAfter || meta.bytes > limits.maxDocBytes) {
        await compactNow();
      }
    });
  };

  function onUpdate(update: Uint8Array, origin: unknown) {
    if (origin === OFFLINE_DOC_ORIGIN || !accepting) return;
    pending.push(update);
    timer ??= setTimeout(flush, limits.flushMs);
  }
  doc.on("update", onUpdate);

  const loaded = run(async () => {
    const stored = await backend.load(key);
    if (stored.meta) meta = { ...stored.meta, openedAt: now() };
    if (stored.updates.length > 0 && accepting) {
      Y.applyUpdate(doc, Y.mergeUpdates(stored.updates), OFFLINE_DOC_ORIGIN);
    }
    await backend.putMeta(meta);
    if (stored.updates.length > limits.compactAfter) await compactNow();
    if (!prunedFor.has(userId)) {
      prunedFor.add(userId);
      track(
        pruneOfflineDocs(backend, userId, { limits, now }).catch(
          () => undefined,
        ),
      );
    }
    return {
      hasCopy: Boolean(stored.meta?.synced) && stored.updates.length > 0,
      dirty: Boolean(stored.meta?.dirty) && stored.updates.length > 0,
    };
  }).then((copy) => copy ?? { hasCopy: false, dirty: false });

  const writeMeta = (next: OfflineDocMeta) => {
    meta = next;
    void run(() => backend.putMeta(meta));
  };

  return {
    loaded,
    markSynced() {
      if (!accepting || (meta.synced && !meta.dirty)) return;
      flush();
      writeMeta({ ...meta, synced: true, dirty: false });
    },
    markDirty() {
      if (!accepting || meta.dirty) return;
      writeMeta({ ...meta, dirty: true });
    },
    async forget() {
      stopListening();
      pending = [];
      writable = false;
      releaseOnce();
      await run(() => backend.remove([key]), true);
    },
    async destroy() {
      flush();
      stopListening();
      releaseOnce();
      await chain;
    },
  };
}

/**
 * Bounds the device's copies: other people's copies go (a different person
 * signed in on this browser), then old ones, then the least recently opened
 * until the count and size fit. Open documents are never touched; copies
 * with unsynced edits go last.
 */
export async function pruneOfflineDocs(
  backend: OfflineDocBackend,
  userId: string,
  {
    limits = OFFLINE_DOC_LIMITS,
    now = Date.now,
  }: { limits?: OfflineDocLimits; now?: () => number } = {},
) {
  const all = await backend.listMeta();
  const at = now();
  const doomed = new Set<string>();
  for (const meta of all) {
    if (openKeys.has(meta.key)) continue;
    const maxAge = meta.dirty ? limits.maxDirtyAgeMs : limits.maxAgeMs;
    if (meta.userId !== userId || at - meta.openedAt > maxAge) {
      doomed.add(meta.key);
    }
  }
  const kept = all
    .filter((meta) => !doomed.has(meta.key))
    // Evicted first: synced before dirty, then the oldest.
    .sort(
      (a, b) => Number(a.dirty) - Number(b.dirty) || a.openedAt - b.openedAt,
    );
  let count = kept.length;
  let bytes = kept.reduce((sum, meta) => sum + meta.bytes, 0);
  for (const meta of kept) {
    if (count <= limits.maxDocs && bytes <= limits.maxTotalBytes) break;
    if (openKeys.has(meta.key)) continue;
    doomed.add(meta.key);
    count -= 1;
    bytes -= meta.bytes;
  }
  await backend.remove([...doomed]);
}

/** Deletes every stored copy of one document (it is gone or hidden now). */
export async function forgetOfflineDoc(
  kind: OfflineDocKind,
  id: string,
  backend = getOfflineDocBackend(),
) {
  if (!backend) return;
  try {
    const all = await backend.listMeta();
    await backend.remove(
      all
        .filter((meta) => meta.kind === kind && meta.id === id)
        .map((meta) => meta.key),
    );
  } catch {
    // Nothing stored, or no storage.
  }
}

/**
 * Sign-out: every stored copy goes, and writes still queued from documents
 * that just closed are dropped rather than landing afterwards.
 */
export async function clearOfflineDocs(backend = getOfflineDocBackend()) {
  epoch += 1;
  prunedFor.clear();
  if (!backend) return;
  await Promise.allSettled([...inFlight]);
  try {
    await backend.clear();
  } catch {
    // No storage to clear.
  }
}
