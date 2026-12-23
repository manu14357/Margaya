import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { instanceAuditLogTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { runInstanceAuditRetention } from "../../apps/api/src/instance-admin/audit-retention";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { createApiKey } from "./helpers/api-keys";
import { createWorkspaceMember } from "./helpers/fixtures";
import {
  adminRequest,
  authPost,
  issuedCookies,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";
import { expectRunning, expectStopped, startTimer } from "./helpers/timers";
import { codeFor, enrol } from "./helpers/two-factor";

// 4.12: instance user management, behind the recent sign-in and recorded in
// the instance audit trail; plus the instance audit retention job.

type App = ReturnType<typeof createApp>["app"];

const PASSWORD = "correct horse battery staple";

let app: App;
let admin: Awaited<ReturnType<typeof signUpWithSession>>;
let member: Awaited<ReturnType<typeof signUpWithSession>>;

beforeEach(async () => {
  await resetInstanceState();
  resetRateLimitMemory();
  app = createApp().app;
  admin = await signUpWithSession(app, "admin@example.com");
  member = await signUpWithSession(app, "member@example.com");
});

afterEach(() => vi.unstubAllEnvs());

async function json<T>(response: Response): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as T;
}

async function auditActions() {
  const rows = await db
    .select({ action: instanceAuditLogTable.action })
    .from(instanceAuditLogTable);
  return rows.map((row) => row.action);
}

/** Ages every session of the admin past the recent sign-in window. */
async function makeAdminSessionStale() {
  await db
    .update(schema.sessionTable)
    .set({ createdAt: new Date(Date.now() - 60 * 60 * 1000) })
    .where(eq(schema.sessionTable.userId, admin.user.id));
}

describe("listing users", () => {
  it("lists and searches accounts with their workspaces", async () => {
    const { workspace } = await createWorkspaceMember();
    await db.insert(schema.workspaceUserTable).values({
      workspaceId: workspace.id,
      userId: member.user.id,
      role: "admin",
      joinedAt: new Date(),
    });

    const page = await json<{
      items: {
        id: string;
        email: string;
        isAdmin: boolean;
        workspaceCount: number;
      }[];
    }>(await adminRequest(app, "GET", "/users?search=member", admin.cookie));
    expect(page.items).toEqual([
      expect.objectContaining({
        email: "member@example.com",
        isAdmin: false,
        workspaceCount: 1,
      }),
    ]);

    const admins = await json<{ items: { email: string }[] }>(
      await adminRequest(app, "GET", "/users?status=admins", admin.cookie),
    );
    expect(admins.items.map((item) => item.email)).toEqual([
      "admin@example.com",
    ]);

    const detail = await json<{
      workspaces: { id: string; role: string }[];
      activeSessions: number;
      hasPassword: boolean;
    }>(
      await adminRequest(app, "GET", `/users/${member.user.id}`, admin.cookie),
    );
    expect(detail.workspaces).toEqual([
      expect.objectContaining({ id: workspace.id, role: "admin" }),
    ]);
    expect(detail.activeSessions).toBe(1);
    expect(detail.hasPassword).toBe(true);
  });

  it("is for instance admins only", async () => {
    const response = await adminRequest(app, "GET", "/users", member.cookie);
    expect(response.status).toBe(403);
  });
});

describe("account actions", () => {
  it("need a recent sign-in", async () => {
    await makeAdminSessionStale();
    const response = await adminRequest(
      app,
      "POST",
      `/users/${member.user.id}/ban`,
      admin.cookie,
      {},
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "REAUTH_REQUIRED" });

    // Confirming the password opens the window again.
    await json(
      await adminRequest(app, "POST", "/reauth", admin.cookie, {
        password: PASSWORD,
      }),
    );
    await json(
      await adminRequest(
        app,
        "POST",
        `/users/${member.user.id}/ban`,
        admin.cookie,
        {},
      ),
    );
  });

  it("stops a running timer on a ban, by either endpoint, and on removal", async () => {
    const { workspace } = await createWorkspaceMember();
    const other = await signUpWithSession(app, "other@example.com");
    const gone = await signUpWithSession(app, "gone@example.com");
    const timers = {
      admin: await startTimer(workspace.id, admin.user.id),
      member: await startTimer(workspace.id, member.user.id),
      other: await startTimer(workspace.id, other.user.id),
      gone: await startTimer(workspace.id, gone.user.id),
    };

    await json(
      await adminRequest(
        app,
        "POST",
        `/users/${member.user.id}/ban`,
        admin.cookie,
        {},
      ),
    );
    expect(await expectStopped(timers.member)).toBe(member.user.id);

    for (const [path, userId] of [
      ["/admin/ban-user", other.user.id],
      ["/admin/remove-user", gone.user.id],
    ] as const) {
      const response = await authPost(
        app,
        path,
        { userId },
        { cookie: admin.cookie },
      );
      expect(response.status, await response.clone().text()).toBe(200);
    }
    expect(await expectStopped(timers.other)).toBe(other.user.id);
    expect(await expectStopped(timers.gone)).toBeNull();
    await expectRunning(timers.admin);
  });

  const removeUser = (userId: string, cookie = admin.cookie) =>
    authPost(app, "/admin/remove-user", { userId }, { cookie });

  const join = (workspaceId: string, userId: string, role: string) =>
    db.insert(schema.workspaceUserTable).values({
      workspaceId,
      userId,
      role,
      joinedAt: new Date(),
    });

  it("refuses to remove the only owner of a workspace, and names it", async () => {
    const shared = await createWorkspaceMember({ workspaceName: "Plant" });
    const alone = await createWorkspaceMember({ workspaceName: "Notes" });
    const leaving = await createWorkspaceMember({ workspaceName: "Old" });
    // The member takes over all three; someone else stays only in Plant.
    for (const { workspace, user } of [shared, alone, leaving]) {
      await db
        .delete(schema.workspaceUserTable)
        .where(eq(schema.workspaceUserTable.workspaceId, workspace.id));
      await join(workspace.id, member.user.id, "owner");
      if (workspace.id === shared.workspace.id) {
        await join(workspace.id, user.id, "admin");
      }
    }
    // Waiting for its deletion: it needs no new owner.
    await db
      .update(schema.workspaceTable)
      .set({ deletionScheduledAt: new Date(), deletionDueAt: new Date() })
      .where(eq(schema.workspaceTable.id, leaving.workspace.id));

    const refused = await removeUser(member.user.id);
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain(
      'only active owner of \\"Notes\\" and \\"Plant\\"',
    );
    const stillThere = await db
      .select()
      .from(schema.userTable)
      .where(eq(schema.userTable.id, member.user.id));
    expect(stillThere).toHaveLength(1);

    // Someone who is not an admin learns no names.
    const outsider = await signUpWithSession(app, "outsider@example.com");
    const probe = await removeUser(member.user.id, outsider.cookie);
    expect(probe.status).toBe(403);
    expect(await probe.text()).not.toContain("Plant");

    await join(shared.workspace.id, admin.user.id, "owner");
    await db
      .delete(schema.workspaceTable)
      .where(eq(schema.workspaceTable.id, alone.workspace.id));
    const removed = await removeUser(member.user.id);
    expect(removed.status, await removed.clone().text()).toBe(200);
  });

  it("says which workspaces a ban leaves without an owner", async () => {
    const plant = await createWorkspaceMember({
      workspaceName: "Plant",
      role: "owner",
    });
    const other = await createWorkspaceMember({
      workspaceName: "Other",
      role: "owner",
    });
    await join(plant.workspace.id, member.user.id, "member");
    await join(other.workspace.id, plant.user.id, "owner");
    const detail = await json<{
      workspaces: { name: string; onlyOwner: boolean }[];
    }>(await adminRequest(app, "GET", `/users/${plant.user.id}`, admin.cookie));
    expect(
      detail.workspaces.map(({ name, onlyOwner }) => [name, onlyOwner]),
    ).toEqual([
      ["Other", false],
      ["Plant", true],
    ]);

    const left = async () => {
      const rows = await db
        .select({ metadata: instanceAuditLogTable.metadata })
        .from(instanceAuditLogTable)
        .where(eq(instanceAuditLogTable.action, "user.banned"));
      return rows.map(
        ({ metadata }) =>
          (metadata as { withoutOwner?: string[] } | null)?.withoutOwner,
      );
    };
    await json(
      await adminRequest(
        app,
        "POST",
        `/users/${plant.user.id}/ban`,
        admin.cookie,
        {},
      ),
    );
    expect(await left()).toEqual([["Plant"]]);

    const direct = await authPost(
      app,
      "/admin/ban-user",
      { userId: plant.user.id },
      { cookie: admin.cookie },
    );
    expect(direct.status, await direct.clone().text()).toBe(200);
    expect(await left()).toEqual([["Plant"], ["Plant"]]);

    // Nobody loses an owner here, so nothing is said.
    await json(
      await adminRequest(
        app,
        "POST",
        `/users/${member.user.id}/ban`,
        admin.cookie,
        {},
      ),
    );
    expect(await left()).toContain(undefined);
  });

  it("doesn't count a banned co-owner, unless the ban has run out", async () => {
    const { workspace, user: coOwner } = await createWorkspaceMember({
      workspaceName: "Plant",
      role: "owner",
    });
    await join(workspace.id, member.user.id, "owner");
    const onlyOwner = async () => {
      const { workspaces } = await json<{
        workspaces: { onlyOwner: boolean }[];
      }>(
        await adminRequest(
          app,
          "GET",
          `/users/${member.user.id}`,
          admin.cookie,
        ),
      );
      return workspaces.map((entry) => entry.onlyOwner);
    };
    expect(await onlyOwner()).toEqual([false]);

    const ban = (banExpires: Date | null) =>
      db
        .update(schema.userTable)
        .set({ banned: true, banExpires })
        .where(eq(schema.userTable.id, coOwner.id));
    await ban(null);
    expect(await onlyOwner()).toEqual([true]);
    const refused = await removeUser(member.user.id);
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("Plant");

    await ban(new Date(Date.now() - 60_000));
    expect(await onlyOwner()).toEqual([false]);
    const removed = await removeUser(member.user.id);
    expect(removed.status, await removed.clone().text()).toBe(200);
  });

  it("bans, signs out and unbans, with audit entries", async () => {
    const key = await createApiKey({ id: member.user.id });
    await json(
      await adminRequest(
        app,
        "POST",
        `/users/${member.user.id}/ban`,
        admin.cookie,
        {
          reason: "Left the company",
          expiresInDays: 30,
        },
      ),
    );
    const [banned] = await db
      .select()
      .from(schema.userTable)
      .where(eq(schema.userTable.id, member.user.id));
    expect(banned?.banned).toBe(true);
    expect(banned?.banReason).toBe("Left the company");
    expect(
      await db
        .select()
        .from(schema.sessionTable)
        .where(eq(schema.sessionTable.userId, member.user.id)),
    ).toHaveLength(0);

    const signIn = await authPost(app, "/sign-in/email", {
      email: "member@example.com",
      password: PASSWORD,
    });
    expect(signIn.status).toBe(403);
    // A banned owner's API keys stop working too.
    const viaKey = await app.request("/api/project?workspaceId=x", {
      headers: key.headers,
    });
    expect(viaKey.status).toBe(401);

    await json(
      await adminRequest(
        app,
        "POST",
        `/users/${member.user.id}/unban`,
        admin.cookie,
      ),
    );
    const again = await authPost(app, "/sign-in/email", {
      email: "member@example.com",
      password: PASSWORD,
    });
    expect(again.status).toBe(200);
    expect(await auditActions()).toEqual(
      expect.arrayContaining(["user.banned", "user.unbanned"]),
    );
  });

  // The web app words the refusal from this code (auth.signIn.errors), so
  // every step that would start a session has to send it.
  it("refuses a banned account with BANNED_USER at every sign-in step", async () => {
    const { secret } = await enrol(app, member.cookie);
    const halfway = await authPost(app, "/sign-in/email", {
      email: "member@example.com",
      password: PASSWORD,
    });
    expect(await halfway.clone().json()).toMatchObject({
      twoFactorRedirect: true,
    });
    await json(
      await adminRequest(
        app,
        "POST",
        `/users/${member.user.id}/ban`,
        admin.cookie,
        {},
      ),
    );
    const refusals = [
      await authPost(app, "/sign-in/email", {
        email: "member@example.com",
        password: PASSWORD,
      }),
      await authPost(
        app,
        "/two-factor/verify-totp",
        { code: codeFor(secret) },
        { cookie: issuedCookies(halfway) },
      ),
    ];
    // Email codes are refused for two-factor accounts, so a second account.
    const other = await signUpWithSession(app, "other@example.com");
    await json(
      await adminRequest(
        app,
        "POST",
        `/users/${other.user.id}/ban`,
        admin.cookie,
        {},
      ),
    );
    await db.insert(schema.verificationTable).values({
      identifier: "sign-in-otp-other@example.com",
      value: "123456:0",
      expiresAt: new Date(Date.now() + 60_000),
    });
    refusals.push(
      await authPost(app, "/sign-in/email-otp", {
        email: "other@example.com",
        otp: "123456",
      }),
    );
    for (const refusal of refusals) {
      expect(refusal.status, await refusal.clone().text()).toBe(403);
      expect(await refusal.json()).toMatchObject({ code: "BANNED_USER" });
    }
  });

  it("never bans yourself or the last admin", async () => {
    const self = await adminRequest(
      app,
      "POST",
      `/users/${admin.user.id}/ban`,
      admin.cookie,
      {},
    );
    expect(self.status).toBe(400);
  });

  it("signs a user out everywhere", async () => {
    const result = await json<{ revoked: number }>(
      await adminRequest(
        app,
        "POST",
        `/users/${member.user.id}/revoke-sessions`,
        admin.cookie,
      ),
    );
    expect(result.revoked).toBe(1);
    const me = await app.request("/api/user/security", {
      headers: { cookie: member.cookie },
    });
    expect(me.status).toBe(401);
    expect(await auditActions()).toContain("user.sessions_revoked");
  });

  it("sets a new password under the password rules", async () => {
    const weak = await adminRequest(
      app,
      "POST",
      `/users/${member.user.id}/reset-password`,
      admin.cookie,
      { password: "password" },
    );
    expect(weak.status).toBe(400);

    await json(
      await adminRequest(
        app,
        "POST",
        `/users/${member.user.id}/reset-password`,
        admin.cookie,
        { password: "a brand new passphrase" },
      ),
    );
    const signIn = await authPost(app, "/sign-in/email", {
      email: "member@example.com",
      password: "a brand new passphrase",
    });
    expect(signIn.status).toBe(200);
    expect(await auditActions()).toContain("user.password_set");
  });

  it("needs email for a reset link", async () => {
    const response = await adminRequest(
      app,
      "POST",
      `/users/${member.user.id}/reset-password`,
      admin.cookie,
      {},
    );
    expect(response.status).toBe(409);
  });
});

describe("instance audit retention", () => {
  it("drops entries older than the window and keeps newer ones", async () => {
    await db.insert(instanceAuditLogTable).values([
      {
        actorType: "system",
        action: "cli.password_reset",
        createdAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000),
      },
      { actorType: "system", action: "cli.admin_promoted" },
    ]);
    const outcome = await runInstanceAuditRetention();
    expect(outcome.deleted).toBe(1);
    expect(await auditActions()).toContain("cli.admin_promoted");

    vi.stubEnv("INSTANCE_AUDIT_LOG_RETENTION_DAYS", "0");
    await db.insert(instanceAuditLogTable).values({
      actorType: "system",
      action: "cli.user_unbanned",
      createdAt: new Date(Date.now() - 4000 * 24 * 60 * 60 * 1000),
    });
    expect((await runInstanceAuditRetention()).deleted).toBe(0);
  });
});
