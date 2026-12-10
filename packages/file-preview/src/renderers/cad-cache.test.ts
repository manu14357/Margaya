import { describe, expect, it } from "vitest";
import {
  type CadCacheStore,
  cadCacheKey,
  cadModelBytes,
  createCadCache,
  indexedDbCadStore,
} from "./cad-cache";
import type { CadModel } from "./model-cad-worker-source";

function modelOf(floats: number): CadModel {
  return {
    meshes: [
      {
        name: "",
        color: null,
        triangles: 1,
        geometry: {
          position: new Float32Array(floats),
          normal: null,
          color: null,
          colorSize: 0,
          colorNormalized: false,
          index: null,
        },
      },
    ],
    root: { id: "0", name: "", meshes: [0], triangles: 1, children: [] },
    bounds: null,
    triangles: 1,
  };
}

/** An in-memory store, with switches to make it fail. */
function memoryStore() {
  const values = new Map<string, unknown>();
  const uses = new Map<string, number>();
  const failing = { read: false, write: false, hang: false };
  const store: CadCacheStore = {
    read: async (key) => {
      if (failing.hang) return new Promise(() => {});
      if (failing.read) throw new Error("read failed");
      return values.get(key);
    },
    write: async (key, value, lastUsed) => {
      if (failing.write) throw new DOMException("full", "QuotaExceededError");
      values.set(key, structuredClone(value));
      uses.set(key, lastUsed);
    },
    touch: async (key, lastUsed) => {
      uses.set(key, lastUsed);
    },
    keysByAge: async () =>
      [...uses.entries()].sort((a, b) => a[1] - b[1]).map(([key]) => key),
    remove: async (keys) => {
      for (const key of keys) {
        values.delete(key);
        uses.delete(key);
      }
    },
    clear: async () => {
      values.clear();
      uses.clear();
    },
  };
  return { store, values, failing };
}

describe("cadCacheKey", () => {
  it("keys files by address, size and name", () => {
    const a = cadCacheKey({ name: "a.step", url: "/f/1", size: 10 });
    expect(a).toBe(cadCacheKey({ name: "a.step", url: "/f/1", size: 10 }));
    expect(a).not.toBe(cadCacheKey({ name: "a.step", url: "/f/1", size: 11 }));
    expect(a).not.toBe(cadCacheKey({ name: "b.step", url: "/f/1", size: 10 }));
  });

  it("skips files without a stable address", () => {
    expect(cadCacheKey({ name: "a.step" })).toBeNull();
    expect(
      cadCacheKey({
        name: "a.step",
        url: "/f/1",
        load: async () => new ArrayBuffer(0),
      }),
    ).toBeNull();
  });
});

describe("createCadCache", () => {
  it("returns what it stored, as typed arrays", async () => {
    const { store } = memoryStore();
    const cache = createCadCache(store);
    await cache.put("k", modelOf(9));
    const hit = await cache.get("k");
    expect(
      Object.prototype.toString.call(hit?.meshes[0]?.geometry.position),
    ).toBe("[object Float32Array]");
    expect(hit?.meshes[0]?.geometry.position).toHaveLength(9);
    expect(await cache.get("other")).toBeNull();
  });

  it("keeps the 8 most recently used models", async () => {
    const { store, values } = memoryStore();
    let clock = 0;
    const cache = createCadCache(store, { now: () => clock });
    for (let n = 0; n < 8; n += 1) {
      clock += 10;
      await cache.put(`k${n}`, modelOf(3));
    }
    // Using k0 makes k1 the oldest.
    clock += 10;
    expect(await cache.get("k0")).not.toBeNull();
    await Promise.resolve();
    clock += 10;
    await cache.put("k8", modelOf(3));
    expect(values.size).toBe(8);
    expect(values.has("k0")).toBe(true);
    expect(values.has("k1")).toBe(false);
    expect(values.has("k8")).toBe(true);
  });

  it("doesn't store models above the size limit", async () => {
    const { store, values } = memoryStore();
    const cache = createCadCache(store, { maxBytes: 100 });
    expect(cadModelBytes(modelOf(25))).toBe(100);
    await cache.put("fits", modelOf(25));
    await cache.put("too big", modelOf(26));
    expect([...values.keys()]).toEqual(["fits"]);
  });

  it("treats every failure as a miss", async () => {
    const { store, failing } = memoryStore();
    const cache = createCadCache(store, { readTimeoutMs: 20 });
    await cache.put("k", modelOf(3));
    failing.read = true;
    expect(await cache.get("k")).toBeNull();
    failing.read = false;
    failing.hang = true;
    expect(await cache.get("k")).toBeNull();
    failing.hang = false;
    failing.write = true;
    await expect(cache.put("new", modelOf(3))).resolves.toBeUndefined();
  });

  it("ignores entries of another shape", async () => {
    const { store, values } = memoryStore();
    const cache = createCadCache(store);
    values.set("old", { meshes: [{ position: [1, 2, 3] }] });
    expect(await cache.get("old")).toBeNull();
  });

  it("works as a no-op without storage", async () => {
    const cache = createCadCache(null);
    await cache.put("k", modelOf(3));
    expect(await cache.get("k")).toBeNull();
    await expect(cache.clear()).resolves.toBeUndefined();
    // The test DOM has no IndexedDB.
    expect(indexedDbCadStore()).toBeNull();
  });

  it("clears everything", async () => {
    const { store, values } = memoryStore();
    const cache = createCadCache(store);
    await cache.put("k", modelOf(3));
    await cache.clear();
    expect(values.size).toBe(0);
  });
});
