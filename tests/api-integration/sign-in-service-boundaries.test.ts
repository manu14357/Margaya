import { randomUUID } from "node:crypto";
import * as email from "@margaya/email";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  accountTable,
  instanceAuditLogTable,
  passkeyTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { createApiKey } from "./helpers/api-keys";
import {
  authPost,
  issuedCookies,
  resetInstanceState,
  signUpWithSession,
  unlockSignUpSettings,
} from "./helpers/instance-admin";
import { codeFor, enrol, secretOf, withCookies } from "./helpers/two-factor";

// The /api/auth/* routes the sign-in service answers by itself, with real
// sessions: nobody signed out gets in, nobody reaches another person's
// session, linked account, passkey or key, and the admin routes are the
// instance admin's.

type App = ReturnType<typeof createApp>["app"];
type Signed = Awaited<ReturnType<typeof signUpWithSession>>;
// biome-ignore lint/suspicious/noExplicitAny: an answer read as plain JSON
type Json = Record<string, any>;

const PASSWORD = "correct horse battery staple";

let app: App;
/** The first account: the instance admin. */
let admin: Signed;
let ana: Signed;
let bo: Signed;

beforeEach(async () => {
  await resetInstanceState();
  resetRateLimitMemory();
  app = createApp().app;
  admin = await signUpWithSession(app, "admin@example.com");
  ana = await signUpWithSession(app, "ana@example.com");
  bo = await signUpWithSession(app, "bo@example.com");
});

async function answer(response: Response | Promise<Response>) {
  const res = await response;
  const text = await res.text();
  let json: Json = {};
  try {
    json = JSON.parse(text) ?? {};
  } catch {
    // Not JSON.
  }
  return { status: res.status, text, json, headers: res.headers };
}

const post = (path: string, body: unknown, cookie?: string) =>
  answer(authPost(app, path, body, cookie ? { cookie } : {}));
const get = (path: string, cookie?: string) =>
  answer(
    app.request(`/api/auth${path}`, { headers: cookie ? { cookie } : {} }),
  );

const signIn = (address: string, password = PASSWORD) =>
  authPost(app, "/sign-in/email", { email: address, password });

const sessionsOf = (userId: string) =>
  db
    .select()
    .from(schema.sessionTable)
    .where(eq(schema.sessionTable.userId, userId));

/** Who a cookie signs in, as the app sees it. */
const whoIs = async (cookie: string) =>
  ((await get("/get-session", cookie)).json.user?.id as string) ?? null;

const accountsOf = (userId: string) =>
  db.select().from(accountTable).where(eq(accountTable.userId, userId));

async function linkGithub(userId: string) {
  const accountId = `gh-${userId}`;
  await db.insert(accountTable).values({
    id: randomUUID(),
    accountId,
    providerId: "github",
    userId,
    accessToken: `token-of-${userId}`,
    refreshToken: `refresh-of-${userId}`,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return accountId;
}

describe("signed out", () => {
  it("gets nothing from the routes about a person's own account", async () => {
    const [session] = await sessionsOf(ana.user.id);
    const refused: [string, unknown?][] = [
      ["/delete-anonymous-user", {}],
      ["/device/deny", { userCode: "ABCDEFGH" }],
      ["/update-session", { activeOrganizationId: "x" }],
      ["/revoke-session", { token: session?.token }],
      ["/unlink-account", { providerId: "credential" }],
      ["/refresh-token", { providerId: "github", userId: ana.user.id }],
      ["/get-access-token", { providerId: "github", userId: ana.user.id }],
      ["/two-factor/get-totp-uri", { password: PASSWORD }],
      ["/two-factor/generate-backup-codes", { password: PASSWORD }],
      ["/passkey/update-passkey", { id: "x", name: "Mine" }],
      ["/admin/list-user-sessions", { userId: ana.user.id }],
      ["/admin/unban-user", { userId: ana.user.id }],
      ["/admin/stop-impersonating", {}],
      ["/admin/revoke-user-session", { sessionToken: session?.token }],
      [
        "/admin/set-user-password",
        { userId: ana.user.id, newPassword: "a brand new passphrase" },
      ],
    ];
    for (const [path, body] of refused) {
      const res = await post(path, body);
      expect(res.status, `${path}: ${res.text}`).toBe(401);
    }
    for (const path of [
      "/list-accounts",
      `/account-info?userId=${ana.user.id}`,
      `/admin/get-user?id=${ana.user.id}`,
    ]) {
      expect((await get(path)).status, path).toBe(401);
    }
    expect(await sessionsOf(ana.user.id)).toHaveLength(1);
    expect((await signIn("ana@example.com")).status).toBe(200);
  });
});

describe("a person's own sessions", () => {
  it("ends one of theirs by its token, and never someone else's", async () => {
    const other = issuedCookies(await signIn("ana@example.com"));
    const here = await whoIs(ana.cookie);
    expect(here).toBe(ana.user.id);
    const current = (await get("/get-session", ana.cookie)).json.session.token;
    const token = (await sessionsOf(ana.user.id)).find(
      (session) => session.token !== current,
    )?.token;

    // The answer doesn't say whether the token is anyone's.
    expect((await post("/revoke-session", { token }, bo.cookie)).json).toEqual({
      status: true,
    });
    expect(await whoIs(other)).toBe(ana.user.id);

    expect((await post("/revoke-session", { token }, ana.cookie)).status).toBe(
      200,
    );
    expect(await whoIs(other)).toBeNull();
    expect(await whoIs(ana.cookie)).toBe(ana.user.id);
  });

  it("takes no field that would say more than who signed in", async () => {
    const workspaceId = `workspace-${randomUUID()}`;
    await db.insert(schema.workspaceTable).values({
      id: workspaceId,
      name: "Theirs",
      slug: workspaceId,
      createdAt: new Date(),
    });
    for (const body of [
      { activeOrganizationId: workspaceId },
      { impersonatedBy: admin.user.id },
      { userId: admin.user.id },
      { expiresAt: "2099-01-01T00:00:00.000Z" },
      {},
    ]) {
      const res = await post("/update-session", body, ana.cookie);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const [session] = await sessionsOf(ana.user.id);
    expect(session).toMatchObject({
      userId: ana.user.id,
      activeOrganizationId: null,
      impersonatedBy: null,
    });
    expect(session?.expiresAt.getFullYear()).toBeLessThan(2099);
  });

  it("deletes a guest's account, and only a guest's", async () => {
    unlockSignUpSettings();
    const guest = await authPost(app, "/sign-in/anonymous", {});
    const cookie = issuedCookies(guest);
    const guestId = await whoIs(cookie);
    expect(guestId).toBeTruthy();
    expect((await post("/delete-anonymous-user", {}, ana.cookie)).status).toBe(
      403,
    );
    expect(await whoIs(ana.cookie)).toBe(ana.user.id);

    const gone = await post("/delete-anonymous-user", {}, cookie);
    expect(gone.json).toEqual({ success: true });
    expect(await whoIs(cookie)).toBeNull();
    const left = await db
      .select()
      .from(schema.userTable)
      .where(eq(schema.userTable.id, guestId ?? ""));
    expect(left).toEqual([]);
  });
});

describe("a device that asks to be let in", () => {
  it("is denied by the person who opened its code, for good", async () => {
    const asked = await post("/device/code", { client_id: "margaya-cli" });
    const userCode = asked.json.user_code as string;
    const deny = (cookie: string, code = userCode) =>
      post("/device/deny", { userCode: code }, cookie);
    expect((await deny(ana.cookie, "NOSUCHCO")).status).toBe(400);
    // Nobody opened it yet.
    expect((await deny(ana.cookie)).status).toBe(400);
    expect(
      (await get(`/device?user_code=${userCode}`, ana.cookie)).status,
    ).toBe(200);
    expect((await deny(bo.cookie)).status).toBe(403);
    expect((await deny(ana.cookie)).json).toEqual({ success: true });

    const token = await post("/device/token", {
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: asked.json.device_code,
      client_id: "margaya-cli",
    });
    expect(token.status).toBe(400);
    expect(token.json.error).toBe("access_denied");
    const approve = await post("/device/approve", { userCode }, ana.cookie);
    expect(approve.status).toBe(400);
  });
});

describe("linked accounts", () => {
  it("lists a person's own without secrets, and unlinks all but the last", async () => {
    const githubId = await linkGithub(ana.user.id);
    const mine = await get("/list-accounts", ana.cookie);
    expect(mine.status).toBe(200);
    expect(
      (mine.json as Json[]).map((account) => account.providerId).sort(),
    ).toEqual(["credential", "github"]);
    expect(mine.text).not.toContain(`token-of-${ana.user.id}`);
    expect(mine.text).not.toContain(`refresh-of-${ana.user.id}`);
    expect(mine.text).not.toMatch(/argon2|"password"/);
    const others = await get("/list-accounts", bo.cookie);
    expect(
      (others.json as Json[]).map((account) => account.providerId),
    ).toEqual(["credential"]);

    const unlink = (cookie: string, body: Json) =>
      post("/unlink-account", body, cookie);
    const github = { providerId: "github", accountId: githubId };
    await linkGithub(bo.user.id);
    expect((await unlink(bo.cookie, github)).status).toBe(400);
    expect(await accountsOf(ana.user.id)).toHaveLength(2);
    expect((await unlink(ana.cookie, github)).json).toEqual({ status: true });
    expect(
      (await accountsOf(ana.user.id)).map((account) => account.providerId),
    ).toEqual(["credential"]);
    expect(
      (await unlink(ana.cookie, { providerId: "credential" })).status,
    ).toBe(400);
    expect(await accountsOf(ana.user.id)).toHaveLength(1);
  });

  it("gives no provider token to a person without that account", async () => {
    // Someone else has one: naming them or their account changes nothing.
    const accountId = await linkGithub(bo.user.id);
    for (const body of [
      { providerId: "github" },
      { providerId: "github", accountId },
      { providerId: "github", accountId, userId: bo.user.id },
      { providerId: "nope" },
    ]) {
      for (const path of ["/get-access-token", "/refresh-token"]) {
        const res = await post(path, body, ana.cookie);
        expect(res.status, `${path} ${JSON.stringify(body)}`).toBe(400);
        expect(res.text).not.toContain("-of-");
      }
    }
    for (const query of [
      "",
      `?providerId=github&accountId=${accountId}`,
      `?accountId=${accountId}&userId=${bo.user.id}`,
    ]) {
      const res = await get(`/account-info${query}`, ana.cookie);
      expect(res.status, query).toBe(400);
    }
    const [stored] = (await accountsOf(bo.user.id)).filter(
      (account) => account.providerId === "github",
    );
    expect(stored?.accessToken).toBe(`token-of-${bo.user.id}`);
    // Its owner gets it.
    const own = await post(
      "/get-access-token",
      { providerId: "github" },
      bo.cookie,
    );
    expect(own.json.accessToken).toBe(`token-of-${bo.user.id}`);
  });
});

describe("email codes and links", () => {
  it("checks a code without using it, and gives up after three wrong ones", async () => {
    const send = vi.spyOn(email, "sendOtpEmail");
    const address = "ana@example.com";
    const type = "email-verification";
    await post(
      "/email-otp/send-verification-otp",
      { email: address, type },
      ana.cookie,
    );
    const otp = /\d{6}/.exec(JSON.stringify(send.mock.calls[0]))?.[0] ?? "";
    expect(otp).toHaveLength(6);
    const check = (code: string, to = address) =>
      post("/email-otp/check-verification-otp", { email: to, type, otp: code });
    const wrong = otp === "000000" ? "111111" : "000000";
    expect((await check(otp, "bo@example.com")).status).toBe(400);
    expect((await check(otp)).json).toEqual({ success: true });
    expect((await check(otp)).status).toBe(200);
    const [row] = await db
      .select({ verified: schema.userTable.emailVerified })
      .from(schema.userTable)
      .where(eq(schema.userTable.id, ana.user.id));
    expect(row?.verified).toBe(false);
    for (let tries = 0; tries < 3; tries++) {
      expect((await check(wrong)).status).toBe(400);
    }
    expect((await check(otp)).status).toBe(403);
    expect((await check(otp)).status).toBe(400);
  });

  it("mails no verification links: an address is verified by code", async () => {
    const mails = [
      vi.spyOn(email, "sendMagicLinkEmail"),
      vi.spyOn(email, "sendOtpEmail"),
    ];
    for (const cookie of [undefined, ana.cookie, bo.cookie]) {
      const res = await post(
        "/send-verification-email",
        { email: "ana@example.com" },
        cookie,
      );
      expect(res.status).toBe(400);
      expect(res.json.code).toBe("VERIFICATION_EMAIL_NOT_ENABLED");
    }
    for (const mail of mails) expect(mail).not.toHaveBeenCalled();
  });
});

describe("the second step", () => {
  it("shows the authenticator address and new recovery codes for the password only", async () => {
    const before = await post(
      "/two-factor/get-totp-uri",
      { password: PASSWORD },
      ana.cookie,
    );
    expect(before.status).toBe(400);
    const { cookie, secret } = await enrol(app, ana.cookie);
    const uri = (password: string) =>
      post("/two-factor/get-totp-uri", { password }, cookie);
    expect((await uri("not my password at all")).status).toBe(400);
    const shown = await uri(PASSWORD);
    expect(shown.status, shown.text).toBe(200);
    expect(secretOf(shown.json.totpURI)).toBe(secret);

    const codes = (password: string, as = cookie) =>
      post("/two-factor/generate-backup-codes", { password }, as);
    expect((await codes("not my password at all")).status).toBe(400);
    expect((await codes(PASSWORD, bo.cookie)).status).toBe(400);
    const old = (await codes(PASSWORD)).json.backupCodes as string[];
    const fresh = (await codes(PASSWORD)).json.backupCodes as string[];
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toEqual(expect.arrayContaining(old));

    // Only the newest set signs in.
    const use = async (code: string | undefined) => {
      const challenge = issuedCookies(await signIn("ana@example.com"));
      return (await post("/two-factor/verify-backup-code", { code }, challenge))
        .status;
    };
    expect(await use(old[0])).toBeGreaterThanOrEqual(400);
    expect(await use(fresh[0])).toBe(200);
  });

  it("sends no second-step code by email", async () => {
    const { secret } = await enrol(app, ana.cookie);
    const send = vi.spyOn(email, "sendOtpEmail");
    const challenge = issuedCookies(await signIn("ana@example.com"));
    for (const cookie of [undefined, challenge]) {
      const res = await post("/two-factor/send-otp", {}, cookie);
      expect(res.status).toBe(400);
      expect(res.json.code).toBe("OTP_NOT_CONFIGURED");
    }
    expect(send).not.toHaveBeenCalled();
    // So no code can be right either, with or without the first step done.
    for (const [cookie, status] of [
      [undefined, 401],
      [challenge, 400],
    ] as const) {
      const res = await post(
        "/two-factor/verify-otp",
        { code: "123456" },
        cookie,
      );
      expect(res.status, res.text).toBe(status);
      expect(res.headers.getSetCookie().join()).not.toContain("session_token=");
    }
    // The authenticator still finishes that sign-in.
    const done = await authPost(
      app,
      "/two-factor/verify-totp",
      { code: codeFor(secret) },
      { cookie: challenge },
    );
    expect(done.status).toBe(200);
    expect(await whoIs(withCookies(challenge, done))).toBe(ana.user.id);
  });
});

describe("passkeys and keys", () => {
  it("are renamed and removed by the person they belong to", async () => {
    const [mine] = await db
      .insert(passkeyTable)
      .values({
        userId: ana.user.id,
        name: "Laptop",
        publicKey: "AAAA",
        credentialID: "credential-of-ana",
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
      })
      .returning();
    const id = mine?.id ?? "";
    const rename = (body: Json, cookie: string) =>
      post("/passkey/update-passkey", body, cookie);
    const nameOf = async () =>
      (await db.select().from(passkeyTable).where(eq(passkeyTable.id, id)))[0]
        ?.name;
    for (const cookie of [bo.cookie, admin.cookie]) {
      expect((await rename({ id, name: "Mine now" }, cookie)).status).toBe(401);
    }
    expect((await rename({ id: "nope", name: "x" }, ana.cookie)).status).toBe(
      404,
    );
    expect((await rename({ id, name: "  " }, ana.cookie)).status).toBe(400);
    expect(await nameOf()).toBe("Laptop");
    const renamed = await rename({ id, name: "Phone" }, ana.cookie);
    expect(renamed.json.passkey).toMatchObject({ id, name: "Phone" });
    expect(await nameOf()).toBe("Phone");

    // A key isn't the person, and nobody deletes another's key.
    const key = await createApiKey(ana.user);
    const withKey = await answer(
      authPost(app, "/passkey/update-passkey", { id, name: "x" }, key.headers),
    );
    expect(withKey.status).toBe(403);
    expect(await nameOf()).toBe("Phone");
    const remove = await post("/api-key/delete", { keyId: key.id }, bo.cookie);
    expect(remove.status).toBeGreaterThanOrEqual(400);
    expect(
      await db
        .select()
        .from(schema.apikeyTable)
        .where(eq(schema.apikeyTable.id, key.id)),
    ).toHaveLength(1);
  });

  it("sign nobody in with an unknown passkey or a made-up answer", async () => {
    await db.insert(passkeyTable).values({
      userId: ana.user.id,
      name: "Laptop",
      publicKey: "AAAA",
      credentialID: "credential-of-ana",
      counter: 0,
      deviceType: "singleDevice",
      backedUp: false,
    });
    const before = await sessionsOf(ana.user.id);
    const verify = async (id: string, asked = true) => {
      const options = await get("/passkey/generate-authenticate-options");
      expect(options.status, options.text).toBe(200);
      const cookie = options.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ");
      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: "webauthn.get",
          challenge: options.json.challenge,
          origin: "http://localhost:5173",
        }),
      ).toString("base64url");
      return post(
        "/passkey/verify-authentication",
        {
          response: {
            id,
            rawId: id,
            type: "public-key",
            clientExtensionResults: {},
            response: {
              clientDataJSON,
              authenticatorData: Buffer.alloc(37).toString("base64url"),
              signature: Buffer.alloc(64).toString("base64url"),
            },
          },
        },
        asked ? cookie : undefined,
      );
    };
    for (const [id, asked, status] of [
      ["credential-of-ana", false, 400],
      ["credential-of-nobody", true, 401],
      ["credential-of-ana", true, 400],
    ] as const) {
      const res = await verify(id, asked);
      expect(res.status, res.text).toBe(status);
      expect(res.headers.getSetCookie().join()).not.toContain("session_token=");
    }
    expect(await sessionsOf(ana.user.id)).toHaveLength(before.length);
  });
});

describe("the instance admin's routes", () => {
  const audited = async (action: string) =>
    (
      await db
        .select()
        .from(instanceAuditLogTable)
        .where(
          and(
            eq(instanceAuditLogTable.action, action),
            eq(instanceAuditLogTable.actorUserId, admin.user.id),
          ),
        )
    ).length;

  it("refuse everyone else, about others and about themselves", async () => {
    const [session] = await sessionsOf(bo.user.id);
    await db
      .update(schema.userTable)
      .set({ banned: true, banReason: "Spam" })
      .where(eq(schema.userTable.id, bo.user.id));
    const userId = bo.user.id;
    const newPassword = "a brand new passphrase";
    for (const [path, body] of [
      ["/admin/list-user-sessions", { userId }],
      ["/admin/list-user-sessions", { userId: ana.user.id }],
      ["/admin/unban-user", { userId }],
      ["/admin/revoke-user-session", { sessionToken: session?.token }],
      ["/admin/set-user-password", { userId, newPassword }],
      ["/admin/set-user-password", { userId: ana.user.id, newPassword }],
    ] as const) {
      const res = await post(path, body, ana.cookie);
      expect(res.status, `${path}: ${res.text}`).toBe(403);
    }
    expect((await get(`/admin/get-user?id=${userId}`, ana.cookie)).status).toBe(
      403,
    );
    // Nobody is being stood in for.
    expect(
      (await post("/admin/stop-impersonating", {}, ana.cookie)).status,
    ).toBeGreaterThanOrEqual(400);
    expect(await whoIs(ana.cookie)).toBe(ana.user.id);

    expect(await sessionsOf(userId)).toHaveLength(1);
    const [row] = await db
      .select()
      .from(schema.userTable)
      .where(eq(schema.userTable.id, userId));
    expect(row?.banned).toBe(true);
    // The admin's own key is refused as well.
    const key = await createApiKey(admin.user);
    const withKey = await answer(
      authPost(app, "/admin/unban-user", { userId }, key.headers),
    );
    expect([401, 403]).toContain(withKey.status);
  });

  it("read an account and its sessions, end one, and set a password", async () => {
    const shown = await get(`/admin/get-user?id=${ana.user.id}`, admin.cookie);
    expect(shown.json).toMatchObject({
      id: ana.user.id,
      email: "ana@example.com",
    });
    expect(shown.text).not.toMatch(/argon2|"password"/);
    expect((await get("/admin/get-user?id=nope", admin.cookie)).status).toBe(
      404,
    );

    const other = issuedCookies(await signIn("ana@example.com"));
    const userId = ana.user.id;
    const listed = await post(
      "/admin/list-user-sessions",
      { userId },
      admin.cookie,
    );
    expect(listed.json.sessions).toHaveLength(2);
    const current = (await get("/get-session", ana.cookie)).json.session.token;
    const [target] = (listed.json.sessions as Json[]).filter(
      (session) => session.token !== current,
    );
    const ended = await post(
      "/admin/revoke-user-session",
      { sessionToken: target?.token },
      admin.cookie,
    );
    expect(ended.status, ended.text).toBe(200);
    expect(await whoIs(other)).toBeNull();
    expect(await whoIs(ana.cookie)).toBe(ana.user.id);
    expect(await audited("user.sessions_revoked")).toBe(1);

    const setPassword = (newPassword: string) =>
      post("/admin/set-user-password", { userId, newPassword }, admin.cookie);
    expect((await setPassword("short")).status).toBe(400);
    expect((await signIn("ana@example.com")).status).toBe(200);
    expect((await setPassword("a brand new passphrase")).status).toBe(200);
    expect((await signIn("ana@example.com")).status).toBe(401);
    expect(
      (await signIn("ana@example.com", "a brand new passphrase")).status,
    ).toBe(200);
    expect(await audited("user.password_set")).toBe(1);
    const trail = JSON.stringify(await db.select().from(instanceAuditLogTable));
    expect(trail).not.toContain("brand new");
    expect(trail).not.toContain(target?.token);

    // Changes ask for a sign-in that isn't old.
    await db
      .update(schema.sessionTable)
      .set({ createdAt: new Date(Date.now() - 26 * 60 * 60_000) })
      .where(eq(schema.sessionTable.userId, admin.user.id));
    expect((await setPassword("yet another passphrase")).status).toBe(403);
  });

  it("let a banned account back in, and come back from standing in for one", async () => {
    const userId = bo.user.id;
    await post("/admin/ban-user", { userId, banReason: "Spam" }, admin.cookie);
    expect((await signIn("bo@example.com")).status).toBe(403);
    const unbanned = await post("/admin/unban-user", { userId }, admin.cookie);
    expect(unbanned.json.user).toMatchObject({ id: userId, banned: false });
    expect((await signIn("bo@example.com")).status).toBe(200);
    expect(await audited("user.unbanned")).toBe(1);
    expect(
      (await post("/admin/unban-user", { userId: "nope" }, admin.cookie))
        .status,
    ).toBe(404);

    const started = await authPost(
      app,
      "/admin/impersonate-user",
      { userId },
      { cookie: admin.cookie },
    );
    expect(started.status, await started.clone().text()).toBe(200);
    const asBo = withCookies(admin.cookie, started);
    expect(await whoIs(asBo)).toBe(userId);
    const stoodIn = (await get("/get-session", asBo)).json.session;
    expect(stoodIn.impersonatedBy).toBe(admin.user.id);
    // Standing in for someone gives none of the admin's rights.
    expect((await post("/admin/unban-user", { userId }, asBo)).status).toBe(
      403,
    );

    const stopped = await authPost(
      app,
      "/admin/stop-impersonating",
      {},
      { cookie: asBo },
    );
    expect(stopped.status, await stopped.clone().text()).toBe(200);
    expect(await whoIs(withCookies(asBo, stopped))).toBe(admin.user.id);
    expect(await whoIs(asBo)).toBeNull();
    expect(
      (await sessionsOf(userId)).some(({ token }) => token === stoodIn.token),
    ).toBe(false);
  });
});
