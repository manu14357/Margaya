import { isCloud } from "./is-cloud";

type RateLimitRule = { window: number; max: number };

/** On unless AUTH_RATE_LIMIT_ENABLED is "false" (read at startup). */
export function isAuthRateLimitEnabled(value: string | undefined): boolean {
  return value?.trim().toLowerCase() !== "false";
}

// Per client IP, in seconds. Generous enough for a person retrying a typo,
// tight enough to stop password and code guessing. The client IP comes from
// the transport (and TRUSTED_PROXIES); without one, Better Auth falls back to
// a single shared bucket per path.
const credentialRules: Record<string, RateLimitRule> = {
  "/sign-in/email": { window: 60, max: 10 },
  "/sign-in/email-otp": { window: 60, max: 10 },
  "/sign-in/magic-link": { window: 60, max: 5 },
  "/magic-link/verify": { window: 60, max: 10 },
  "/email-otp/send-verification-otp": { window: 60, max: 5 },
  "/email-otp/check-verification-otp": { window: 60, max: 10 },
  "/email-otp/verify-email": { window: 60, max: 10 },
  "/forget-password/email-otp": { window: 60, max: 3 },
  "/email-otp/request-password-reset": { window: 60, max: 3 },
  "/email-otp/reset-password": { window: 60, max: 5 },
  "/request-password-reset": { window: 60, max: 3 },
  "/reset-password": { window: 60, max: 5 },
  "/change-password": { window: 60, max: 5 },
  // The other routes that check the signed-in user's current password.
  "/verify-password": { window: 60, max: 5 },
  "/delete-user": { window: 60, max: 5 },
  // Desktop sign-in (desktop-sign-in.ts): each start stores a code.
  "/desktop/sign-in": { window: 60, max: 10 },
  "/desktop/authorize": { window: 60, max: 10 },
  "/desktop/token": { window: 60, max: 10 },
  // Shared devices (shared-device/auth-plugin.ts): a line of people switching
  // on one tablet stays well under these; PIN guessing is also locked out per
  // person and per device.
  "/shared-device/unlock": { window: 60, max: 30 },
  "/shared-device/redeem": { window: 60, max: 10 },
  // Passkeys (passkey-options.ts): each start stores a challenge.
  "/passkey/generate-authenticate-options": { window: 60, max: 20 },
  "/passkey/verify-authentication": { window: 60, max: 10 },
  "/passkey/generate-register-options": { window: 60, max: 10 },
  "/passkey/verify-registration": { window: 60, max: 10 },
};

const DEFAULT_SIGN_UP_MAX = 3;
const DEFAULT_GUEST_MAX = 3;
// The general limit (100 per 10 seconds) taken over a minute; a higher value
// would make these paths looser than every other one.
const ACCOUNT_CREATION_MAX_CEILING = 600;

/**
 * A per-minute limit from the environment: a whole number from 1 to 600.
 * Anything else keeps the default, with a warning.
 */
export function accountCreationMax(
  name: string,
  value: string | undefined,
  fallback: number,
): number {
  const raw = value?.trim();
  if (!raw) return fallback;
  const max = Number(raw);
  if (/^\d+$/.test(raw) && max >= 1 && max <= ACCOUNT_CREATION_MAX_CEILING) {
    return max;
  }
  console.warn(
    `${name} must be a whole number from 1 to ${ACCOUNT_CREATION_MAX_CEILING}; using ${fallback}.`,
  );
  return fallback;
}

// New accounts and guest sessions: each one writes a user row, so an open
// install is as exposed to floods of them as the hosted service is.
function accountCreationRules(): Record<string, RateLimitRule> {
  return {
    "/sign-up/email": {
      window: 60,
      max: accountCreationMax(
        "AUTH_RATE_LIMIT_SIGN_UP_MAX",
        process.env.AUTH_RATE_LIMIT_SIGN_UP_MAX,
        DEFAULT_SIGN_UP_MAX,
      ),
    },
    "/sign-in/anonymous": {
      window: 60,
      max: accountCreationMax(
        "AUTH_RATE_LIMIT_GUEST_MAX",
        process.env.AUTH_RATE_LIMIT_GUEST_MAX,
        DEFAULT_GUEST_MAX,
      ),
    },
  };
}

// Answers invitation abuse seen on the hosted service. A self-hosted admin
// inviting a whole team at once keeps the general limit.
const cloudOnlyRules: Record<string, RateLimitRule> = {
  "/organization/invite-member": { window: 60, max: 5 },
};

/**
 * Better Auth's rate limit settings. Storage is Better Auth's in-memory store:
 * each API instance counts on its own, and a restart clears the counts.
 */
export function authRateLimitConfig() {
  return {
    enabled: isAuthRateLimitEnabled(process.env.AUTH_RATE_LIMIT_ENABLED),
    storage: "memory" as const,
    window: 10,
    max: 100,
    customRules: {
      // Every page load reads the session; it is not a guessing surface.
      "/get-session": false as const,
      // A page load checks ~40 workspace capabilities at once, and a 429
      // here hides actions the user is allowed to take. It only reads the
      // caller's own role, so there is nothing to guess.
      "/organization/has-permission": false as const,
      ...credentialRules,
      ...accountCreationRules(),
      ...(isCloud() ? cloudOnlyRules : {}),
    },
  };
}
