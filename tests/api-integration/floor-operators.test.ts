import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import { and, eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { serve } from "../../apps/api/node_modules/@hono/node-server";
import type { NodeWebSocket } from "../../apps/api/node_modules/@hono/node-ws";
import { createScopedApiKey } from "../../apps/api/src/api-key/keys";
import db, { schema } from "../../apps/api/src/database";
import {
  auditLogTable,
  floorOperatorTable,
  sharedDeviceSessionTable,
  userDevicePinTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { resetPinBudgetMemory } from "../../apps/api/src/shared-device/pin-budget";
import { resetLockoutAuditMemory } from "../../apps/api/src/shared-device/unlock";
import { claimTaskNumber } from "../../apps/api/src/task/controllers/claim-task-numbers";
import { hashPassword } from "../../apps/api/src/utils/password-hash";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetSignInLockoutMemory } from "../../apps/api/src/utils/sign-in-lockout";
import { createApiKey } from "./helpers/api-keys";
import { createProjectFixture } from "./helpers/fixtures";
import {
  authPost,
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";
import { expectStopped, startTimer } from "./helpers/timers";

// Floor operators (apps/api/src/floor-operator, D5): members with a PIN and
// no email, who work only by unlocking the workspace's shared devices. Every
// other way in is refused, and so is everything outside the device ceiling.

type App = ReturnType<typeof createApp>["app"];
type Socket = NodeWebSocket["wss"]["clients"] extends Set<infer S> ? S : never;

const apiRequire = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
);
// The API has the socket library only through its server package.
const nodeWsRequire = createRequire(apiRequire.resolve("@hono/node-ws"));
const WebSocket: new (
  url: string,
  options: { headers: Record<string, string> },
) => Socket = nodeWsRequire("ws").WebSocket;

const PASSWORD = "correct horse battery staple";
const WORKER_PIN = "482915";

/** A browser's cookies: Set-Cookie answers update it. */
class Jar {
  private cookies = new Map<string, string>();

  constructor(header = "") {
    for (const pair of header.split("; ").filter(Boolean)) {
      const index = pair.indexOf("=");
      this.cookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
  }

  take(response: Response) {
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const index = pair.indexOf("=");
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (!value || /max-age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return response;
  }

  value(fragment: string) {
    for (const [name, value] of this.cookies) {
      if (name.includes(fragment)) return decodeURIComponent(value);
    }
    return null;
  }

  get header() {
    return [...this.cookies]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }
}

type Operator = {
  id: string;
  name: string;
  role: string;
  active: boolean;
  hasPin: boolean;
  hasBadge: boolean;
};

let app: App;
let owner: { id: string };
let ownerCookie: string;
let worker: { id: string };
let workerCookie: string;
let workspaceId: string;
let otherWorkspaceId: string;
let lineProject: string;

function request(
  path: string,
  cookie: string,
  init: { method?: string; body?: unknown } = {},
) {
  return app.request(path, {
    method: init.method ?? "GET",
    headers: {
      cookie,
      Origin: ORIGIN,
      ...(init.body === undefined
        ? {}
        : { "content-type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

function cookiesOf(response: Response) {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0] ?? "")
    .filter((pair) => pair.split("=").slice(1).join("=") !== "")
    .join("; ");
}

async function signIn(email: string) {
  const response = await authPost(app, "/sign-in/email", {
    email,
    password: PASSWORD,
  });
  expect(response.status).toBe(200);
  return cookiesOf(response);
}

async function seed() {
  const ownerSignUp = await signUpWithSession(app, "owner@example.com");
  owner = ownerSignUp.user;
  ownerCookie = ownerSignUp.cookie;
  const workerSignUp = await signUpWithSession(app, "worker@example.com");
  worker = workerSignUp.user;
  workerCookie = workerSignUp.cookie;
  await db
    .update(schema.userTable)
    .set({ name: "Wanda Worker" })
    .where(eq(schema.userTable.id, worker.id));

  workspaceId = `workspace-${randomUUID()}`;
  otherWorkspaceId = `workspace-${randomUUID()}`;
  await db.insert(schema.workspaceTable).values([
    {
      id: workspaceId,
      name: "Plant",
      slug: `plant-${randomUUID()}`,
      createdAt: new Date(),
    },
    {
      id: otherWorkspaceId,
      name: "Office",
      slug: `office-${randomUUID()}`,
      createdAt: new Date(),
    },
  ]);
  await db.insert(schema.workspaceUserTable).values([
    { workspaceId, userId: owner.id, role: "owner", joinedAt: new Date() },
    { workspaceId, userId: worker.id, role: "member", joinedAt: new Date() },
    {
      workspaceId: otherWorkspaceId,
      userId: owner.id,
      role: "owner",
      joinedAt: new Date(),
    },
  ]);
  lineProject = (
    await createProjectFixture({ workspaceId, name: "Line", slug: "LIN" })
  ).project.id;
  const settings = await request(
    `/api/shared-device/workspace/${workspaceId}/settings`,
    ownerCookie,
    {
      method: "PUT",
      body: { enabled: true, pinRequired: false, idleMinutes: 2 },
    },
  );
  expect(settings.status).toBe(200);
}

const base = () => `/api/floor-operator/workspace/${workspaceId}`;

async function addOperator(
  body: Record<string, unknown> = { name: "Otto Operator" },
) {
  const response = await request(base(), ownerCookie, {
    method: "POST",
    body,
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as { operator: Operator; pin: string };
}

/** A browser turned into an enrolled device of the workspace. */
async function deviceBrowser() {
  const enrolled = await request(
    `/api/shared-device/workspace/${workspaceId}/devices`,
    ownerCookie,
    { method: "POST", body: { name: "Line 3 tablet" } },
  );
  expect(enrolled.status).toBe(200);
  const { device, setupCode } = (await enrolled.json()) as {
    device: { id: string };
    setupCode: string;
  };
  const browser = new Jar();
  const redeemed = browser.take(
    await authPost(app, "/shared-device/redeem", { code: setupCode }),
  );
  expect(redeemed.status).toBe(200);
  return { browser, deviceId: device.id };
}

async function unlock(browser: Jar, body: Record<string, unknown>) {
  return browser.take(
    await authPost(app, "/shared-device/unlock", body, {
      cookie: browser.header,
    }),
  );
}

async function unlockedOperator() {
  const created = await addOperator();
  const { browser, deviceId } = await deviceBrowser();
  const unlocked = await unlock(browser, {
    userId: created.operator.id,
    pin: created.pin,
  });
  expect(unlocked.status).toBe(200);
  return { ...created, browser, deviceId };
}

async function deviceSessions(userId: string) {
  return db
    .select()
    .from(sharedDeviceSessionTable)
    .where(eq(sharedDeviceSessionTable.userId, userId));
}

async function sessionsOf(userId: string) {
  return db
    .select()
    .from(schema.sessionTable)
    .where(eq(schema.sessionTable.userId, userId));
}

async function insertTask(title: string) {
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId: lineProject,
      title,
      status: "to-do",
      number: await claimTaskNumber(lineProject),
      createdBy: owner.id,
    })
    .returning();
  if (!task) throw new Error("no task");
  return task;
}

async function lockScreenPeople(browser: Jar) {
  const screen = await request("/api/shared-device/device", browser.header);
  expect(screen.status).toBe(200);
  return ((await screen.json()) as { people: Array<{ id: string }> }).people;
}

async function auditActions() {
  return (
    await db
      .select({ action: auditLogTable.action })
      .from(auditLogTable)
      .where(like(auditLogTable.action, "shared_device.operator_%"))
  ).map((row) => row.action);
}

describe("API integration: floor operators", () => {
  beforeEach(async () => {
    await resetInstanceState();
    resetSignInLockoutMemory();
    resetRateLimitMemory();
    resetLockoutAuditMemory();
    resetPinBudgetMemory();
    ({ app } = createApp());
    await seed();
  });

  it("lets only an admin with a fresh sign-in add an operator, and shows the PIN once", async () => {
    const body = { name: "Otto Operator" };

    // A member, an API key and an old session are refused.
    expect(
      (await request(base(), workerCookie, { method: "POST", body })).status,
    ).toBe(403);
    expect((await request(base(), workerCookie)).status).toBe(403);
    const key = await createApiKey(owner);
    for (const method of ["GET", "POST"]) {
      const viaKey = await app.request(base(), {
        method,
        headers: { ...key.headers, "content-type": "application/json" },
        body: method === "POST" ? JSON.stringify(body) : undefined,
      });
      expect(viaKey.status, method).toBe(403);
    }
    await db
      .update(schema.sessionTable)
      .set({ createdAt: new Date(Date.now() - 2 * 60 * 60_000) })
      .where(eq(schema.sessionTable.userId, owner.id));
    const stale = await request(base(), ownerCookie, { method: "POST", body });
    expect(stale.status).toBe(403);
    ownerCookie = await signIn("owner@example.com");

    const { operator, pin } = await addOperator(body);
    expect(pin).toMatch(/^\d{6}$/);
    expect(operator).toMatchObject({
      name: "Otto Operator",
      role: "member",
      active: true,
      hasPin: true,
      hasBadge: false,
    });

    // No mailbox, no password, no sign-in method of any kind.
    const [user] = await db
      .select()
      .from(schema.userTable)
      .where(eq(schema.userTable.id, operator.id));
    expect(user?.email).toMatch(/@floor\.margaya\.invalid$/);
    expect(user?.kind).toBe("human");
    expect(
      await db
        .select()
        .from(schema.accountTable)
        .where(eq(schema.accountTable.userId, operator.id)),
    ).toHaveLength(0);
    const [stored] = await db
      .select()
      .from(userDevicePinTable)
      .where(eq(userDevicePinTable.userId, operator.id));
    expect(stored?.pinHash).toBeTruthy();
    expect(stored?.pinHash).not.toContain(pin);

    const list = await request(base(), ownerCookie);
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { operators: Operator[] };
    expect(listed.operators.map((o) => o.id)).toEqual([operator.id]);
    expect(JSON.stringify(listed)).not.toContain(pin);
    expect(await auditActions()).toEqual(["shared_device.operator_created"]);
  });

  it("refuses manager roles, roles above the caller and taken names", async () => {
    for (const role of ["owner", "admin", "member,admin", "no-such-role"]) {
      const response = await request(base(), ownerCookie, {
        method: "POST",
        body: { name: `Op ${role}`, role },
      });
      expect(response.status, role).toBe(400);
    }
    const clash = await request(base(), ownerCookie, {
      method: "POST",
      body: { name: "wanda worker" },
    });
    expect(clash.status).toBe(409);
    expect(await clash.json()).toMatchObject({ code: "OPERATOR_NAME_TAKEN" });

    // An admin can't hand out a role with rights beyond their own.
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "admin" })
      .where(eq(schema.workspaceUserTable.userId, worker.id));
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId,
      role: "plant-boss",
      permission: { workspace: ["read", "delete"] },
    });
    const above = await request(base(), workerCookie, {
      method: "POST",
      body: { name: "Bossy Operator", role: "plant-boss" },
    });
    expect(above.status).toBe(403);
    const viewer = await request(base(), workerCookie, {
      method: "POST",
      body: { name: "Vera Viewer", role: "viewer" },
    });
    expect(viewer.status).toBe(200);
  });

  it("unlocks a device with the operator's PIN and keeps their name on the work", async () => {
    const { operator, browser, deviceId } = await unlockedOperator();
    expect(browser.value("session_token")).toMatch(/^mgys_/);
    expect((await lockScreenPeople(browser)).map((p) => p.id)).toContain(
      operator.id,
    );

    const task = await insertTask("Check torque");
    const comment = await request(`/api/comment/${task.id}`, browser.header, {
      method: "POST",
      body: { content: "Torque checked at 40 Nm" },
    });
    expect(comment.status).toBe(200);
    const [row] = await db
      .select()
      .from(schema.activityTable)
      .where(
        and(
          eq(schema.activityTable.taskId, task.id),
          eq(schema.activityTable.type, "comment"),
        ),
      );
    expect(row?.userId).toBe(operator.id);
    expect(row?.eventData).toMatchObject({
      sharedDevice: { id: deviceId, name: "Line 3 tablet" },
    });
  });

  it("never lets an operator sign in anywhere but a device", async () => {
    const { operator, pin } = await addOperator();
    const [user] = await db
      .select({ email: schema.userTable.email })
      .from(schema.userTable)
      .where(eq(schema.userTable.id, operator.id));
    const email = user?.email ?? "";

    // No password to try.
    expect(
      (await authPost(app, "/sign-in/email", { email, password: pin })).status,
    ).not.toBe(200);

    // Even with a password planted on the account, no session opens.
    await db.insert(schema.accountTable).values({
      id: randomUUID(),
      accountId: operator.id,
      providerId: "credential",
      userId: operator.id,
      password: await hashPassword(PASSWORD),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const withPassword = await authPost(app, "/sign-in/email", {
      email,
      password: PASSWORD,
    });
    expect(withPassword.status).not.toBe(200);
    expect(cookiesOf(withPassword)).not.toMatch(/session_token=[^;]/);
    expect(await sessionsOf(operator.id)).toHaveLength(0);

    // An instance admin can't open one for them either.
    const impersonate = await authPost(
      app,
      "/admin/impersonate-user",
      { userId: operator.id },
      { cookie: ownerCookie },
    );
    expect(impersonate.status).not.toBe(200);
    expect(await sessionsOf(operator.id)).toHaveLength(0);

    // No API key, however it is asked for.
    await expect(
      createScopedApiKey(operator.id, {
        name: "x",
        access: "read",
        areas: [],
      } as unknown as Parameters<typeof createScopedApiKey>[1]),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("never invites an operator, adds them elsewhere or makes them an admin", async () => {
    const { operator } = await addOperator();
    const [user] = await db
      .select({ email: schema.userTable.email })
      .from(schema.userTable)
      .where(eq(schema.userTable.id, operator.id));

    const invite = await authPost(
      app,
      "/organization/invite-member",
      {
        email: user?.email,
        role: "member",
        organizationId: otherWorkspaceId,
      },
      { cookie: ownerCookie },
    );
    expect(invite.status).not.toBe(200);
    expect(
      await db
        .select()
        .from(schema.invitationTable)
        .where(eq(schema.invitationTable.email, user?.email ?? "")),
    ).toHaveLength(0);

    const [membership] = await db
      .select({ id: schema.workspaceUserTable.id })
      .from(schema.workspaceUserTable)
      .where(
        and(
          eq(schema.workspaceUserTable.userId, operator.id),
          eq(schema.workspaceUserTable.workspaceId, workspaceId),
        ),
      );
    for (const role of ["admin", "owner"]) {
      const promote = await authPost(
        app,
        "/organization/update-member-role",
        { memberId: membership?.id, role, organizationId: workspaceId },
        { cookie: ownerCookie },
      );
      expect(promote.status, role).not.toBe(200);
    }
    const [after] = await db
      .select({ role: schema.workspaceUserTable.role })
      .from(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.id, membership?.id ?? ""));
    expect(after?.role).toBe("member");

    // Only one workspace, ever.
    const memberships = await db
      .select()
      .from(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.userId, operator.id));
    expect(memberships).toHaveLength(1);
  });

  it("keeps an unlocked operator out of account, keys, sign-in approvals and admin", async () => {
    const { browser, operator } = await unlockedOperator();
    const cookie = browser.header;

    for (const [method, path] of [
      ["GET", "/api/api-key"],
      ["POST", "/api/api-key"],
      ["GET", "/api/user/security"],
      ["GET", "/api/shared-device/pin"],
      ["GET", `/api/shared-device/workspace/${workspaceId}`],
      ["GET", base()],
      ["POST", base()],
      ["POST", `${base()}/${operator.id}/reset-pin`],
      ["DELETE", `${base()}/${operator.id}`],
      ["GET", "/api/instance-admin/users"],
      ["GET", `/api/project?workspaceId=${otherWorkspaceId}`],
    ] as const) {
      const response = await request(path, cookie, {
        method,
        body: method === "POST" ? {} : undefined,
      });
      expect([403, 404], `${method} ${path}`).toContain(response.status);
    }
    // Better Auth: keys, desktop and MCP sign-in approvals, account changes.
    for (const [path, body] of [
      ["/api-key/create", { name: "x" }],
      [
        "/desktop/authorize",
        {
          state: "s",
          code_challenge: "c".repeat(43),
          code_challenge_method: "S256",
        },
      ],
      ["/oauth2/consent", { accept: true }],
      ["/update-user", { name: "Renamed" }],
      ["/change-email", { newEmail: "me@example.com" }],
      ["/organization/create", { name: "Mine", slug: "mine" }],
    ] as const) {
      const response = await authPost(app, path, body, { cookie });
      expect([401, 403, 404], path).toContain(response.status);
    }
    // Their session stays a device session only.
    const sessions = await sessionsOf(operator.id);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.token).toMatch(/^mgys_/);
  });

  it("limits wrong PINs, and a new PIN locks every device and starts afresh", async () => {
    const { operator, pin } = await addOperator();
    const { browser } = await deviceBrowser();
    const wrong = pin === "739164" ? "730518" : "739164";

    for (let i = 0; i < 5; i += 1) {
      expect(
        (await unlock(browser, { userId: operator.id, pin: wrong })).status,
      ).toBe(401);
    }
    expect((await unlock(browser, { userId: operator.id, pin })).status).toBe(
      429,
    );

    const reset = await request(
      `${base()}/${operator.id}/reset-pin`,
      ownerCookie,
      { method: "POST" },
    );
    expect(reset.status).toBe(200);
    const { pin: fresh } = (await reset.json()) as { pin: string };
    expect(fresh).toMatch(/^\d{6}$/);
    // The person's own lockout is cleared; the device keeps its counts, so
    // a second device shows it.
    const second = await deviceBrowser();
    if (fresh !== pin) {
      expect(
        (await unlock(second.browser, { userId: operator.id, pin })).status,
      ).toBe(401);
    }
    expect(
      (await unlock(second.browser, { userId: operator.id, pin: fresh }))
        .status,
    ).toBe(200);
    expect(await deviceSessions(operator.id)).toHaveLength(1);

    // Resetting again locks the device it is unlocked on.
    expect(
      (
        await request(`${base()}/${operator.id}/reset-pin`, ownerCookie, {
          method: "POST",
        })
      ).status,
    ).toBe(200);
    expect(await deviceSessions(operator.id)).toHaveLength(0);
    // A member can't reset it.
    expect(
      (
        await request(`${base()}/${operator.id}/reset-pin`, workerCookie, {
          method: "POST",
        })
      ).status,
    ).toBe(403);
  });

  it("deactivates, reactivates and removes an operator, keeping their history", async () => {
    const { operator, pin, browser } = await unlockedOperator();
    const task = await insertTask("Before removal");
    const timer = await startTimer(workspaceId, operator.id);
    expect(
      (
        await request(`/api/comment/${task.id}`, browser.header, {
          method: "POST",
          body: { content: "Done on line 3" },
        })
      ).status,
    ).toBe(200);

    // A member can't change anything.
    for (const [method, path] of [
      ["POST", `${base()}/${operator.id}/deactivate`],
      ["POST", `${base()}/${operator.id}/reactivate`],
      ["PATCH", `${base()}/${operator.id}`],
      ["DELETE", `${base()}/${operator.id}`],
    ] as const) {
      const response = await request(path, workerCookie, {
        method,
        body: method === "PATCH" ? { name: "X" } : undefined,
      });
      expect(response.status, `${method} ${path}`).toBe(403);
    }

    const off = await request(
      `${base()}/${operator.id}/deactivate`,
      ownerCookie,
      { method: "POST" },
    );
    expect(off.status).toBe(200);
    expect(((await off.json()) as Operator).active).toBe(false);
    expect(await expectStopped(timer)).toBe(operator.id);
    expect(await deviceSessions(operator.id)).toHaveLength(0);
    expect((await lockScreenPeople(browser)).map((p) => p.id)).not.toContain(
      operator.id,
    );
    // The right PIN reads like a wrong one.
    expect((await unlock(browser, { userId: operator.id, pin })).status).toBe(
      401,
    );

    const on = await request(
      `${base()}/${operator.id}/reactivate`,
      ownerCookie,
      { method: "POST" },
    );
    expect(on.status).toBe(200);
    expect(((await on.json()) as Operator).active).toBe(true);
    expect((await unlock(browser, { userId: operator.id, pin })).status).toBe(
      200,
    );

    const removed = await request(`${base()}/${operator.id}`, ownerCookie, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    expect(await deviceSessions(operator.id)).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.workspaceUserTable)
        .where(eq(schema.workspaceUserTable.userId, operator.id)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(userDevicePinTable)
        .where(eq(userDevicePinTable.userId, operator.id)),
    ).toHaveLength(0);
    const [kept] = await db
      .select()
      .from(floorOperatorTable)
      .where(eq(floorOperatorTable.userId, operator.id));
    expect(kept?.removedAt).toBeInstanceOf(Date);
    // History keeps its author.
    const [comment] = await db
      .select()
      .from(schema.activityTable)
      .where(
        and(
          eq(schema.activityTable.taskId, task.id),
          eq(schema.activityTable.type, "comment"),
        ),
      );
    expect(comment?.userId).toBe(operator.id);

    expect((await unlock(browser, { userId: operator.id, pin })).status).toBe(
      401,
    );
    const list = (await (await request(base(), ownerCookie)).json()) as {
      operators: Operator[];
    };
    expect(list.operators).toEqual([]);
    expect(
      (
        await request(`${base()}/${operator.id}`, ownerCookie, {
          method: "DELETE",
        })
      ).status,
    ).toBe(404);
    expect(await auditActions()).toEqual(
      expect.arrayContaining([
        "shared_device.operator_created",
        "shared_device.operator_deactivated",
        "shared_device.operator_reactivated",
        "shared_device.operator_removed",
      ]),
    );
  });

  it("answers 404 for a person who isn't an operator, or one of another workspace", async () => {
    const { operator } = await addOperator();
    const other = `/api/floor-operator/workspace/${otherWorkspaceId}`;
    for (const [method, path] of [
      ["POST", `${other}/${operator.id}/deactivate`],
      ["POST", `${other}/${operator.id}/reset-pin`],
      ["DELETE", `${other}/${operator.id}`],
      ["POST", `${base()}/${worker.id}/deactivate`],
      ["POST", `${base()}/${worker.id}/reset-pin`],
      ["DELETE", `${base()}/${worker.id}`],
      ["PATCH", `${base()}/${worker.id}`],
    ] as const) {
      const response = await request(path, ownerCookie, {
        method,
        body: method === "PATCH" ? { name: "Nope" } : undefined,
      });
      expect(response.status, `${method} ${path}`).toBe(404);
    }
    // The worker is still a plain member.
    expect(
      await db
        .select()
        .from(floorOperatorTable)
        .where(eq(floorOperatorTable.userId, worker.id)),
    ).toHaveLength(0);
  });

  it("refuses to reset, switch off, edit or remove an operator above the caller's role", async () => {
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId,
      role: "plant-boss",
      permission: { workspace: ["read", "delete"] },
    });
    const { operator } = await addOperator({
      name: "Bossy Operator",
      role: "plant-boss",
    });
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "admin" })
      .where(eq(schema.workspaceUserTable.userId, worker.id));
    for (const [method, path] of [
      ["POST", `${base()}/${operator.id}/reset-pin`],
      ["POST", `${base()}/${operator.id}/deactivate`],
      ["PATCH", `${base()}/${operator.id}`],
      ["DELETE", `${base()}/${operator.id}`],
    ] as const) {
      const response = await request(path, workerCookie, {
        method,
        body: method === "PATCH" ? { name: "Renamed" } : undefined,
      });
      expect(response.status, `${method} ${path}`).toBe(403);
    }
    const [still] = await db
      .select()
      .from(floorOperatorTable)
      .where(eq(floorOperatorTable.userId, operator.id));
    expect(still?.deactivatedAt).toBeNull();
    expect(still?.removedAt).toBeNull();
  });

  it("ends a device session that slipped past a deactivation", async () => {
    const { operator, browser } = await unlockedOperator();
    // As if an unlock committed just after the deactivation ended sessions.
    await db
      .update(floorOperatorTable)
      .set({ deactivatedAt: new Date() })
      .where(eq(floorOperatorTable.userId, operator.id));
    const response = await request(
      `/api/project?workspaceId=${workspaceId}`,
      browser.header,
    );
    expect(response.status).toBe(401);
    expect(await deviceSessions(operator.id)).toHaveLength(0);
  });

  it("retires an operator removed from the general member screen", async () => {
    const { operator } = await addOperator();
    const [user] = await db
      .select({ email: schema.userTable.email })
      .from(schema.userTable)
      .where(eq(schema.userTable.id, operator.id));
    const removed = await authPost(
      app,
      "/organization/remove-member",
      { memberIdOrEmail: user?.email, organizationId: workspaceId },
      { cookie: ownerCookie },
    );
    expect(removed.status).toBe(200);
    const [row] = await db
      .select()
      .from(floorOperatorTable)
      .where(eq(floorOperatorTable.userId, operator.id));
    expect(row?.removedAt).toBeInstanceOf(Date);
    expect(row?.deactivatedAt).toBeInstanceOf(Date);
    expect(
      await db
        .select()
        .from(userDevicePinTable)
        .where(eq(userDevicePinTable.userId, operator.id)),
    ).toHaveLength(0);
  });

  it("refuses an operator's session outside a device, even one planted directly", async () => {
    const { operator } = await addOperator();
    const plant = async (userId: string) => {
      const token = `planted-${randomUUID()}`;
      await db.insert(schema.sessionTable).values({
        id: randomUUID(),
        token,
        userId,
        expiresAt: new Date(Date.now() + 60 * 60_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return app.request(`/api/project?workspaceId=${workspaceId}`, {
        headers: { authorization: `Bearer ${token}`, Origin: ORIGIN },
      });
    };
    // The same planted session works for a person, so the refusal is real.
    expect((await plant(worker.id)).status).toBe(200);
    expect((await plant(operator.id)).status).toBe(401);
  });

  it("renames an operator and changes their role and badge within the rules", async () => {
    const { operator } = await addOperator();
    const path = `${base()}/${operator.id}`;

    const renamed = await request(path, ownerCookie, {
      method: "PATCH",
      body: { name: "Otto O.", role: "viewer", badgeCode: "BADGE-0042" },
    });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({
      name: "Otto O.",
      role: "viewer",
      hasBadge: true,
    });
    for (const body of [{ role: "admin" }, { role: "owner" }]) {
      expect(
        (await request(path, ownerCookie, { method: "PATCH", body })).status,
      ).toBe(400);
    }
    const nameClash = await request(path, ownerCookie, {
      method: "PATCH",
      body: { name: "Wanda Worker" },
    });
    expect(nameClash.status).toBe(409);

    // The badge picks the operator on a lock screen, and only them.
    const { browser } = await deviceBrowser();
    const lookup = await request("/api/shared-device/device/badge", "", {
      method: "POST",
      body: { badgeCode: "BADGE-0042" },
    });
    expect(lookup.status).toBe(401);
    const found = await app.request("/api/shared-device/device/badge", {
      method: "POST",
      headers: {
        cookie: browser.header,
        "content-type": "application/json",
        Origin: ORIGIN,
      },
      body: JSON.stringify({ badgeCode: "BADGE-0042" }),
    });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({
      person: { id: operator.id, name: "Otto O." },
    });
    const second = await addOperator({ name: "Second Operator" });
    const badgeClash = await request(
      `${base()}/${second.operator.id}`,
      ownerCookie,
      { method: "PATCH", body: { badgeCode: "BADGE-0042" } },
    );
    expect(badgeClash.status).toBe(409);
    expect(await badgeClash.json()).toMatchObject({
      code: "OPERATOR_BADGE_TAKEN",
    });

    const cleared = await request(path, ownerCookie, {
      method: "PATCH",
      body: { badgeCode: null },
    });
    expect(((await cleared.json()) as Operator).hasBadge).toBe(false);
  });

  it("deletes no recorded work on a device, but takes back reactions and subscriptions", async () => {
    // A regular member unlocked on a device: their own work included.
    const set = await request("/api/shared-device/pin", workerCookie, {
      method: "PUT",
      body: { pin: WORKER_PIN },
    });
    expect(set.status).toBe(200);
    const { browser } = await deviceBrowser();
    expect(
      (await unlock(browser, { userId: worker.id, pin: WORKER_PIN })).status,
    ).toBe(200);
    const cookie = browser.header;
    const task = await insertTask("Delete scope");

    const comment = await request(`/api/comment/${task.id}`, cookie, {
      method: "POST",
      body: { content: "Mine" },
    });
    expect(comment.status).toBe(200);
    const commentId = ((await comment.json()) as { id: string }).id;
    expect(
      (await request(`/api/comment/${commentId}`, cookie, { method: "DELETE" }))
        .status,
    ).toBe(403);
    expect(
      (
        await request("/api/activity/comment", cookie, {
          method: "DELETE",
          body: { activityId: commentId },
        })
      ).status,
    ).toBe(403);

    const [entry] = await db
      .insert(schema.timeEntryTable)
      .values({
        taskId: task.id,
        userId: worker.id,
        startTime: new Date(Date.now() - 60 * 60_000),
        endTime: new Date(),
      })
      .returning();
    expect(
      (
        await request(`/api/time-entry/${entry?.id}`, cookie, {
          method: "DELETE",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/api/task-attachment/${task.id}/a1`, cookie, {
          method: "DELETE",
        })
      ).status,
    ).toBe(403);
    expect(
      (await request(`/api/task/${task.id}`, cookie, { method: "DELETE" }))
        .status,
    ).toBe(403);
    // Links, relations and repeat rules may be a supervisor's.
    for (const path of [
      `/api/task-recurrence/${task.id}`,
      `/api/task-link/${task.id}/l1`,
      "/api/task-relation/r1",
    ]) {
      expect(
        (await request(path, cookie, { method: "DELETE" })).status,
        path,
      ).toBe(403);
    }
    // Everything still there; the same person at their desk may delete.
    expect(
      (
        await db
          .select()
          .from(schema.timeEntryTable)
          .where(eq(schema.timeEntryTable.id, entry?.id ?? ""))
      ).length,
    ).toBe(1);
    expect(
      (
        await request(`/api/comment/${commentId}`, workerCookie, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);

    // Taking back a reaction or a subscription still works.
    expect(
      (
        await request(`/api/reaction/task/${task.id}/thumbs_up`, cookie, {
          method: "PUT",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(`/api/reaction/task/${task.id}/thumbs_up`, cookie, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(`/api/subscription/task/${task.id}`, cookie, {
          method: "PUT",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(`/api/subscription/task/${task.id}`, cookie, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
  });
});

describe("API integration: floor operators beside desktop and socket sign-in", () => {
  let server: ReturnType<typeof serve>;
  let baseUrl: string;
  const sockets: Socket[] = [];

  beforeEach(async () => {
    await resetInstanceState();
    resetSignInLockoutMemory();
    resetRateLimitMemory();
    resetLockoutAuditMemory();
    resetPinBudgetMemory();
    const created = createApp();
    app = created.app;
    server = serve({
      fetch: created.app.fetch,
      hostname: "127.0.0.1",
      port: 0,
    });
    created.injectWebSocket(server);
    if (!server.listening) await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No port");
    baseUrl = `ws://127.0.0.1:${address.port}`;
    await seed();
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.terminate();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  async function connect(headers: Record<string, string>) {
    const socket = new WebSocket(`${baseUrl}/api/ws/user`, { headers });
    sockets.push(socket);
    socket.on("error", () => {});
    return new Promise<number>((resolve) => {
      socket.once("open", () => resolve(101));
      socket.once(
        "unexpected-response",
        (_request: unknown, response: IncomingMessage) => {
          response.resume();
          resolve(response.statusCode ?? 0);
          socket.terminate();
        },
      );
    });
  }

  it("keeps the desktop's bearer sign-in and user socket working, and gives operators their device socket", async () => {
    // Desktop sign-in for a person: confirm page, code, bearer session.
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const state = randomBytes(16).toString("base64url");
    const minted = await authPost(
      app,
      "/desktop/authorize",
      { state, code_challenge: challenge, code_challenge_method: "S256" },
      { cookie: workerCookie },
    );
    expect(minted.status, await minted.clone().text()).toBe(200);
    const { code } = (await minted.json()) as { code: string };
    const exchanged = await app.request("/api/auth/desktop/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, code_verifier: verifier, state }),
    });
    expect(exchanged.status, await exchanged.clone().text()).toBe(200);
    const { token } = (await exchanged.json()) as { token: string };
    const me = await app.request("/api/auth/get-session", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(
      ((await me.json()) as { user?: { id: string } } | null)?.user?.id,
    ).toBe(worker.id);
    expect(await connect({ authorization: `Bearer ${token}` })).toBe(101);

    // An operator unlocked on a device holds its user socket by cookie...
    const { operator, browser } = await unlockedOperator();
    expect(await connect({ cookie: browser.header, origin: ORIGIN })).toBe(101);
    // ...but never as a bearer token.
    const deviceToken = browser.value("session_token")?.split(".")[0] ?? "";
    expect(await connect({ authorization: `Bearer ${deviceToken}` })).toBe(401);
    expect(await sessionsOf(operator.id)).toHaveLength(1);
  });
});
