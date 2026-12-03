import { APIError } from "better-auth/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reset = vi.hoisted(() => ({ email: null as string | null }));

vi.mock("../../../apps/api/src/redis", () => ({
  isRedisConfigured: () => false,
  getRedisPub: () => {
    throw new Error("not configured");
  },
}));
vi.mock("../../../apps/api/src/utils/account-security-hooks", () => ({
  passwordResetEmail: async () => reset.email,
}));

const { afterSignInLockout, enforceSignInLockout, SIGN_IN_LOCKED } =
  await import("../../../apps/api/src/utils/sign-in-lockout-hooks");
const { resetSignInLockoutMemory } = await import(
  "../../../apps/api/src/utils/sign-in-lockout"
);

type Before = Parameters<typeof enforceSignInLockout>[0];

const noSession = async () => false;

/** A before-hook context; `challenge` is the user a two-factor cookie names. */
function request(
  path: string,
  body: Record<string, unknown> = {},
  challenge: string | null = null,
): Before {
  return {
    path,
    body,
    getSignedCookie: async () => (challenge ? "2fa-identifier" : null),
    context: {
      secret: "secret",
      createAuthCookie: (name: string) => ({ name }),
      internalAdapter: {
        findVerificationValue: async () =>
          challenge ? { value: challenge } : null,
      },
    },
  };
}

const wrongPassword = new APIError("UNAUTHORIZED", {
  message: "Invalid email or password",
  code: "INVALID_EMAIL_OR_PASSWORD",
});

/** One request through both hooks; resolves to the lockout error, if any. */
async function attempt(
  ctx: Before,
  returned: unknown,
  hasSession = noSession,
): Promise<APIError | null> {
  try {
    await enforceSignInLockout(ctx, hasSession);
  } catch (error) {
    if (error instanceof APIError) return error;
    throw error;
  }
  await afterSignInLockout({
    path: ctx.path,
    context: Object.assign(ctx.context, { returned }),
  });
  return null;
}

const signIn = (email: string) =>
  request("/sign-in/email", { email, password: "a guess" });

beforeEach(() => {
  vi.stubEnv("AUTH_RATE_LIMIT_ENABLED", "true");
  resetSignInLockoutMemory();
  reset.email = null;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("password sign-in lockout", () => {
  it("refuses the sixth wrong password with the wait", async () => {
    for (let index = 0; index < 5; index++) {
      expect(
        await attempt(signIn("ada@example.com"), wrongPassword),
      ).toBeNull();
    }
    const refused = await attempt(signIn("ada@example.com"), wrongPassword);
    expect(refused?.statusCode).toBe(429);
    expect(refused?.body).toMatchObject({
      code: SIGN_IN_LOCKED,
      message: "Too many failed attempts. Try again in 1 minute.",
    });
    const seconds =
      (refused?.body as { retryAfter?: number } | undefined)?.retryAfter ?? 0;
    expect(seconds).toBeGreaterThan(55);
    expect(seconds).toBeLessThanOrEqual(60);
    expect(
      new Headers(refused?.headers as HeadersInit).get("Retry-After"),
    ).toBe(String(seconds));
  });

  it("counts an address by itself, however it is typed", async () => {
    for (let index = 0; index < 5; index++) {
      await attempt(signIn("Ada@Example.com"), wrongPassword);
    }
    expect(await attempt(signIn(" ada@example.com"), wrongPassword)).not.toBe(
      null,
    );
    expect(await attempt(signIn("grace@example.com"), wrongPassword)).toBe(
      null,
    );
  });

  it("refuses a correct password too while the account waits", async () => {
    for (let index = 0; index < 5; index++) {
      await attempt(signIn("ada@example.com"), wrongPassword);
    }
    const refused = await attempt(signIn("ada@example.com"), { token: "t" });
    expect(refused?.statusCode).toBe(429);
  });

  it("starts again after a correct password", async () => {
    for (let index = 0; index < 4; index++) {
      await attempt(signIn("ada@example.com"), wrongPassword);
    }
    // A session, or the two-factor redirect: either way the password was right.
    expect(
      await attempt(signIn("ada@example.com"), { twoFactorRedirect: true }),
    ).toBeNull();
    for (let index = 0; index < 5; index++) {
      expect(
        await attempt(signIn("ada@example.com"), wrongPassword),
      ).toBeNull();
    }
    expect(await attempt(signIn("ada@example.com"), wrongPassword)).not.toBe(
      null,
    );
  });

  it("keeps counting when the answer is an error response", async () => {
    const refusal = new Response(null, { status: 403 });
    for (let index = 0; index < 5; index++) {
      await attempt(signIn("ada@example.com"), refusal);
    }
    expect(await attempt(signIn("ada@example.com"), refusal)).not.toBeNull();
  });

  it("lets the wait pass and then doubles it", async () => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
    for (let index = 0; index < 5; index++) {
      await attempt(signIn("ada@example.com"), wrongPassword);
    }
    vi.advanceTimersByTime(60_000);
    expect(await attempt(signIn("ada@example.com"), wrongPassword)).toBeNull();
    const refused = await attempt(signIn("ada@example.com"), wrongPassword);
    expect(refused?.body).toMatchObject({
      message: "Too many failed attempts. Try again in 2 minutes.",
      retryAfter: 120,
    });
  });

  it("is cleared by a completed password reset", async () => {
    for (let index = 0; index < 5; index++) {
      await attempt(signIn("ada@example.com"), wrongPassword);
    }
    reset.email = "Ada@example.com";
    // A failed reset (a bad token) changes nothing.
    await afterSignInLockout({
      path: "/reset-password",
      context: { returned: new APIError("BAD_REQUEST", { message: "x" }) },
    });
    expect(await attempt(signIn("ada@example.com"), wrongPassword)).not.toBe(
      null,
    );

    for (const path of ["/reset-password", "/email-otp/reset-password"]) {
      for (let index = 0; index < 5; index++) {
        await attempt(signIn("ada@example.com"), wrongPassword);
      }
      await afterSignInLockout({
        path,
        context: { returned: { status: true } },
      });
      expect(await attempt(signIn("ada@example.com"), wrongPassword)).toBe(
        null,
      );
      resetSignInLockoutMemory();
    }
  });

  it("ignores requests without an email address", async () => {
    for (let index = 0; index < 10; index++) {
      expect(
        await attempt(request("/sign-in/email", { email: 42 }), wrongPassword),
      ).toBeNull();
      expect(
        await attempt(
          request("/sign-in/email", { email: "  " }),
          wrongPassword,
        ),
      ).toBeNull();
    }
  });
});

describe("second-step lockout", () => {
  const invalidCode = new APIError("UNAUTHORIZED", {
    message: "Invalid code",
    code: "INVALID_CODE",
  });
  const code = (path: string, user: string | null = "user-1") =>
    request(path, { code: "000000" }, user);

  it("counts wrong authenticator and recovery codes together, per account", async () => {
    for (const path of [
      "/two-factor/verify-totp",
      "/two-factor/verify-backup-code",
      "/two-factor/verify-totp",
      "/two-factor/verify-backup-code",
      "/two-factor/verify-otp",
    ]) {
      expect(await attempt(code(path), invalidCode)).toBeNull();
    }
    const refused = await attempt(code("/two-factor/verify-totp"), invalidCode);
    expect(refused?.statusCode).toBe(429);
    expect(refused?.body).toMatchObject({ code: SIGN_IN_LOCKED });
    // Another account, and this account's password counter, are untouched.
    expect(
      await attempt(code("/two-factor/verify-totp", "user-2"), invalidCode),
    ).toBeNull();
    expect(await attempt(signIn("user-1"), wrongPassword)).toBeNull();
  });

  it("starts again after a correct code", async () => {
    for (let index = 0; index < 4; index++) {
      await attempt(code("/two-factor/verify-totp"), invalidCode);
    }
    expect(
      await attempt(code("/two-factor/verify-backup-code"), { token: "t" }),
    ).toBeNull();
    for (let index = 0; index < 5; index++) {
      expect(
        await attempt(code("/two-factor/verify-totp"), invalidCode),
      ).toBeNull();
    }
  });

  it("leaves a signed-in user confirming a code alone", async () => {
    for (let index = 0; index < 10; index++) {
      expect(
        await attempt(
          code("/two-factor/verify-totp"),
          invalidCode,
          async () => true,
        ),
      ).toBeNull();
    }
    // Nothing was counted against the account's sign-in.
    for (let index = 0; index < 5; index++) {
      expect(
        await attempt(code("/two-factor/verify-totp"), invalidCode),
      ).toBeNull();
    }
  });

  it("leaves a request without a sign-in in progress to Better Auth", async () => {
    for (let index = 0; index < 10; index++) {
      expect(
        await attempt(code("/two-factor/verify-totp", null), invalidCode),
      ).toBeNull();
    }
  });
});

describe("sign-in lockout scope", () => {
  it("never counts or refuses other ways in", async () => {
    for (let index = 0; index < 5; index++) {
      await attempt(signIn("ada@example.com"), wrongPassword);
    }
    for (const path of [
      "/sign-in/magic-link",
      "/magic-link/verify",
      "/sign-in/email-otp",
      "/email-otp/send-verification-otp",
      "/sign-in/social",
      "/sign-in/oauth2",
      "/sign-in/sso",
      "/sso/saml2/sp/acs/provider",
      "/request-password-reset",
      "/reset-password",
      "/email-otp/reset-password",
      "/desktop/sign-in",
      "/desktop/token",
      "/get-session",
    ]) {
      expect(
        await attempt(
          request(path, { email: "ada@example.com" }),
          wrongPassword,
        ),
      ).toBeNull();
    }
  });

  it("is off when sign-in limits are turned off", async () => {
    vi.stubEnv("AUTH_RATE_LIMIT_ENABLED", "false");
    for (let index = 0; index < 20; index++) {
      expect(
        await attempt(signIn("ada@example.com"), wrongPassword),
      ).toBeNull();
    }
    // Nothing was counted meanwhile.
    vi.stubEnv("AUTH_RATE_LIMIT_ENABLED", "true");
    for (let index = 0; index < 5; index++) {
      expect(
        await attempt(signIn("ada@example.com"), wrongPassword),
      ).toBeNull();
    }
  });
});
