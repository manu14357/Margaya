import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import {
  createMemoryBackend,
  type OfflineDocMeta,
  offlineDocKey,
} from "./backend";
import {
  clearOfflineDocs,
  forgetOfflineDoc,
  OFFLINE_DOC_LIMITS,
  OFFLINE_DOC_ORIGIN,
  openOfflineDoc,
  pruneOfflineDocs,
} from "./offline-doc";

const FAST = { flushMs: 0 };

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

function text(doc: Y.Doc) {
  return doc.getText("body").toString();
}

function open(
  backend: ReturnType<typeof createMemoryBackend>,
  doc = new Y.Doc(),
  limits: Partial<typeof OFFLINE_DOC_LIMITS> = FAST,
  userId = "me",
) {
  const copy = openOfflineDoc({
    backend,
    doc,
    userId,
    kind: "page",
    id: "page_1",
    limits,
  });
  return { doc, copy };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("openOfflineDoc", () => {
  it("keeps edits on the device and restores them into a new document", async () => {
    const backend = createMemoryBackend();
    const first = open(backend);
    expect(await first.copy.loaded).toEqual({ hasCopy: false, dirty: false });
    first.doc.getText("body").insert(0, "hello");
    first.copy.markSynced();
    first.doc.getText("body").insert(5, " offline");
    first.copy.markDirty();
    await first.copy.destroy();

    const second = open(backend);
    const loaded = await second.copy.loaded;
    expect(loaded).toEqual({ hasCopy: true, dirty: true });
    expect(text(second.doc)).toBe("hello offline");
    await second.copy.destroy();
  });

  it("is no usable copy before it has synced once", async () => {
    const backend = createMemoryBackend();
    const first = open(backend);
    await first.copy.loaded;
    first.doc.getText("body").insert(0, "draft");
    await first.copy.destroy();

    const second = open(backend);
    expect((await second.copy.loaded).hasCopy).toBe(false);
    await second.copy.destroy();
  });

  it("does not write back what it loaded", async () => {
    const backend = createMemoryBackend();
    const first = open(backend);
    await first.copy.loaded;
    first.doc.getText("body").insert(0, "x");
    await first.copy.destroy();
    const key = offlineDocKey("me", "page", "page_1");
    expect(backend.updates.get(key)).toHaveLength(1);

    const updates: unknown[] = [];
    const doc = new Y.Doc();
    doc.on("update", (_update: Uint8Array, origin: unknown) =>
      updates.push(origin),
    );
    const second = open(backend, doc);
    await second.copy.loaded;
    await second.copy.destroy();
    expect(updates).toEqual([OFFLINE_DOC_ORIGIN]);
    expect(backend.updates.get(key)).toHaveLength(1);
  });

  it("merges stored updates into one past the compaction threshold", async () => {
    const backend = createMemoryBackend();
    const { doc, copy } = open(backend, new Y.Doc(), {
      flushMs: 0,
      compactAfter: 3,
    });
    await copy.loaded;
    for (const letter of "abcdef") {
      doc.getText("body").insert(doc.getText("body").length, letter);
      await settle();
    }
    await copy.destroy();
    const stored = backend.updates.get(offlineDocKey("me", "page", "page_1"));
    expect(stored?.length).toBeLessThanOrEqual(3);

    const restored = open(backend);
    await restored.copy.loaded;
    expect(text(restored.doc)).toBe("abcdef");
    await restored.copy.destroy();
  });

  it("keeps no copy of a document over the size limit", async () => {
    const backend = createMemoryBackend();
    const { doc, copy } = open(backend, new Y.Doc(), {
      flushMs: 0,
      maxDocBytes: 64,
    });
    await copy.loaded;
    doc.getText("body").insert(0, "x".repeat(500));
    await settle();
    await copy.destroy();
    expect(backend.docs.size).toBe(0);
    expect(backend.updates.size).toBe(0);
  });

  it("forgets the copy when access is lost", async () => {
    const backend = createMemoryBackend();
    const { doc, copy } = open(backend);
    await copy.loaded;
    doc.getText("body").insert(0, "secret");
    await settle();
    await copy.forget();
    doc.getText("body").insert(0, "more");
    await settle();
    expect(backend.docs.size).toBe(0);
    expect(backend.updates.size).toBe(0);
  });

  it("disables itself when storage fails, without throwing", async () => {
    const backend = createMemoryBackend();
    backend.append = vi.fn(async () => {
      throw new Error("QuotaExceededError");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { doc, copy } = open(backend);
    await copy.loaded;
    doc.getText("body").insert(0, "a");
    await settle();
    doc.getText("body").insert(0, "b");
    await settle();
    await copy.destroy();
    expect(backend.append).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("forgetOfflineDoc and clearOfflineDocs", () => {
  it("forgets one document for every person", async () => {
    const backend = createMemoryBackend();
    for (const userId of ["me", "ann"]) {
      const { doc, copy } = open(backend, new Y.Doc(), FAST, userId);
      await copy.loaded;
      doc.getText("body").insert(0, userId);
      await copy.destroy();
    }
    await forgetOfflineDoc("page", "page_1", backend);
    expect(backend.docs.size).toBe(0);
  });

  it("drops writes still queued when the sign-out clears storage", async () => {
    const backend = createMemoryBackend();
    const { doc, copy } = open(backend, new Y.Doc(), { flushMs: 50 });
    await copy.loaded;
    doc.getText("body").insert(0, "private");
    const closing = copy.destroy();
    await clearOfflineDocs(backend);
    await closing;
    doc.getText("body").insert(0, "late");
    await settle();
    expect(backend.updates.size).toBe(0);
    expect(backend.docs.size).toBe(0);
  });
});

describe("pruneOfflineDocs", () => {
  const day = 24 * 60 * 60 * 1000;
  const meta = (overrides: Partial<OfflineDocMeta>): OfflineDocMeta => ({
    key: "",
    userId: "me",
    kind: "page",
    id: "p",
    bytes: 10,
    synced: true,
    dirty: false,
    openedAt: 0,
    ...overrides,
  });

  it("removes other people's copies, old copies and the least recently opened", async () => {
    const backend = createMemoryBackend();
    const now = 100 * day;
    for (const entry of [
      meta({ key: "other", userId: "ann", openedAt: now }),
      meta({ key: "old", openedAt: now - 31 * day }),
      meta({ key: "oldDirty", openedAt: now - 31 * day, dirty: true }),
      meta({ key: "a", openedAt: now - 3 * day }),
      meta({ key: "b", openedAt: now - 2 * day, dirty: true }),
      meta({ key: "c", openedAt: now - 1 * day }),
    ]) {
      backend.docs.set(entry.key, entry);
    }
    await pruneOfflineDocs(backend, "me", {
      limits: { ...OFFLINE_DOC_LIMITS, maxDocs: 2 },
      now: () => now,
    });
    // The dirty copies stay longest; then the most recent synced one.
    expect([...backend.docs.keys()].sort()).toEqual(["b", "oldDirty"]);
  });

  it("bounds the total size and never touches open documents", async () => {
    const backend = createMemoryBackend();
    const { copy } = open(backend);
    await copy.loaded;
    const openKey = offlineDocKey("me", "page", "page_1");
    backend.docs.set(openKey, meta({ key: openKey, bytes: 50, openedAt: 1 }));
    backend.docs.set("x", meta({ key: "x", bytes: 50, openedAt: 2 }));
    backend.docs.set("y", meta({ key: "y", bytes: 50, openedAt: 3 }));
    await pruneOfflineDocs(backend, "me", {
      limits: { ...OFFLINE_DOC_LIMITS, maxTotalBytes: 100 },
      now: () => 10,
    });
    expect([...backend.docs.keys()].sort()).toEqual([openKey, "y"].sort());
    await copy.destroy();
  });
});
