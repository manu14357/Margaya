import { authClient } from "./auth-client";
import { clearOfflineTasks } from "./offline-tasks/runtime";
import { SHARED_DEVICE_PATH } from "./shared-device";
import { beginSignOut, endSignOut } from "./sign-out";

/**
 * Ends the person's session on the server and reloads into the lock screen.
 * The reload drops everything the last person's screens held in memory.
 */
export async function lockSharedDevice(): Promise<void> {
  beginSignOut();
  // Device sessions keep no offline task data; this wipes anything left.
  await clearOfflineTasks();
  try {
    await authClient.signOut({ fetchOptions: { disableSignal: true } });
  } catch {
    // The server also ends idle sessions; the lock screen shows next anyway.
  } finally {
    endSignOut();
  }
  window.location.replace(SHARED_DEVICE_PATH);
}
