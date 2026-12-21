import type { PasskeyOptions } from "@better-auth/passkey";
import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import db from "../database";
import { passkeyTable, userTable } from "../database/schema";
import { getInstanceSettings } from "../instance-settings/snapshot";
import { requiredProviderName } from "./sign-in-policy";

// Passkeys are a way to sign in without a password. They follow the same
// switches as password sign-in: off when local sign-in is off, and left to
// instance admins when a sign-in provider is required. The browser must also
// have checked the person (PIN, fingerprint or face), so a passkey alone
// counts as two factors and needs no second step.

function relyingParty(clientUrl: string) {
  try {
    const url = new URL(clientUrl);
    return { rpID: url.hostname, origin: `${url.protocol}//${url.host}` };
  } catch {
    return { rpID: "localhost", origin: null };
  }
}

/** Refuses a verified passkey that this server's sign-in rules don't allow. */
export async function assertPasskeySignInAllowed(input: {
  credentialId: string;
  userVerified: boolean;
}) {
  if (!input.userVerified) {
    throw new APIError("UNAUTHORIZED", {
      message: "Your device didn't confirm it's you. Try again.",
    });
  }
  const { effective } = getInstanceSettings();
  if (!effective.emailSignIn) {
    throw new APIError("FORBIDDEN", {
      message:
        "Local sign-in is disabled. Please use a configured social or OIDC sign-in method.",
    });
  }
  const required = effective.requiredProvider;
  if (!required) return;
  const [owner] = await db
    .select({ role: userTable.role })
    .from(passkeyTable)
    .innerJoin(userTable, eq(userTable.id, passkeyTable.userId))
    .where(eq(passkeyTable.credentialID, input.credentialId))
    .limit(1);
  if (owner?.role !== "admin") {
    throw new APIError("FORBIDDEN", {
      message: `Sign in with ${requiredProviderName(required)}.`,
    });
  }
}

export function passkeyOptions(clientUrl: string): PasskeyOptions {
  const { rpID, origin } = relyingParty(clientUrl);
  return {
    rpID,
    rpName: "Margaya",
    origin,
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
    registration: {
      // enforceAccountSecurityRules requires the session and a recent
      // sign-in or confirmed password first. The plugin's own check would
      // refuse a day-old session even after the password was confirmed.
      requireSession: false,
      // Never reached: without a session the rule above already refused.
      resolveUser: () => {
        throw new APIError("UNAUTHORIZED", { message: "Sign in first." });
      },
    },
    authentication: {
      afterVerification: ({ verification, clientData }) =>
        assertPasskeySignInAllowed({
          credentialId: clientData.id,
          userVerified: verification.authenticationInfo.userVerified,
        }),
    },
  };
}
