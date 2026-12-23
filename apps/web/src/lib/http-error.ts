import { isSharedDeviceBrowser, SHARED_DEVICE_PATH } from "./shared-device";
import { isSigningOut } from "./sign-out";

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

/**
 * The server refused the request itself (not found, no access, not valid):
 * asking again gets the same answer. A timeout and "slow down" may not.
 */
export function isFinalError(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429
  );
}

export function isUnauthorizedError(error: unknown): boolean {
  return error instanceof HttpError && error.status === 401;
}

// Shared unauthorized redirect for both the React Query error cache and direct
// fetcher calls (e.g. route loaders) that bypass the QueryCache. Stashes the
// current pathname/search/hash so the sign-in page can return the user to
// where they were instead of dropping them on /dashboard. It stays quiet
// during a sign-out and on the auth pages themselves, where a 401 is expected
// and a reload would only blank the screen.
export function handleUnauthorized(): void {
  if (isSigningOut()) return;
  const { pathname, search, hash } = window.location;
  if (pathname.startsWith("/auth/")) return;
  // Suppliers sign in on the portal's own page, never on the members' one.
  if (/^\/supplier-portal(\/|$)/.test(pathname)) return;
  // The lock and setup screens expect 401s. A shared device goes back to
  // its lock screen, never to the sign-in page.
  if (pathname.startsWith(SHARED_DEVICE_PATH)) return;
  if (isSharedDeviceBrowser()) {
    window.location.replace(SHARED_DEVICE_PATH);
    return;
  }
  const currentPath = pathname + search + hash;
  const target = currentPath
    ? `/auth/sign-in?redirect=${encodeURIComponent(currentPath)}`
    : "/auth/sign-in";
  window.location.replace(target);
}

/** The record is gone, or this person may not open it: a retry won't help. */
export function isClosedToMe(error: unknown): boolean {
  return (
    error instanceof HttpError && (error.status === 404 || error.status === 403)
  );
}
