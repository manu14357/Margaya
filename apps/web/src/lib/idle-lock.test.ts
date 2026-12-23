import { afterEach, describe, expect, it } from "vitest";
import {
  dropUnknownLock,
  forgetIdleLock,
  IDLE_LOCK_KEYS,
  idleDeadlinePassed,
  knownIdleMinutes,
  lockIdle,
  readIdleLock,
  rememberIdleMinutes,
  rememberSession,
  UNKNOWN_SESSION,
  unlockIdle,
} from "./idle-lock";

afterEach(() => localStorage.clear());

describe("idle lock state", () => {
  it("passes the deadline only after the minutes since the last input", () => {
    const now = 1_000_000_000;
    expect(idleDeadlinePassed(5, { now })).toBe(false);
    localStorage.setItem(IDLE_LOCK_KEYS.lastActive, String(now - 4 * 60_000));
    expect(idleDeadlinePassed(5, { now })).toBe(false);
    localStorage.setItem(IDLE_LOCK_KEYS.lastActive, String(now - 5 * 60_000));
    expect(idleDeadlinePassed(5, { now })).toBe(true);
    // A sign-in since then starts the minutes again.
    expect(idleDeadlinePassed(5, { now, signedInAt: now - 60_000 })).toBe(
      false,
    );
  });

  it("keeps the locked session for every tab until it is opened or forgotten", () => {
    expect(readIdleLock()).toBeNull();
    lockIdle("s1");
    expect(readIdleLock()).toBe("s1");
    unlockIdle();
    expect(readIdleLock()).toBeNull();
    expect(idleDeadlinePassed(1)).toBe(false);
    lockIdle(null);
    rememberIdleMinutes(15);
    forgetIdleLock();
    for (const key of Object.values(IDLE_LOCK_KEYS)) {
      expect(localStorage.getItem(key)).toBeNull();
    }
  });

  it("names the last session it knew when the server doesn't answer", () => {
    rememberSession("s1");
    lockIdle(null);
    expect(readIdleLock()).toBe("s1");
    dropUnknownLock();
    expect(readIdleLock()).toBe("s1");
    localStorage.clear();
    lockIdle(null);
    expect(readIdleLock()).toBe(UNKNOWN_SESSION);
    dropUnknownLock();
    expect(readIdleLock()).toBeNull();
  });

  it("remembers the minutes that last applied", () => {
    expect(knownIdleMinutes()).toBeUndefined();
    rememberIdleMinutes(15);
    expect(knownIdleMinutes()).toBe(15);
    rememberIdleMinutes(null);
    expect(knownIdleMinutes()).toBeNull();
  });
});
