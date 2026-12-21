import { create } from "zustand";
import { HttpError } from "./http-error";
import { i18n } from "./i18n";

// Instance-admin changes, and adding or removing a passkey, need a recent
// sign-in. The API answers 403 with code REAUTH_REQUIRED; withReauth then
// opens the one confirmation dialog (ReauthDialog, rendered by every instance
// page and the passkeys section) and retries the change once the password is
// confirmed.

export const REAUTH_REQUIRED = "REAUTH_REQUIRED";

/** What is being changed: it picks the dialog's words and who may confirm. */
export type ReauthScope = "instance" | "account";

/** An error of the sign-in service's own routes (lib/passkeys.ts). */
function isCodedRefusal(error: unknown): boolean {
  const { status, code } = (error ?? {}) as { status?: number; code?: string };
  return status === 403 && code === REAUTH_REQUIRED;
}

function errorCode(error: unknown): string | null {
  if (!(error instanceof HttpError)) return null;
  try {
    const body = JSON.parse(error.message) as { code?: unknown };
    return typeof body.code === "string" ? body.code : null;
  } catch {
    return null;
  }
}

export function isReauthRequired(error: unknown): boolean {
  return (
    isCodedRefusal(error) ||
    (error instanceof HttpError &&
      error.status === 403 &&
      errorCode(error) === REAUTH_REQUIRED)
  );
}

export function isWrongPassword(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    error.status === 403 &&
    errorCode(error) === "INVALID_PASSWORD"
  );
}

type ReauthState = {
  open: boolean;
  scope: ReauthScope;
  resolve: ((confirmed: boolean) => void) | null;
  request: (scope?: ReauthScope) => Promise<boolean>;
  settle: (confirmed: boolean) => void;
};

export const useReauthStore = create<ReauthState>((set, get) => ({
  open: false,
  scope: "instance",
  resolve: null,
  request: (scope = "instance") =>
    new Promise<boolean>((resolve) => {
      // A second change while the dialog is open waits for the same answer.
      const previous = get().resolve;
      set({
        open: true,
        scope,
        resolve: (confirmed) => {
          previous?.(confirmed);
          resolve(confirmed);
        },
      });
    }),
  settle: (confirmed) => {
    const { resolve } = get();
    set({ open: false, resolve: null });
    resolve?.(confirmed);
  },
}));

/** The person closed the confirmation dialog; nothing was changed. */
export class ReauthCancelledError extends Error {}

/**
 * Runs an instance-admin or passkey change; when the server asks for a recent
 * sign-in, asks for it and runs the change once more.
 */
export async function withReauth<T>(
  run: () => Promise<T>,
  scope: ReauthScope = "instance",
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isReauthRequired(error)) throw error;
    const confirmed = await useReauthStore.getState().request(scope);
    if (!confirmed) {
      throw new ReauthCancelledError(
        i18n.t("accountSecurity:reauth.cancelled"),
      );
    }
    return run();
  }
}
