import { APIError } from "better-auth/api";
import { passwordResetEmail } from "./account-security-hooks";
import { isAuthRateLimitEnabled } from "./auth-rate-limit";
import {
  beginSignInAttempt,
  clearSignInAttempts,
  passwordLockoutKey,
  secondStepLockoutKey,
} from "./sign-in-lockout";

// The per-account lockout (sign-in-lockout.ts) applied in Better Auth's hooks
// (auth.ts): password sign-in is counted by email address, the second step by
// account. Nothing else is counted or refused here, so email links and codes,
// provider and SAML sign-in, the desktop app's token exchange and password
// reset keep working for an account that is waiting.

export const SIGN_IN_LOCKED = "SIGN_IN_LOCKED";

const PASSWORD_SIGN_IN_PATH = "/sign-in/email";
const SECOND_STEP_PATHS = new Set([
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
  "/two-factor/verify-otp",
]);
const PASSWORD_RESET_PATHS = new Set([
  "/reset-password",
  "/email-otp/reset-password",
]);
// Better Auth's name for the cookie that holds a half-finished sign-in.
const TWO_FACTOR_COOKIE = "two_factor";

export type LockoutBeforeContext = {
  path: string;
  body?: Record<string, unknown>;
  getSignedCookie(
    name: string,
    secret: string,
  ): Promise<string | null | undefined | false>;
  context: {
    secret: string;
    createAuthCookie(name: string): { name: string };
    internalAdapter: {
      findVerificationValue(
        identifier: string,
      ): Promise<{ value: string } | null | undefined>;
    };
  };
};

export type LockoutAfterContext = {
  path: string;
  context: { returned?: unknown };
};

// The counter an admitted request used, from the before hook to the after
// hook (the same Better Auth context object runs through both).
const admitted = new WeakMap<object, string>();

function lockoutEnabled() {
  // Read per request, unlike Better Auth's own limiter: one switch turns
  // both off for test environments.
  return isAuthRateLimitEnabled(process.env.AUTH_RATE_LIMIT_ENABLED);
}

/** The account a second-step request without a session is signing in to. */
async function challengedUser(
  ctx: LockoutBeforeContext,
): Promise<string | null> {
  const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE);
  const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  if (!identifier) return null;
  const challenge =
    await ctx.context.internalAdapter.findVerificationValue(identifier);
  return challenge?.value || null;
}

async function lockoutKeyOf(
  ctx: LockoutBeforeContext,
  hasSession: () => Promise<boolean>,
): Promise<string | null> {
  if (ctx.path === PASSWORD_SIGN_IN_PATH) {
    const email = ctx.body?.email;
    return typeof email === "string" && email.trim()
      ? passwordLockoutKey(email)
      : null;
  }
  if (SECOND_STEP_PATHS.has(ctx.path)) {
    // With a session these paths confirm a code while setting two-factor up;
    // that isn't a sign-in and Better Auth doesn't count it either.
    if (await hasSession()) return null;
    const userId = await challengedUser(ctx);
    return userId ? secondStepLockoutKey(userId) : null;
  }
  return null;
}

function lockedError(waitMs: number): APIError {
  const seconds = Math.max(1, Math.ceil(waitMs / 1000));
  const minutes = Math.ceil(seconds / 60);
  return new APIError(
    "TOO_MANY_REQUESTS",
    {
      code: SIGN_IN_LOCKED,
      message: `Too many failed attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
      retryAfter: seconds,
    },
    { "Retry-After": String(seconds) },
  );
}

/**
 * Runs in the before hook, ahead of anything that checks a password or code.
 * Counts the attempt, or throws a 429 with the wait when the account (or an
 * address nobody uses, which answers the same) must wait.
 */
export async function enforceSignInLockout(
  ctx: LockoutBeforeContext,
  hasSession: () => Promise<boolean>,
): Promise<void> {
  if (!lockoutEnabled()) return;
  const key = await lockoutKeyOf(ctx, hasSession);
  if (!key) return;
  const waitMs = await beginSignInAttempt(key);
  if (waitMs > 0) throw lockedError(waitMs);
  admitted.set(ctx.context, key);
}

/**
 * Runs in the after hook; never throws. A correct password or code clears
 * its counter, and a completed password reset clears the password counter.
 */
export async function afterSignInLockout(
  ctx: LockoutAfterContext,
): Promise<void> {
  if (!lockoutEnabled()) return;
  const returned = ctx.context.returned;
  const failed =
    returned instanceof Error ||
    (returned instanceof Response && returned.status >= 400);
  if (failed) return;

  try {
    const key = admitted.get(ctx.context);
    if (key) await clearSignInAttempts(key);

    if (PASSWORD_RESET_PATHS.has(ctx.path)) {
      const email = await passwordResetEmail(ctx.context);
      if (email) await clearSignInAttempts(passwordLockoutKey(email));
    }
  } catch (error) {
    console.error("Sign-in lockout follow-up failed", error);
  }
}
