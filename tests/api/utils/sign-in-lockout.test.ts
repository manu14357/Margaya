import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A Redis that implements just the commands the lockout uses, on a clock the
// test moves.
const redis = vi.hoisted(() => {
  const state = {
    configured: false,
    broken: false,
    now: 0,
    values: new Map<string, { value: number; expiresAt: number | null }>(),
  };
  const live = (key: string) => {
    const entry = state.values.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= state.now) {
      state.values.delete(key);
      return undefined;
    }
    return entry;
  };
  const guard = () => {
    if (state.broken) throw new Error("connection lost");
  };
  const client = {
    async pttl(key: string) {
      guard();
      const entry = live(key);
      if (!entry) return -2;
      return entry.expiresAt === null ? -1 : entry.expiresAt - state.now;
    },
    async incr(key: string) {
      guard();
      const entry = live(key) ?? { value: 0, expiresAt: null };
      entry.value += 1;
      state.values.set(key, entry);
      return entry.value;
    },
    async decr(key: string) {
      guard();
      const entry = live(key) ?? { value: 0, expiresAt: null };
      entry.value -= 1;
      state.values.set(key, entry);
      return entry.value;
    },
    async pexpire(key: string, ms: number) {
      guard();
      const entry = live(key);
      if (!entry) return 0;
      entry.expiresAt = state.now + ms;
      return 1;
    },
    async set(key: string, _value: string, _px: "PX", ms: number, _nx: "NX") {
      guard();
      if (live(key)) return null;
      state.values.set(key, { value: 1, expiresAt: state.now + ms });
      return "OK";
    },
    async del(key: string) {
      guard();
      return state.values.delete(key) ? 1 : 0;
    },
  };
  return { state, client };
});

vi.mock("../../../apps/api/src/redis", () => ({
  isRedisConfigured: () => redis.state.configured,
  getRedisPub: () => redis.client,
}));

const {
  beginSignInAttempt,
  clearSignInAttempts,
  forgiveSignInAttempt,
  LOCKOUT_FIRST_WAIT_MS,
  LOCKOUT_FORGET_MS,
  LOCKOUT_FREE_ATTEMPTS,
  LOCKOUT_MAX_WAIT_MS,
  LOCKOUT_MEMORY_MAX_KEYS,
  passwordLockoutKey,
  resetSignInLockoutMemory,
  secondStepLockoutKey,
  signInLockoutMemorySize,
} = await import("../../../apps/api/src/utils/sign-in-lockout");

const start = 1_700_000_000_000;
const MINUTE = 60_000;

beforeEach(() => {
  resetSignInLockoutMemory();
  redis.state.configured = false;
  redis.state.broken = false;
  redis.state.now = start;
  redis.state.values.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Runs one attempt at a time and returns each answer (0 = went ahead). */
async function attempts(key: string, times: number, now: number) {
  const answers: number[] = [];
  for (let index = 0; index < times; index++) {
    redis.state.now = now;
    answers.push(await beginSignInAttempt(key, now));
  }
  return answers;
}

describe("lockout keys", () => {
  it("counts an email address the same however it is typed", () => {
    expect(passwordLockoutKey("  Ada@Example.COM ")).toBe(
      passwordLockoutKey("ada@example.com"),
    );
    expect(passwordLockoutKey("ada@example.com")).not.toBe(
      passwordLockoutKey("ada@example.org"),
    );
  });

  it("keeps the address out of the key and the key short", () => {
    const key = passwordLockoutKey(`${"a".repeat(5000)}@example.com`);
    expect(key).toMatch(/^password:[0-9a-f]{64}$/);
    expect(passwordLockoutKey("ada@example.com")).not.toContain("ada");
  });

  it("keeps the password and the second step apart", () => {
    expect(secondStepLockoutKey("user-1")).toBe("second-step:user-1");
    expect(secondStepLockoutKey("user-1")).not.toBe(
      passwordLockoutKey("user-1"),
    );
  });
});

for (const store of ["memory", "redis"] as const) {
  describe(`sign-in lockout (${store})`, () => {
    beforeEach(() => {
      redis.state.configured = store === "redis";
    });

    it("lets five attempts go ahead, then makes the account wait a minute", async () => {
      expect(LOCKOUT_FREE_ATTEMPTS).toBe(5);
      expect(await attempts("k", 5, start)).toEqual([0, 0, 0, 0, 0]);
      expect(await attempts("k", 1, start + 1_000)).toEqual([
        LOCKOUT_FIRST_WAIT_MS - 1_000,
      ]);
      expect(await attempts("k", 1, start + MINUTE - 1)).toEqual([1]);
    });

    it("doubles the wait with every attempt after it, up to 15 minutes", async () => {
      await attempts("k", 5, start);
      let now = start;
      const waits: number[] = [];
      for (let round = 0; round < 7; round++) {
        // The wait that is running now, then one attempt once it is over.
        const [left = 0] = await attempts("k", 1, now + 1);
        waits.push(left + 1);
        now += left + 1;
        expect(await attempts("k", 1, now)).toEqual([0]);
      }
      expect(waits).toEqual([
        MINUTE,
        2 * MINUTE,
        4 * MINUTE,
        8 * MINUTE,
        LOCKOUT_MAX_WAIT_MS,
        LOCKOUT_MAX_WAIT_MS,
        LOCKOUT_MAX_WAIT_MS,
      ]);
      expect(LOCKOUT_MAX_WAIT_MS).toBe(15 * MINUTE);
    });

    it("does not count attempts made during a wait", async () => {
      await attempts("k", 5, start);
      for (let index = 0; index < 50; index++) {
        const [left] = await attempts("k", 1, start + 100 * index);
        expect(left).toBeGreaterThan(0);
      }
      // Still the second wait (two minutes), not a longer one.
      expect(await attempts("k", 1, start + MINUTE)).toEqual([0]);
      expect(await attempts("k", 1, start + MINUTE + 1)).toEqual([
        2 * MINUTE - 1,
      ]);
    });

    it("admits five of a burst of parallel attempts, not all of them", async () => {
      const answers = await Promise.all(
        Array.from({ length: 200 }, () => beginSignInAttempt("k", start)),
      );
      expect(answers.filter((wait) => wait === 0)).toHaveLength(5);

      // And one of the next burst, once the wait is over.
      const longest = Math.max(...answers);
      redis.state.now = start + longest;
      const next = await Promise.all(
        Array.from({ length: 200 }, () =>
          beginSignInAttempt("k", start + longest),
        ),
      );
      expect(next.filter((wait) => wait === 0)).toHaveLength(1);
    });

    it("starts again after a success", async () => {
      await attempts("k", 5, start);
      expect(await attempts("k", 1, start + 1)).not.toEqual([0]);
      await clearSignInAttempts("k");
      expect(await attempts("k", 5, start + 2)).toEqual([0, 0, 0, 0, 0]);
      expect(await attempts("k", 1, start + 3)).toEqual([MINUTE - 1]);
    });

    it("forgets a count an hour after its last attempt", async () => {
      await attempts("k", 4, start);
      expect(await attempts("k", 4, start + LOCKOUT_FORGET_MS)).toEqual([
        0, 0, 0, 0,
      ]);
      // Within the hour the count carries on.
      expect(await attempts("k", 1, start + 2 * LOCKOUT_FORGET_MS - 1)).toEqual(
        [0],
      );
      expect(await attempts("k", 1, start + 2 * LOCKOUT_FORGET_MS)).toEqual([
        MINUTE - 1,
      ]);
    });

    it("gives back a forgiven attempt without forgetting the others", async () => {
      // Four wrong, then someone else's success: it doesn't count, and the
      // four still do.
      await attempts("k", 5, start);
      await forgiveSignInAttempt("k");
      expect(await attempts("k", 1, start + 1)).toEqual([0]);
      expect(await attempts("k", 1, start + 2)).toEqual([MINUTE - 1]);
      // A success that started a wait lifts it again.
      await forgiveSignInAttempt("k");
      expect(await attempts("k", 1, start + 3)).toEqual([0]);
    });

    it("counts each key on its own", async () => {
      await attempts("a", 5, start);
      expect(await attempts("a", 1, start + 1)).not.toEqual([0]);
      expect(await attempts("b", 1, start + 1)).toEqual([0]);
    });
  });
}

describe("sign-in lockout stores", () => {
  it("counts in Redis, not in memory, when Redis is configured", async () => {
    redis.state.configured = true;
    await attempts("k", 3, start);
    expect(signInLockoutMemorySize()).toBe(0);
    expect(redis.state.values.get("margaya:lockout:k:n")?.value).toBe(3);

    // Another API instance sees the same count.
    resetSignInLockoutMemory();
    expect(await attempts("k", 2, start)).toEqual([0, 0]);
    expect(await attempts("k", 1, start + 1)).toEqual([MINUTE - 1]);
  });

  it("falls back to memory when Redis fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    redis.state.configured = true;
    redis.state.broken = true;
    expect(await attempts("k", 5, start)).toEqual([0, 0, 0, 0, 0]);
    expect(await attempts("k", 1, start + 1)).toEqual([MINUTE - 1]);
    expect(signInLockoutMemorySize()).toBe(1);
    expect(error).toHaveBeenCalled();

    await expect(clearSignInAttempts("k")).resolves.toBeUndefined();
    expect(signInLockoutMemorySize()).toBe(0);
  });

  it("caps the memory store, dropping the stalest counts first", async () => {
    for (let index = 0; index < LOCKOUT_MEMORY_MAX_KEYS; index++) {
      await beginSignInAttempt(`k${index}`, start);
    }
    expect(signInLockoutMemorySize()).toBe(LOCKOUT_MEMORY_MAX_KEYS);

    // k0 is attempted again, so k1 is now the stalest.
    await beginSignInAttempt("k0", start + 1);
    await beginSignInAttempt("new", start + 2);
    expect(signInLockoutMemorySize()).toBe(LOCKOUT_MEMORY_MAX_KEYS);
    // k0 kept its count (2 so far): three more go ahead, then it waits.
    expect(await attempts("k0", 3, start + 3)).toEqual([0, 0, 0]);
    expect(await attempts("k0", 1, start + 4)).toEqual([MINUTE - 1]);
  });

  it("sweeps expired counts out of memory", async () => {
    await beginSignInAttempt("old", start);
    await beginSignInAttempt("fresh", start + LOCKOUT_FORGET_MS);
    expect(signInLockoutMemorySize()).toBe(1);
  });
});
