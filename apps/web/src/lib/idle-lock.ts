import { useSyncExternalStore } from "react";

// Shared state of the idle lock across the tabs of one browser: the last
// input in any tab, whether the screen is locked, and the minutes that last
// applied. Local storage carries it between tabs (the storage event) and
// across reloads, so reloading a locked tab, or opening another address,
// doesn't unlock it.
//
// The lock is stored as the id of the session it covers: a new sign-in is a
// new session and proved who it is, so an old lock doesn't follow it. (Not a
// time: this computer's clock and the server's may differ.)

export const IDLE_LOCK_KEYS = {
  lastActive: "margaya.idle-lock.last-active",
  locked: "margaya.idle-lock.locked",
  minutes: "margaya.idle-lock.minutes",
  /** The last session this browser had, for a lock while it can't be read. */
  session: "margaya.idle-lock.session",
} as const;

/** Locked while no session was ever known here (the server didn't answer). */
export const UNKNOWN_SESSION = "unknown";

// Without storage (private mode) this tab still locks itself.
const memory = new Map<string, string>();
const listeners = new Set<() => void>();

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    if (value === null) memory.delete(key);
    else memory.set(key, value);
  }
}

/** The locked session's id, or null while nothing is locked. */
export function readIdleLock(): string | null {
  return read(IDLE_LOCK_KEYS.locked) || null;
}

export function lockIdle(sessionId: string | null) {
  // The last known id, so a lock from while the server didn't answer doesn't
  // follow a later sign-in, which is another session.
  write(
    IDLE_LOCK_KEYS.locked,
    sessionId ?? read(IDLE_LOCK_KEYS.session) ?? UNKNOWN_SESSION,
  );
  for (const listener of listeners) listener();
}

/** Remembers the session this browser has (see lockIdle). */
export function rememberSession(sessionId: string) {
  if (read(IDLE_LOCK_KEYS.session) !== sessionId) {
    write(IDLE_LOCK_KEYS.session, sessionId);
  }
}

/** Drops a lock that names no session, once nobody is signed in. */
export function dropUnknownLock() {
  if (readIdleLock() !== UNKNOWN_SESSION) return;
  write(IDLE_LOCK_KEYS.locked, null);
  for (const listener of listeners) listener();
}

/** After a right password or passkey: open, and the minutes start again. */
export function unlockIdle() {
  touchIdle();
  write(IDLE_LOCK_KEYS.locked, null);
  for (const listener of listeners) listener();
}

/** After signing out: nothing of the person's lock stays behind. */
export function forgetIdleLock() {
  for (const key of Object.values(IDLE_LOCK_KEYS)) write(key, null);
  for (const listener of listeners) listener();
}

export function touchIdle(now = Date.now()) {
  write(IDLE_LOCK_KEYS.lastActive, String(now));
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    // A null key: the whole storage was cleared.
    if (event.key === null || event.key === IDLE_LOCK_KEYS.locked) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useIdleLock(): string | null {
  return useSyncExternalStore(subscribe, readIdleLock, () => null);
}

/**
 * The minutes that last applied in this browser; null: no lock; undefined:
 * never known. They stand in until the workspace's own answer arrives, so a
 * reopened tab locks before it shows anything.
 */
export function knownIdleMinutes(): number | null | undefined {
  const stored = read(IDLE_LOCK_KEYS.minutes);
  if (stored === null) return undefined;
  const minutes = Number(stored);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
}

export function rememberIdleMinutes(minutes: number | null) {
  write(IDLE_LOCK_KEYS.minutes, String(minutes ?? 0));
}

/**
 * Whether `minutes` have passed since the last input in any tab. Signing in
 * counts as input, so the time before `signedInAt` never locks a new session.
 */
export function idleDeadlinePassed(
  minutes: number,
  { now = Date.now(), signedInAt = 0 } = {},
) {
  const last = Number(read(IDLE_LOCK_KEYS.lastActive));
  if (!Number.isFinite(last) || last <= 0) return false;
  return now - Math.max(last, signedInAt) >= minutes * 60_000;
}
