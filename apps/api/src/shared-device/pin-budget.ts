import { getRedisPub, isRedisConfigured } from "../redis";

// Daily budgets of wrong PINs, per device and per person, on top of the
// sign-in lockout's short waits (unlock.ts). The lockout forgets a count an
// hour after the last attempt; these hold for a day from the first failure,
// so slow guessing stops too. A success never resets them: it only gives
// back its own attempt, so one person unlocking can't wipe out what someone
// else got wrong.
//
// An attempt is reserved before the PIN is checked, so parallel requests
// can't all pass an almost full budget, and given back when it succeeds.
//
// Stores: with Redis configured the counts live there and every API instance
// shares them; a Redis error falls back to this process's memory. Without
// Redis they are per process and a restart clears them.

export const PIN_BUDGET_WINDOW_MS = 24 * 60 * 60_000;
/** Wrong PINs one device takes in a day, whoever they were for. */
export const DEVICE_DAILY_FAILURES = 60;
/** Wrong PINs for one person in a day, on every device together. */
export const PERSON_DAILY_FAILURES = 15;

const MEMORY_MAX_KEYS = 100_000;
const REDIS_PREFIX = "margaya:pin-budget:";

export const deviceBudgetKey = (deviceId: string) => `device:${deviceId}`;
export const personBudgetKey = (userId: string) => `person:${userId}`;

type Entry = { count: number; expiresAt: number };
const memory = new Map<string, Entry>();

function memoryReserve(key: string, limit: number, now: number) {
  let entry = memory.get(key);
  if (entry && entry.expiresAt <= now) {
    memory.delete(key);
    entry = undefined;
  }
  if (entry && entry.count >= limit) {
    return { wait: entry.expiresAt - now, count: entry.count };
  }
  if (!entry) {
    if (memory.size >= MEMORY_MAX_KEYS) {
      for (const [stale, value] of memory) {
        if (value.expiresAt <= now) memory.delete(stale);
      }
      // Still full: drop the oldest windows first.
      for (const oldest of memory.keys()) {
        if (memory.size < MEMORY_MAX_KEYS) break;
        memory.delete(oldest);
      }
    }
    entry = { count: 0, expiresAt: now + PIN_BUDGET_WINDOW_MS };
    memory.set(key, entry);
  }
  entry.count += 1;
  return { wait: 0, count: entry.count };
}

async function redisReserve(key: string, limit: number) {
  const client = getRedisPub();
  const redisKey = `${REDIS_PREFIX}${key}`;
  const count = await client.incr(redisKey);
  if (count === 1) await client.pexpire(redisKey, PIN_BUDGET_WINDOW_MS);
  if (count <= limit) return { wait: 0, count };
  await client.decr(redisKey);
  const left = await client.pttl(redisKey);
  return { wait: left > 0 ? left : 1000, count: count - 1 };
}

/**
 * Reserves one attempt against the budget. `wait` is 0 when it may go ahead
 * (`count` is then the attempts so far, this one included), or the
 * milliseconds until the budget starts again.
 */
export async function reservePinAttempt(
  key: string,
  limit: number,
  now = Date.now(),
): Promise<{ wait: number; count: number }> {
  if (isRedisConfigured()) {
    try {
      return await redisReserve(key, limit);
    } catch (error) {
      console.error("PIN budget: Redis unavailable", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return memoryReserve(key, limit, now);
}

/** Gives back an attempt that succeeded, or that never went ahead. */
export async function releasePinAttempt(key: string): Promise<void> {
  const entry = memory.get(key);
  if (entry) entry.count = Math.max(0, entry.count - 1);
  if (!isRedisConfigured()) return;
  try {
    const client = getRedisPub();
    const redisKey = `${REDIS_PREFIX}${key}`;
    if ((await client.decr(redisKey)) < 0) await client.del(redisKey);
  } catch (error) {
    console.error("PIN budget: Redis unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Starts a budget afresh (a person who chose a new PIN). */
export async function clearPinBudget(key: string): Promise<void> {
  memory.delete(key);
  if (!isRedisConfigured()) return;
  try {
    await getRedisPub().del(`${REDIS_PREFIX}${key}`);
  } catch (error) {
    console.error("PIN budget: Redis unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Test hook. */
export function resetPinBudgetMemory() {
  memory.clear();
}
