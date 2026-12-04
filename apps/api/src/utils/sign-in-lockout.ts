import { createHash } from "node:crypto";
import { getRedisPub, isRedisConfigured } from "../redis";

// Per-account lockout for password sign-in. The per-IP limits in
// auth-rate-limit.ts can't see one account being guessed from many addresses;
// this counts by account instead, for the password and, separately, for the
// second step (authenticator and recovery codes).
//
// An attempt is counted before it is checked, so a burst of parallel requests
// can't all pass an empty counter; a success clears the count. Four attempts
// go ahead freely. The fifth still goes ahead, and unless it succeeds a
// one-minute wait follows. Every attempt after a wait doubles the next one,
// up to 15 minutes, and a count is forgotten an hour after its last attempt. The wait is bounded on purpose:
// anyone can make these attempts against someone else's address, so they must
// never keep a person out for good. Password reset, email links and codes,
// and provider sign-in don't pass through here at all.
//
// Stores: with Redis configured, the counts live in Redis and are shared by
// every API instance; a Redis error falls back to this process's memory.
// Without Redis they are per process and a restart clears them.

export const LOCKOUT_FREE_ATTEMPTS = 5;
export const LOCKOUT_FIRST_WAIT_MS = 60_000;
export const LOCKOUT_MAX_WAIT_MS = 15 * 60_000;
export const LOCKOUT_FORGET_MS = 60 * 60_000;
export const LOCKOUT_MEMORY_MAX_KEYS = 100_000;

const SWEEP_INTERVAL_MS = 60_000;
const REDIS_PREFIX = "margaya:lockout:";

/**
 * The password counter of an email address. Counted the same whether or not
 * an account uses the address, so a lockout says nothing about who has one.
 * Hashed so the store holds no addresses and a long value can't bloat a key.
 */
export function passwordLockoutKey(email: string): string {
  const normalized = email.trim().toLowerCase();
  return `password:${createHash("sha256").update(normalized).digest("hex")}`;
}

/** The second-step counter of an account. */
export function secondStepLockoutKey(userId: string): string {
  return `second-step:${userId}`;
}

function waitAfter(attempts: number): number {
  return Math.min(
    LOCKOUT_MAX_WAIT_MS,
    LOCKOUT_FIRST_WAIT_MS * 2 ** (attempts - LOCKOUT_FREE_ATTEMPTS),
  );
}

type MemoryEntry = { attempts: number; lockedUntil: number; expiresAt: number };

const memory = new Map<string, MemoryEntry>();
let lastSweep = 0;

function sweep(now: number) {
  for (const [key, entry] of memory) {
    if (entry.expiresAt <= now) memory.delete(key);
  }
  lastSweep = now;
}

function memoryBegin(key: string, now: number): number {
  if (now - lastSweep >= SWEEP_INTERVAL_MS) sweep(now);
  const stored = memory.get(key);
  const entry = stored && stored.expiresAt > now ? stored : null;
  if (entry && entry.lockedUntil > now) return entry.lockedUntil - now;

  const attempts = (entry?.attempts ?? 0) + 1;
  // Deleted and set again so the map's order follows the latest attempt.
  memory.delete(key);
  if (memory.size >= LOCKOUT_MEMORY_MAX_KEYS) {
    sweep(now);
    // Still full: drop the counts with the oldest last attempt first.
    for (const oldest of memory.keys()) {
      if (memory.size < LOCKOUT_MEMORY_MAX_KEYS) break;
      memory.delete(oldest);
    }
  }
  memory.set(key, {
    attempts,
    lockedUntil:
      attempts >= LOCKOUT_FREE_ATTEMPTS ? now + waitAfter(attempts) : 0,
    expiresAt: now + LOCKOUT_FORGET_MS,
  });
  return 0;
}

// The same step in Redis, with plain commands. Two keys per counter: the
// attempt count, and a marker that lives exactly as long as the wait. INCR
// and SET NX are atomic, so of any number of parallel requests the first four
// pass on the count and one more wins the marker; the rest give their count
// back and wait.
async function redisBegin(key: string): Promise<number> {
  const client = getRedisPub();
  const countKey = `${REDIS_PREFIX}${key}:n`;
  const waitKey = `${REDIS_PREFIX}${key}:wait`;

  const waiting = await client.pttl(waitKey);
  if (waiting > 0) return waiting;

  const attempts = await client.incr(countKey);
  await client.pexpire(countKey, LOCKOUT_FORGET_MS);
  if (attempts < LOCKOUT_FREE_ATTEMPTS) return 0;

  const won = await client.set(waitKey, "1", "PX", waitAfter(attempts), "NX");
  if (won) return 0;
  await client.decr(countKey);
  const left = await client.pttl(waitKey);
  return left > 0 ? left : 1000;
}

/**
 * Counts one attempt for the key. Returns 0 when the attempt may go ahead,
 * or the milliseconds left to wait; an attempt made during a wait is refused
 * without being counted.
 */
export async function beginSignInAttempt(
  key: string,
  now = Date.now(),
): Promise<number> {
  if (isRedisConfigured()) {
    try {
      return await redisBegin(key);
    } catch (error) {
      console.error("Sign-in lockout: Redis unavailable", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return memoryBegin(key, now);
}

/** Forgets the attempts counted for the key (a success, or a password reset). */
export async function clearSignInAttempts(key: string): Promise<void> {
  // Also from memory: a Redis error may have counted some attempts here.
  memory.delete(key);
  if (!isRedisConfigured()) return;
  try {
    const client = getRedisPub();
    await client.del(`${REDIS_PREFIX}${key}:n`);
    await client.del(`${REDIS_PREFIX}${key}:wait`);
  } catch (error) {
    console.error("Sign-in lockout: Redis unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Gives back the one attempt an earlier beginSignInAttempt counted for the
 * key, and lifts the wait that attempt started. For a counter several people
 * share (a shared device): one person's success must not wipe out what
 * others got wrong, but it must not count against them either.
 */
export async function forgiveSignInAttempt(key: string): Promise<void> {
  const entry = memory.get(key);
  if (entry) {
    entry.attempts = Math.max(0, entry.attempts - 1);
    entry.lockedUntil = 0;
  }
  if (!isRedisConfigured()) return;
  try {
    const client = getRedisPub();
    const countKey = `${REDIS_PREFIX}${key}:n`;
    // While a wait runs no attempt goes ahead, so a wait now is the one
    // this attempt started.
    if ((await client.decr(countKey)) < 0) await client.del(countKey);
    await client.del(`${REDIS_PREFIX}${key}:wait`);
  } catch (error) {
    console.error("Sign-in lockout: Redis unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Test hooks for the memory store. */
export function resetSignInLockoutMemory() {
  memory.clear();
  lastSweep = 0;
}

export function signInLockoutMemorySize() {
  return memory.size;
}
