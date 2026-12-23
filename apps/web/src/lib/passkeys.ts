import { authClient } from "@/lib/auth-client";
import {
  type AuthenticationOptionsJSON,
  askForPasskey,
  createPasskey,
  type RegistrationOptionsJSON,
} from "@/lib/webauthn";

// Passkeys go through the sign-in service's own routes (/api/auth/passkey/*,
// see apps/api/src/utils/passkey-options.ts), like two-factor does.

export type PasskeyRow = {
  id: string;
  name?: string | null;
  deviceType: string;
  backedUp: boolean;
  createdAt: string | Date;
};

export class PasskeyError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

type FetchResult<T> = {
  data: T | null;
  error: { message?: string; status?: number; code?: string } | null;
};

function unwrap<T>(result: FetchResult<T>): T {
  if (result.error || result.data === null) {
    throw new PasskeyError(
      result.error?.message ?? "",
      result.error?.status ?? undefined,
      result.error?.code,
    );
  }
  return result.data;
}

export async function listPasskeys(): Promise<PasskeyRow[]> {
  const result = (await authClient.$fetch("/passkey/list-user-passkeys", {
    method: "GET",
  })) as FetchResult<PasskeyRow[]>;
  return unwrap(result);
}

/** Adds a passkey to the signed-in account. */
export async function addPasskey(name: string) {
  const options = unwrap(
    (await authClient.$fetch("/passkey/generate-register-options", {
      method: "GET",
    })) as FetchResult<RegistrationOptionsJSON>,
  );
  const response = await createPasskey(options);
  return unwrap(
    (await authClient.$fetch("/passkey/verify-registration", {
      method: "POST",
      body: { response, name: name.trim() || undefined },
    })) as FetchResult<PasskeyRow>,
  );
}

export async function renamePasskey(id: string, name: string) {
  return unwrap(
    (await authClient.$fetch("/passkey/update-passkey", {
      method: "POST",
      body: { id, name: name.trim() },
    })) as FetchResult<unknown>,
  );
}

export async function removePasskey(id: string) {
  return unwrap(
    (await authClient.$fetch("/passkey/delete-passkey", {
      method: "POST",
      body: { id },
    })) as FetchResult<unknown>,
  );
}

/**
 * Reads the session again and waits for the answer. The calls in this file are
 * raw requests, so the sign-in client doesn't notice that a new session began;
 * until it does, the app still shows nobody (or the old session).
 */
export async function refreshSession(): Promise<void> {
  // Everything that follows the session.
  authClient.$store.notify("$sessionSignal");
  const session = authClient.$store.atoms.session as
    | { value?: { refetch?: () => Promise<void> } }
    | undefined;
  // A failure ends up in the session's own error; the caller goes on.
  await session?.value?.refetch?.();
}

/**
 * Signs in with a passkey; the user it signed in. Call refreshSession before
 * showing anything that needs to know who that is.
 */
export async function signInWithPasskey(): Promise<{ id: string }> {
  const options = unwrap(
    (await authClient.$fetch("/passkey/generate-authenticate-options", {
      method: "GET",
    })) as FetchResult<AuthenticationOptionsJSON>,
  );
  const response = await askForPasskey(options);
  const result = unwrap(
    (await authClient.$fetch("/passkey/verify-authentication", {
      method: "POST",
      body: { response },
    })) as FetchResult<{ user: { id: string } }>,
  );
  return result.user;
}
