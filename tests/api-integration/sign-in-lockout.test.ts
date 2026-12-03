import { like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { resetSignInLockoutMemory } from "../../apps/api/src/utils/sign-in-lockout";
import {
  adminRequest,
  authPost,
  issuedCookies,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";
import { codeFor, enrol } from "./helpers/two-factor";

// The per-account lockout through Better Auth's real hooks: wrong passwords
// and wrong second-step codes, what clears them, and what stays open.

type App = ReturnType<typeof createApp>["app"];

const PASSWORD = "correct horse battery staple";
const ADDRESS = "locked@example.com";

let app: App;

// The lockout reads the switch on every request. Better Auth's per-IP
// limiter read it (off, from the integration setup) when the auth module
// loaded, so only the lockout is on here.
beforeAll(() => {
  process.env.AUTH_RATE_LIMIT_ENABLED = "true";
});
afterAll(() => {
  process.env.AUTH_RATE_LIMIT_ENABLED = "false";
});

beforeEach(async () => {
  await resetInstanceState();
  resetSignInLockoutMemory();
  app = createApp().app;
});

function signIn(email: string, password = "not the password") {
  return authPost(app, "/sign-in/email", { email, password });
}

async function wrongPasswords(email: string, times: number) {
  const statuses: number[] = [];
  for (let attempt = 0; attempt < times; attempt++) {
    statuses.push((await signIn(email)).status);
  }
  return statuses;
}

describe("password lockout", () => {
  it("makes an account wait after five wrong passwords, even with the right one", async () => {
    await signUpWithSession(app, ADDRESS);
    await signUpWithSession(app, "other@example.com");

    expect(await wrongPasswords(ADDRESS, 5)).toEqual([401, 401, 401, 401, 401]);

    const refused = await signIn(ADDRESS);
    expect(refused.status).toBe(429);
    const body = (await refused.json()) as {
      code: string;
      message: string;
      retryAfter: number;
    };
    expect(body.code).toBe("SIGN_IN_LOCKED");
    expect(body.message).toBe(
      "Too many failed attempts. Try again in 1 minute.",
    );
    expect(body.retryAfter).toBeGreaterThan(50);
    expect(body.retryAfter).toBeLessThanOrEqual(60);
    expect(refused.headers.get("Retry-After")).toBe(String(body.retryAfter));

    // The address counts however it is typed, and so does the right password.
    expect((await signIn("Locked@Example.com", PASSWORD)).status).toBe(429);
    // Other accounts sign in as usual.
    expect((await signIn("other@example.com", PASSWORD)).status).toBe(200);
  });

  it("answers the same for an address nobody uses", async () => {
    await signUpWithSession(app, ADDRESS);
    const known = [
      ...(await wrongPasswords(ADDRESS, 5)),
      await signIn(ADDRESS),
    ];
    const unknown = [
      ...(await wrongPasswords("nobody@example.com", 5)),
      await signIn("nobody@example.com"),
    ];

    expect(unknown.slice(0, 5)).toEqual(known.slice(0, 5));
    const [knownRefusal, unknownRefusal] = [known[5], unknown[5]] as [
      Response,
      Response,
    ];
    expect(unknownRefusal.status).toBe(429);
    expect(unknownRefusal.status).toBe(knownRefusal.status);
    const strip = (text: string) => text.replace(/"retryAfter":\d+/, "");
    expect(strip(await unknownRefusal.text())).toBe(
      strip(await knownRefusal.text()),
    );
  });

  it("starts counting again after a correct password", async () => {
    await signUpWithSession(app, ADDRESS);
    expect(await wrongPasswords(ADDRESS, 4)).toEqual([401, 401, 401, 401]);
    expect((await signIn(ADDRESS, PASSWORD)).status).toBe(200);
    expect(await wrongPasswords(ADDRESS, 4)).toEqual([401, 401, 401, 401]);
    expect((await signIn(ADDRESS, PASSWORD)).status).toBe(200);
  });

  it("keeps password reset and email links open, and a reset ends the wait", async () => {
    await signUpWithSession(app, ADDRESS);
    await wrongPasswords(ADDRESS, 5);
    expect((await signIn(ADDRESS, PASSWORD)).status).toBe(429);

    const link = await authPost(app, "/sign-in/magic-link", { email: ADDRESS });
    expect(link.status).toBe(200);

    const requested = await authPost(app, "/request-password-reset", {
      email: ADDRESS,
    });
    expect(requested.status).toBe(200);
    const [row] = await db
      .select({ identifier: schema.verificationTable.identifier })
      .from(schema.verificationTable)
      .where(like(schema.verificationTable.identifier, "reset-password:%"));
    const token = row?.identifier.slice("reset-password:".length);

    const reset = await authPost(app, "/reset-password", {
      token,
      newPassword: "a brand new passphrase",
    });
    expect(reset.status).toBe(200);
    expect((await signIn(ADDRESS, "a brand new passphrase")).status).toBe(200);
  });

  it("ends the wait when an instance admin sets a new password", async () => {
    const admin = await signUpWithSession(app, "admin@example.com");
    const member = await signUpWithSession(app, ADDRESS);
    await wrongPasswords(ADDRESS, 5);
    expect((await signIn(ADDRESS, PASSWORD)).status).toBe(429);

    const set = await adminRequest(
      app,
      "POST",
      `/users/${member.user.id}/reset-password`,
      admin.cookie,
      { password: "a brand new passphrase" },
    );
    expect(set.status, await set.clone().text()).toBe(200);
    expect((await signIn(ADDRESS, "a brand new passphrase")).status).toBe(200);
  });
});

describe("second-step lockout", () => {
  it("makes an account wait after five wrong codes, across sign-ins", async () => {
    const { cookie } = await signUpWithSession(app, ADDRESS);
    const { secret } = await enrol(app, cookie);

    const first = await signIn(ADDRESS, PASSWORD);
    expect(await first.json()).toMatchObject({ twoFactorRedirect: true });
    const challenge = issuedCookies(first);

    const statuses: number[] = [];
    for (const path of [
      "/two-factor/verify-totp",
      "/two-factor/verify-backup-code",
      "/two-factor/verify-totp",
      "/two-factor/verify-backup-code",
    ]) {
      const wrong = await authPost(
        app,
        path,
        { code: "000000" },
        { cookie: challenge },
      );
      statuses.push(wrong.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401]);

    // A fresh sign-in doesn't reset the count: the password is known here.
    const second = await signIn(ADDRESS, PASSWORD);
    expect(second.status).toBe(200);
    const challenge2 = issuedCookies(second);
    const fifth = await authPost(
      app,
      "/two-factor/verify-totp",
      { code: "000000" },
      { cookie: challenge2 },
    );
    expect(fifth.status).toBe(401);

    const refused = await authPost(
      app,
      "/two-factor/verify-totp",
      { code: codeFor(secret) },
      { cookie: challenge2 },
    );
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: "SIGN_IN_LOCKED" });
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(50);

    // The password step is counted separately and still answers.
    expect((await signIn(ADDRESS, PASSWORD)).status).toBe(200);
  });

  it("starts counting again after a correct code", async () => {
    const { cookie } = await signUpWithSession(app, ADDRESS);
    const { secret } = await enrol(app, cookie);

    for (let round = 0; round < 2; round++) {
      const challenge = issuedCookies(await signIn(ADDRESS, PASSWORD));
      for (let attempt = 0; attempt < 3; attempt++) {
        const wrong = await authPost(
          app,
          "/two-factor/verify-totp",
          { code: "000000" },
          { cookie: challenge },
        );
        expect(wrong.status).toBe(401);
      }
      const right = await authPost(
        app,
        "/two-factor/verify-totp",
        { code: codeFor(secret) },
        { cookie: challenge },
      );
      expect(right.status).toBe(200);
      expect(issuedCookies(right)).toContain("session_token");
    }
  });
});
