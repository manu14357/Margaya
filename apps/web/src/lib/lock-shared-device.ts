import { useSyncExternalStore } from "react";
import { authClient } from "./auth-client";
import { clearOfflineTasks } from "./offline-tasks/runtime";
import { SHARED_DEVICE_PATH } from "./shared-device";
import { beginSignOut, endSignOut } from "./sign-out";

// Kept across a reload: a person who switched while there was no connection
// is still signed in on the server, and must not be shown to the next one.
const PENDING_KEY = "margaya:shared-device-locking";
const RETRY_MS = 5_000;

const readPending = () => {
  try {
    return window.localStorage.getItem(PENDING_KEY) === "1";
  } catch {
    return false;
  }
};

let waiting = readPending();
let locking: Promise<void> | null = null;
const listeners = new Set<() => void>();

function setWaiting(next: boolean) {
  waiting = next;
  for (const listener of [...listeners]) listener();
}

/** Forgets a lock that never got through; called once somebody unlocks. */
export function clearPendingLock(): void {
  try {
    window.localStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing stored.
  }
  setWaiting(false);
}

/** Whether the device has to stay covered until the server ended the session. */
export const isLockWaiting = () => waiting;
export function useLockWaiting(): boolean {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, isLockWaiting);
}

/** True once the server has no session of this person on the device. */
async function endedSession(): Promise<boolean> {
  try {
    const result = await authClient.signOut({
      fetchOptions: { disableSignal: true },
    });
    // Refused because there is no session any more is over too. Any other
    // refusal (too many tries, for one) leaves the person signed in.
    return !result?.error || result.error.status === 401;
  } catch {
    return false;
  }
}

/** The next try: when the browser is online again, or a little later. */
const later = () =>
  new Promise<void>((resolve) => {
    const go = () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", go);
      resolve();
    };
    const timer = window.setTimeout(go, RETRY_MS);
    window.addEventListener("online", go);
  });

async function lock(): Promise<void> {
  beginSignOut();
  // Device sessions keep no offline task data; this wipes anything left.
  await clearOfflineTasks();
  while (!(await endedSession())) {
    try {
      window.localStorage.setItem(PENDING_KEY, "1");
    } catch {
      // Private mode: the cover stays as long as the page does.
    }
    // The lock screen can't load without a connection either: the page is
    // covered (shared-device-bar.tsx) until the session is really over.
    setWaiting(true);
    await later();
  }
  endSignOut();
  try {
    window.localStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing stored.
  }
  window.location.replace(SHARED_DEVICE_PATH);
}

/**
 * Ends the person's session on the server and reloads into the lock screen.
 * The reload drops everything the last person's screens held in memory.
 */
export function lockSharedDevice(): Promise<void> {
  locking ??= lock().finally(() => {
    locking = null;
  });
  return locking;
}
