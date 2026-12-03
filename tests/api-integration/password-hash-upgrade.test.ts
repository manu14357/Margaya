import { and, eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAdminCli } from "../../apps/api/src/cli/admin";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import {
  adminRequest,
  authPost,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";

// How passwords are stored through every route that sets one, and that rows
// written before the change (bcrypt, cost 10) keep signing in and move to
// the current form when they do.

type App = ReturnType<typeof createApp>["app"];

const PASSWORD = "correct horse battery staple";
const ADDRESS = "stored@example.com";
const CURRENT_FORM = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/;

// bcrypt at cost 10 of PASSWORD, and of 72 times "a" followed by "X".
const LEGACY_HASH =
  "$2b$10$xBNW9TyatKIKC894tFYZd.5lHaF5Ly.1qYUM8U/D6YME682R4fGkO";
const LEGACY_LONG_HASH =
  "$2b$10$qXx9rzxnRN.adTa513NQYu5XCfIBhyXpWttbEhaZB2hBbAU27FjM2";
const LONG = "a".repeat(72);

let app: App;

beforeEach(async () => {
  await resetInstanceState();
  resetRateLimitMemory();
  app = createApp().app;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const credentialOf = (userId: string) =>
  and(
    eq(schema.accountTable.userId, userId),
    eq(schema.accountTable.providerId, "credential"),
  );

async function storedHash(userId: string) {
  const [row] = await db
    .select({ password: schema.accountTable.password })
    .from(schema.accountTable)
    .where(credentialOf(userId));
  return row?.password ?? "";
}

function storeHash(userId: string, password: string) {
  return db
    .update(schema.accountTable)
    .set({ password })
    .where(credentialOf(userId));
}

function signIn(email: string, password: string) {
  return authPost(app, "/sign-in/email", { email, password });
}

describe("a password stored by an older version", () => {
  it("signs in and is stored again in the current form", async () => {
    const { user } = await signUpWithSession(app, ADDRESS);
    const other = await signUpWithSession(app, "other@example.com");
    const otherHash = await storedHash(other.user.id);
    await storeHash(user.id, LEGACY_HASH);

    expect((await signIn(ADDRESS, "not the password")).status).toBe(401);
    expect(await storedHash(user.id)).toBe(LEGACY_HASH);

    expect((await signIn(ADDRESS, PASSWORD)).status).toBe(200);
    const upgraded = await storedHash(user.id);
    expect(upgraded).toMatch(CURRENT_FORM);

    // It keeps working, isn't rewritten again, and nobody else's row moved.
    expect((await signIn(ADDRESS, PASSWORD)).status).toBe(200);
    expect((await signIn(ADDRESS, "not the password")).status).toBe(401);
    expect(await storedHash(user.id)).toBe(upgraded);
    expect(await storedHash(other.user.id)).toBe(otherHash);
  });

  it("counts every byte of a long password once it has moved over", async () => {
    const { user } = await signUpWithSession(app, ADDRESS);
    await storeHash(user.id, LEGACY_LONG_HASH);

    // bcrypt only saw the first 72 bytes, so before the move both endings pass.
    expect((await signIn(ADDRESS, `${LONG}X`)).status).toBe(200);
    expect(await storedHash(user.id)).toMatch(CURRENT_FORM);
    expect((await signIn(ADDRESS, `${LONG}Y`)).status).toBe(401);
    expect((await signIn(ADDRESS, `${LONG}X`)).status).toBe(200);
  });

  it("moves over when an instance admin confirms their password", async () => {
    const admin = await signUpWithSession(app, "admin@example.com");
    await storeHash(admin.user.id, LEGACY_HASH);

    const confirmed = await adminRequest(app, "POST", "/reauth", admin.cookie, {
      password: PASSWORD,
    });
    expect(confirmed.status, await confirmed.clone().text()).toBe(200);
    expect(await storedHash(admin.user.id)).toMatch(CURRENT_FORM);
  });
});

describe("every way of setting a password", () => {
  it("stores the current form", async () => {
    const admin = await signUpWithSession(app, "admin@example.com");
    const member = await signUpWithSession(app, ADDRESS);
    // Sign-up.
    expect(await storedHash(member.user.id)).toMatch(CURRENT_FORM);
    const atSignUp = await storedHash(member.user.id);

    // Change password.
    const changed = await authPost(
      app,
      "/change-password",
      { currentPassword: PASSWORD, newPassword: "a brand new passphrase" },
      { cookie: member.cookie },
    );
    expect(changed.status).toBe(200);
    const afterChange = await storedHash(member.user.id);
    expect(afterChange).toMatch(CURRENT_FORM);
    expect(afterChange).not.toBe(atSignUp);

    // Reset by email link.
    await authPost(app, "/request-password-reset", { email: ADDRESS });
    const [row] = await db
      .select({ identifier: schema.verificationTable.identifier })
      .from(schema.verificationTable)
      .where(like(schema.verificationTable.identifier, "reset-password:%"));
    const reset = await authPost(app, "/reset-password", {
      token: row?.identifier.slice("reset-password:".length),
      newPassword: "another new passphrase",
    });
    expect(reset.status).toBe(200);
    const afterReset = await storedHash(member.user.id);
    expect(afterReset).toMatch(CURRENT_FORM);
    expect(afterReset).not.toBe(afterChange);

    // An instance admin sets one.
    const set = await adminRequest(
      app,
      "POST",
      `/users/${member.user.id}/reset-password`,
      admin.cookie,
      { password: "set by the administrator" },
    );
    expect(set.status, await set.clone().text()).toBe(200);
    expect(await storedHash(member.user.id)).toMatch(CURRENT_FORM);
    expect((await signIn(ADDRESS, "set by the administrator")).status).toBe(
      200,
    );

    // The recovery CLI.
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("MARGAYA_NEW_PASSWORD", "a recovered long passphrase");
    expect(await runAdminCli(["reset-password", ADDRESS])).toBe(0);
    expect(await storedHash(member.user.id)).toMatch(CURRENT_FORM);
    expect((await signIn(ADDRESS, "a recovered long passphrase")).status).toBe(
      200,
    );
  });

  it("stores the current form for a user an admin creates", async () => {
    const admin = await signUpWithSession(app, "admin@example.com");
    const created = await authPost(
      app,
      "/admin/create-user",
      {
        email: "created@example.com",
        name: "Created",
        password: "made by the administrator",
      },
      { cookie: admin.cookie },
    );
    expect(created.status, await created.clone().text()).toBe(200);
    const body = (await created.json()) as { user: { id: string } };
    expect(await storedHash(body.user.id)).toMatch(CURRENT_FORM);
    expect(
      (await signIn("created@example.com", "made by the administrator")).status,
    ).toBe(200);
  });
});
