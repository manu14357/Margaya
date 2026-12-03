import { authClient } from "./auth-client";
import { handleUnauthorized } from "./http-error";

/**
 * The API closes a project or user socket with this code when the session
 * it opened with has ended (signed out elsewhere, signed out by an admin, a
 * changed password).
 */
export const SESSION_ENDED_CLOSE_CODE = 4401;

async function askServer(): Promise<boolean> {
  try {
    const { data, error } = await authClient.getSession();
    if (error || data) return true;
    handleUnauthorized();
    return false;
  } catch {
    return true;
  }
}

let asking: Promise<boolean> | null = null;

/**
 * After a socket closed with SESSION_ENDED_CLOSE_CODE: asks the server
 * whether this tab is still signed in. Signed out: the tab goes to the
 * sign-in page, as after any 401, and the answer is false. Still signed in
 * (a new session replaced the old one, as after a password change), or the
 * server could not be asked: true, and the socket reconnects as usual.
 * Sockets that close together share one request.
 */
export function stillSignedIn(): Promise<boolean> {
  asking ??= askServer().finally(() => {
    asking = null;
  });
  return asking;
}
