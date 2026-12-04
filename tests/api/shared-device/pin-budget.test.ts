import { beforeEach, describe, expect, it, vi } from "vitest";

// A Redis with just the commands the budget uses, on a clock the test moves.
const redis = vi.hoisted(() => {
  const state = {
    configured: false,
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
  const client = {
    async incr(key: string) {
      const entry = live(key) ?? { value: 0, expiresAt: null };
      entry.value += 1;
      state.values.set(key, entry);
      return entry.value;
    },
    async decr(key: string) {
      const entry = live(key) ?? { value: 0, expiresAt: null };
      entry.value -= 1;
      state.values.set(key, entry);
      return entry.value;
    },
    async pexpire(key: string, ms: number) {
      const entry = live(key);
      if (!entry) return 0;
      entry.expiresAt = state.now + ms;
      return 1;
    },
    async pttl(key: string) {
      const entry = live(key);
      if (!entry) return -2;
      return entry.expiresAt === null ? -1 : entry.expiresAt - state.now;
    },
    async del(key: string) {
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
  clearPinBudget,
  PIN_BUDGET_WINDOW_MS,
  releasePinAttempt,
  reservePinAttempt,
  resetPinBudgetMemory,
} = await import("../../../apps/api/src/shared-device/pin-budget");

const start = 1_700_000_000_000;

beforeEach(() => {
  resetPinBudgetMemory();
  redis.state.values.clear();
  redis.state.now = start;
});

async function reserve(key: string, limit: number, now = start) {
  redis.state.now = now;
  return reservePinAttempt(key, limit, now);
}

for (const store of ["memory", "redis"] as const) {
  describe(`PIN budget (${store})`, () => {
    beforeEach(() => {
      redis.state.configured = store === "redis";
    });

    it("refuses past the limit until a day after the first failure", async () => {
      for (let i = 1; i <= 3; i += 1) {
        expect(await reserve("k", 3, start + i)).toEqual({ wait: 0, count: i });
      }
      const refused = await reserve("k", 3, start + 10);
      expect(refused.wait).toBeGreaterThan(PIN_BUDGET_WINDOW_MS - 20);
      expect(refused.wait).toBeLessThanOrEqual(PIN_BUDGET_WINDOW_MS);
      // Refusals don't count.
      expect((await reserve("k", 3, start + 20)).count).toBe(3);
      expect(
        (await reserve("k", 3, start + PIN_BUDGET_WINDOW_MS + 1)).wait,
      ).toBe(0);
    });

    it("gives back a success without forgetting the failures", async () => {
      await reserve("k", 3);
      await reserve("k", 3);
      // A third attempt that succeeds.
      await reserve("k", 3);
      await releasePinAttempt("k");
      expect(await reserve("k", 3, start + 1)).toEqual({ wait: 0, count: 3 });
      expect((await reserve("k", 3, start + 2)).wait).toBeGreaterThan(0);
    });

    it("starts afresh when cleared, and keeps keys apart", async () => {
      for (let i = 0; i < 3; i += 1) await reserve("k", 3);
      expect((await reserve("other", 3)).wait).toBe(0);
      await clearPinBudget("k");
      expect((await reserve("k", 3)).wait).toBe(0);
    });
  });
}
