import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  auditLogTable,
  materialRequestTable,
  projectMemberTable,
  sharedDeviceSessionTable,
  sharedDeviceTable,
  userDevicePinTable,
  workOrderMaterialTable,
  workOrderPartScrapTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  DEVICE_DAILY_FAILURES,
  PERSON_DAILY_FAILURES,
  resetPinBudgetMemory,
} from "../../apps/api/src/shared-device/pin-budget";
import { sweepIdleDeviceSessions } from "../../apps/api/src/shared-device/session";
import { resetLockoutAuditMemory } from "../../apps/api/src/shared-device/unlock";
import { claimTaskNumber } from "../../apps/api/src/task/controllers/claim-task-numbers";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetSignInLockoutMemory } from "../../apps/api/src/utils/sign-in-lockout";
import { afterWorkspaceMemberRemoved } from "../../apps/api/src/utils/workspace-member-removed";
import { createApiKey } from "./helpers/api-keys";
import { createProjectFixture } from "./helpers/fixtures";
import {
  authPost,
  ORIGIN,
  resetInstanceState,
  signUpWithSession,
} from "./helpers/instance-admin";
import { floorScene } from "./helpers/production-floor";

// Shared devices (apps/api/src/shared-device): an admin enrolls a tablet for
// one workspace; people unlock it with their own PIN, and get a short,
// device-bound session that reaches routine work in that workspace only.

type App = ReturnType<typeof createApp>["app"];

const PASSWORD = "correct horse battery staple";
const PIN = "482915";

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

  without(fragment: string) {
    const copy = new Jar(this.header);
    for (const name of [...copy.cookies.keys()]) {
      if (name.includes(fragment)) copy.cookies.delete(name);
    }
    return copy;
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

let app: App;
let owner: { id: string };
let ownerCookie: string;
let worker: { id: string };
let workerCookie: string;
let workspaceId: string;
let otherWorkspaceId: string;
let lineProject: string;
let dockProject: string;
let restrictedProject: string;
let otherProject: string;

function request(
  path: string,
  cookie: string,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  return app.request(path, {
    method: init.method ?? "GET",
    headers: {
      cookie,
      Origin: ORIGIN,
      ...(init.body === undefined
        ? {}
        : { "content-type": "application/json" }),
      ...init.headers,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function signIn(email: string) {
  const response = await authPost(app, "/sign-in/email", {
    email,
    password: PASSWORD,
  });
  expect(response.status).toBe(200);
  return cookiesOf(response);
}

function cookiesOf(response: Response) {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0] ?? "")
    .filter((pair) => pair.split("=").slice(1).join("=") !== "")
    .join("; ");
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
      userId: worker.id,
      role: "member",
      joinedAt: new Date(),
    },
  ]);
  lineProject = (
    await createProjectFixture({ workspaceId, name: "Line", slug: "LIN" })
  ).project.id;
  dockProject = (
    await createProjectFixture({ workspaceId, name: "Dock", slug: "DCK" })
  ).project.id;
  restrictedProject = (
    await createProjectFixture({ workspaceId, name: "Secret", slug: "SEC" })
  ).project.id;
  await db
    .update(schema.projectTable)
    .set({ visibility: "restricted" })
    .where(eq(schema.projectTable.id, restrictedProject));
  otherProject = (
    await createProjectFixture({
      workspaceId: otherWorkspaceId,
      name: "Elsewhere",
      slug: "ELS",
    })
  ).project.id;
}

async function enroll(
  body: Record<string, unknown> = { name: "Line 3 tablet", location: "Line 3" },
) {
  const response = await request(
    `/api/shared-device/workspace/${workspaceId}/devices`,
    ownerCookie,
    { method: "POST", body },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as {
    device: { id: string };
    setupCode: string;
  };
}

async function enable(
  settings: Partial<{ enabled: boolean; idleMinutes: number }> = {},
) {
  const response = await request(
    `/api/shared-device/workspace/${workspaceId}/settings`,
    ownerCookie,
    {
      method: "PUT",
      body: { enabled: true, pinRequired: false, idleMinutes: 2, ...settings },
    },
  );
  expect(response.status).toBe(200);
}

async function setPin(cookie: string, pin = PIN) {
  return request("/api/shared-device/pin", cookie, {
    method: "PUT",
    body: { pin },
  });
}

/** A browser turned into the device: holds the device cookie and nothing else. */
async function deviceBrowser(body?: Record<string, unknown>) {
  const { device, setupCode } = await enroll(body);
  const browser = new Jar(await signIn("owner@example.com"));
  const redeemed = browser.take(
    await authPost(
      app,
      "/shared-device/redeem",
      { code: setupCode },
      { cookie: browser.header },
    ),
  );
  expect(redeemed.status).toBe(200);
  expect(browser.value("session_token")).toBeNull();
  expect(browser.value("shared_device")).toMatch(/^mgyd_/);
  return { browser, deviceId: device.id };
}

async function unlock(browser: Jar, body: Record<string, unknown>) {
  return browser.take(
    await authPost(app, "/shared-device/unlock", body, {
      cookie: browser.header,
    }),
  );
}

async function unlockedWorker(body?: Record<string, unknown>) {
  expect((await setPin(workerCookie)).status).toBe(200);
  await enable();
  const device = await deviceBrowser(body);
  const response = await unlock(device.browser, {
    userId: worker.id,
    pin: PIN,
  });
  expect(response.status).toBe(200);
  return device;
}

async function deviceSessions(userId: string) {
  return db
    .select()
    .from(sharedDeviceSessionTable)
    .where(eq(sharedDeviceSessionTable.userId, userId));
}

async function insertTask(projectId: string, title: string) {
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId,
      title,
      status: "to-do",
      number: await claimTaskNumber(projectId),
      createdBy: owner.id,
    })
    .returning();
  if (!task) throw new Error("no task");
  return task;
}

async function notify(
  userId: string,
  title: string,
  resource: { taskId: string; workspaceId: string } | null,
) {
  const [row] = await db
    .insert(schema.notificationTable)
    .values({
      userId,
      title,
      type: "task_assigned",
      resourceId: resource?.taskId ?? null,
      resourceType: resource ? "task" : null,
      workspaceId: resource?.workspaceId ?? null,
    })
    .returning();
  if (!row) throw new Error("no notification");
  return row;
}

type Inbox = { items: Array<{ id: string; title: string | null }> };

describe("API integration: shared devices", () => {
  beforeEach(async () => {
    await resetInstanceState();
    resetSignInLockoutMemory();
    resetRateLimitMemory();
    resetLockoutAuditMemory();
    resetPinBudgetMemory();
    ({ app } = createApp());
    await seed();
  });

  it("lets only a workspace admin with a fresh sign-in enroll a device", async () => {
    const path = `/api/shared-device/workspace/${workspaceId}/devices`;
    const body = { name: "Line 3 tablet" };

    expect(
      (await request(path, workerCookie, { method: "POST", body })).status,
    ).toBe(403);

    const key = await createApiKey(owner);
    const viaKey = await app.request(path, {
      method: "POST",
      headers: { ...key.headers, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(viaKey.status).toBe(403);

    await db
      .update(schema.sessionTable)
      .set({ createdAt: new Date(Date.now() - 2 * 60 * 60_000) })
      .where(eq(schema.sessionTable.userId, owner.id));
    const stale = await request(path, ownerCookie, { method: "POST", body });
    expect(stale.status).toBe(403);
    expect(await stale.text()).toMatch(/sign in again/i);

    ownerCookie = await signIn("owner@example.com");
    const { device, setupCode } = await enroll();
    expect(setupCode).toMatch(/^mgydl_/);

    const [row] = await db
      .select()
      .from(sharedDeviceTable)
      .where(eq(sharedDeviceTable.id, device.id));
    expect(row?.secretHash).toBeNull();
    expect(row?.setupCodeHash).not.toBe(setupCode);

    const list = await request(
      `/api/shared-device/workspace/${workspaceId}`,
      ownerCookie,
    );
    expect(list.status).toBe(200);
    const listed = (await list.json()) as {
      devices: Array<{ id: string; enrolled: boolean }>;
      settings: { enabled: boolean };
    };
    expect(listed.settings.enabled).toBe(false);
    expect(listed.devices).toEqual([
      expect.objectContaining({ id: device.id, enrolled: false }),
    ]);
    expect(JSON.stringify(listed)).not.toContain(setupCode);

    // Members can't even list them.
    expect(
      (
        await request(
          `/api/shared-device/workspace/${workspaceId}`,
          workerCookie,
        )
      ).status,
    ).toBe(403);

    const [audit] = await db
      .select()
      .from(auditLogTable)
      .where(eq(auditLogTable.action, "shared_device.enrolled"));
    expect(audit?.actorUserId).toBe(owner.id);
  });

  it("turns a browser into the device once, signing out whoever was there", async () => {
    const { setupCode } = await enroll();
    const adminBrowser = new Jar(await signIn("owner@example.com"));
    const signedIn = adminBrowser.header;

    const redeemed = adminBrowser.take(
      await authPost(
        app,
        "/shared-device/redeem",
        { code: setupCode },
        { cookie: signedIn },
      ),
    );
    expect(redeemed.status).toBe(200);
    expect(adminBrowser.value("shared_device")).toMatch(/^mgyd_/);
    // The admin's session in that browser ended.
    const session = await request("/api/auth/get-session", signedIn);
    expect(await session.json()).toBeNull();

    const again = await authPost(app, "/shared-device/redeem", {
      code: setupCode,
    });
    expect(again.status).toBe(400);

    const lockScreen = await request(
      "/api/shared-device/device",
      adminBrowser.header,
    );
    expect(lockScreen.status).toBe(200);
    expect(await lockScreen.json()).toMatchObject({
      device: { name: "Line 3 tablet", workspaceName: "Plant" },
      enabled: false,
      people: [],
    });
    expect((await app.request("/api/shared-device/device")).status).toBe(401);
  });

  it("stores PINs like passwords and refuses easy ones", async () => {
    expect((await setPin(workerCookie, "123456")).status).toBe(400);
    expect((await setPin(workerCookie, "48291")).status).toBe(400);
    expect(
      (
        await request("/api/shared-device/pin/badge", workerCookie, {
          method: "PUT",
          body: { badgeCode: "EMP-1" },
        })
      ).status,
    ).toBe(409);

    const set = await setPin(workerCookie);
    expect(set.status).toBe(200);
    expect(await set.json()).toMatchObject({ hasPin: true, hasBadge: false });
    const [row] = await db
      .select()
      .from(userDevicePinTable)
      .where(eq(userDevicePinTable.userId, worker.id));
    expect(row?.pinHash).not.toContain(PIN);
    expect(
      row?.pinHash.startsWith("$argon2id$") ||
        row?.pinHash.startsWith("$bcrypt"),
    ).toBe(true);

    const key = await createApiKey(worker);
    const viaKey = await app.request("/api/shared-device/pin", {
      method: "PUT",
      headers: { ...key.headers, "content-type": "application/json" },
      body: JSON.stringify({ pin: "739164" }),
    });
    expect(viaKey.status).toBe(403);
  });

  it("unlocks with the device, the policy and the right PIN only", async () => {
    expect((await setPin(workerCookie)).status).toBe(200);
    const { browser } = await deviceBrowser();

    const off = await unlock(browser, { userId: worker.id, pin: PIN });
    expect(off.status).toBe(403);

    await enable();
    const screen = (await (
      await request("/api/shared-device/device", browser.header)
    ).json()) as {
      people: Array<{ id: string; name: string }>;
    };
    expect(screen.people).toEqual([{ id: worker.id, name: "Wanda Worker" }]);

    expect(
      (await unlock(browser, { userId: worker.id, pin: "739164" })).status,
    ).toBe(401);
    // Not the device: no device cookie.
    expect(
      (
        await authPost(app, "/shared-device/unlock", {
          userId: worker.id,
          pin: PIN,
        })
      ).status,
    ).toBe(401);
    // Someone without a PIN, or outside the workspace, answers the same.
    expect((await unlock(browser, { userId: owner.id, pin: PIN })).status).toBe(
      401,
    );

    const unlocked = await unlock(browser, { userId: worker.id, pin: PIN });
    expect(unlocked.status).toBe(200);
    expect(await unlocked.json()).toMatchObject({
      user: { id: worker.id, name: "Wanda Worker" },
      workspaceId,
      floor: false,
    });
    expect(browser.value("session_token")).toMatch(/^mgys_/);

    const me = await request("/api/auth/get-session", browser.header);
    expect(((await me.json()) as { user: { id: string } }).user.id).toBe(
      worker.id,
    );

    const info = await request("/api/shared-device/session", browser.header);
    expect(info.status).toBe(200);
    expect(await info.json()).toMatchObject({
      device: { name: "Line 3 tablet", location: "Line 3" },
      workspaceId,
      idleMinutes: 2,
    });

    const projects = await request(
      `/api/project?workspaceId=${workspaceId}`,
      browser.header,
    );
    expect(projects.status).toBe(200);
    const ids = ((await projects.json()) as Array<{ id: string }>).map(
      (p) => p.id,
    );
    expect(ids).toEqual(expect.arrayContaining([lineProject, dockProject]));
    expect(ids).not.toContain(restrictedProject);

    const [audit] = await db
      .select()
      .from(auditLogTable)
      .where(eq(auditLogTable.action, "shared_device.unlocked"));
    expect(audit?.actorUserId).toBe(worker.id);

    // With Production on, the device opens on the shop floor.
    await db.insert(workspaceAppTable).values({
      workspaceId,
      appKey: "production",
      enabled: true,
    });
    const again = await unlock(browser, { userId: worker.id, pin: PIN });
    expect(await again.json()).toMatchObject({ floor: true });
  });

  it("picks a person by badge but still asks for their PIN", async () => {
    await setPin(workerCookie);
    const badge = await request("/api/shared-device/pin/badge", workerCookie, {
      method: "PUT",
      body: { badgeCode: "EMP-00042" },
    });
    expect(badge.status).toBe(200);
    await enable();
    const { browser } = await deviceBrowser();

    const found = await request(
      "/api/shared-device/device/badge",
      browser.header,
      {
        method: "POST",
        body: { badgeCode: " EMP-00042\n" },
      },
    );
    expect(found.status).toBe(200);
    expect(await found.json()).toEqual({
      person: { id: worker.id, name: "Wanda Worker" },
    });
    expect(
      (
        await request("/api/shared-device/device/badge", browser.header, {
          method: "POST",
          body: { badgeCode: "EMP-99999" },
        })
      ).status,
    ).toBe(404);

    expect(
      (await unlock(browser, { badgeCode: "EMP-00042", pin: "000001" })).status,
    ).toBe(401);
    expect(
      (await unlock(browser, { badgeCode: "EMP-00042", pin: PIN })).status,
    ).toBe(200);
    // A badge alone is not a request the server accepts.
    expect((await unlock(browser, { badgeCode: "EMP-00042" })).status).toBe(
      400,
    );
  });

  it("keeps a device session out of account, keys, admin and other workspaces", async () => {
    const { browser } = await unlockedWorker();
    const cookie = browser.header;

    for (const [method, path] of [
      ["GET", "/api/api-key"],
      ["GET", "/api/user/security"],
      ["GET", "/api/notification"],
      ["GET", "/api/shared-device/pin"],
      ["GET", `/api/shared-device/workspace/${workspaceId}`],
      ["GET", "/api/instance-admin/users"],
      ["GET", `/api/audit-log?workspaceId=${workspaceId}`],
    ] as const) {
      expect(
        (await request(path, cookie, { method })).status,
        `${method} ${path}`,
      ).toBe(403);
    }
    expect(
      (
        await request("/api/shared-device/pin", cookie, {
          method: "PUT",
          body: { pin: "739164" },
        })
      ).status,
    ).toBe(403);

    // Better Auth's own account and workspace routes.
    expect(
      (
        await authPost(
          app,
          "/change-password",
          { currentPassword: PASSWORD, newPassword: "another long passphrase" },
          { cookie },
        )
      ).status,
    ).toBe(403);
    expect(
      (await authPost(app, "/api-key/create", { name: "x" }, { cookie }))
        .status,
    ).toBe(403);
    expect((await request("/api/auth/list-sessions", cookie)).status).toBe(403);
    expect(
      (
        await authPost(
          app,
          "/organization/set-active",
          { organizationId: otherWorkspaceId },
          { cookie },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await authPost(
          app,
          "/organization/set-active",
          { organizationId: workspaceId },
          { cookie },
        )
      ).status,
    ).toBe(200);
    const orgs = await request("/api/auth/organization/list", cookie);
    expect(
      ((await orgs.json()) as Array<{ id: string }>).map((o) => o.id),
    ).toEqual([workspaceId]);
    expect(
      (
        await request(
          `/api/auth/organization/get-full-organization?organizationId=${otherWorkspaceId}`,
          cookie,
        )
      ).status,
    ).toBe(403);

    // The other workspace the worker belongs to reads as missing.
    expect(
      (await request(`/api/project?workspaceId=${otherWorkspaceId}`, cookie))
        .status,
    ).toBe(404);
    expect(
      (await request(`/api/task/tasks/${otherProject}`, cookie)).status,
    ).toBe(404);
    // A restricted project they can't see stays hidden.
    expect(
      (await request(`/api/task/tasks/${restrictedProject}`, cookie)).status,
    ).toBe(404);
    // No settings, and no deleting.
    expect(
      (
        await request(`/api/workspace/${workspaceId}/settings`, cookie, {
          method: "PUT",
          body: { name: "Renamed" },
        })
      ).status,
    ).toBe(403);
    const permissions = await request(
      `/api/workspace/${workspaceId}/permissions`,
      cookie,
    );
    expect(permissions.status).toBe(200);

    expect(
      (await request(`/api/task/tasks/${lineProject}`, cookie)).status,
    ).toBe(200);
  });

  it("holds only together with the device's own cookie", async () => {
    const { browser } = await unlockedWorker();
    const token = browser.value("session_token")?.split(".")[0] ?? "";

    const bearer = await app.request(
      `/api/project?workspaceId=${workspaceId}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    expect(bearer.status).toBe(401);

    const copied = await request(
      `/api/project?workspaceId=${workspaceId}`,
      browser.without("shared_device").header,
    );
    expect(copied.status).toBe(401);
    // A copied session is burnt, not just refused.
    expect(await deviceSessions(worker.id)).toHaveLength(0);
    expect(
      (await request(`/api/project?workspaceId=${workspaceId}`, browser.header))
        .status,
    ).toBe(401);
  });

  it("refuses a device session however its cookie or token is written", async () => {
    const { browser } = await unlockedWorker();
    const sessionValue = () =>
      /session_token=([^;]+)/.exec(browser.header)?.[1] ?? "";
    // Better Auth reads each of these as the device session; so must every
    // check in front of it.
    const rewrites = [
      (value: string) => `"${value}"`,
      (value: string) => value.replace("mgys_", "mgys%5F"),
      (value: string) => `"${value.replace("mgys_", "mgys%5F")}"`,
    ];

    for (const rewrite of rewrites) {
      const value = sessionValue();
      expect(value).toMatch(/^mgys_/);
      const cookie = browser.header.replace(
        `session_token=${value}`,
        `session_token=${rewrite(value)}`,
      );
      for (const [path, body] of [
        ["/api-key/create", { name: "forever" }],
        ["/update-user", { name: "Someone else" }],
        [
          "/change-password",
          {
            currentPassword: PASSWORD,
            newPassword: "another long passphrase",
          },
        ],
        [
          "/organization/create",
          { name: "Mine", slug: `mine-${randomUUID()}` },
        ],
      ] as const) {
        const response = await authPost(app, path, body, { cookie });
        expect(response.status, `${path} with ${cookie}`).toBe(403);
      }
      expect((await request("/api/auth/list-sessions", cookie)).status).toBe(
        403,
      );
      expect((await request("/api/api-key", cookie)).status).toBe(403);
      // With the device's cookie it reads itself, as the web app needs.
      const own = await request("/api/auth/get-session", cookie);
      expect(
        ((await own.json()) as { user: { id: string } } | null)?.user.id,
      ).toBe(worker.id);
      // Without it, it reads as signed out, and the session ends.
      const alone = cookie.replace(/[^;\s]*shared_device=[^;]*(;\s*)?/, "");
      const session = await request("/api/auth/get-session", alone);
      expect(await session.json()).toBeNull();
      expect(await deviceSessions(worker.id)).toHaveLength(0);
      expect(
        (await unlock(browser, { userId: worker.id, pin: PIN })).status,
      ).toBe(200);
    }
    expect(
      await db
        .select()
        .from(schema.apikeyTable)
        .where(eq(schema.apikeyTable.referenceId, worker.id)),
    ).toHaveLength(0);

    // An encoded token as a Bearer: refused by the API and by Better Auth's
    // routes alike.
    const token = decodeURIComponent(sessionValue());
    const encoded = `Bearer ${encodeURIComponent(token).replace("mgys_", "mgys%5F")}`;
    const bearer = await app.request(
      `/api/project?workspaceId=${workspaceId}`,
      { headers: { Authorization: encoded } },
    );
    expect(bearer.status).toBe(401);
    expect(
      (
        await authPost(
          app,
          "/api-key/create",
          { name: "forever" },
          { Authorization: encoded },
        )
      ).status,
    ).toBe(401);
  });

  it("limits the device to its projects", async () => {
    const { browser, deviceId } = await unlockedWorker({
      name: "Dock tablet",
      projectIds: [lineProject],
    });
    expect(
      (await request(`/api/task/tasks/${lineProject}`, browser.header)).status,
    ).toBe(200);
    expect(
      (await request(`/api/task/tasks/${dockProject}`, browser.header)).status,
    ).toBe(404);
    const projects = await request(
      `/api/project?workspaceId=${workspaceId}`,
      browser.header,
    );
    expect(
      ((await projects.json()) as Array<{ id: string }>).map((p) => p.id),
    ).toEqual([lineProject]);
    expect(
      (await request(`/api/workspace/${workspaceId}/members`, browser.header))
        .status,
    ).toBe(200);

    // Workspace-wide reads narrow to the device's projects, or are refused.
    const [dockTask] = await db
      .insert(schema.taskTable)
      .values({
        projectId: dockProject,
        title: "Dock secret",
        status: "to-do",
        number: await claimTaskNumber(dockProject),
        createdBy: owner.id,
      })
      .returning();
    if (!dockTask) throw new Error("no task");
    await db.insert(schema.timeEntryTable).values({
      taskId: dockTask.id,
      userId: worker.id,
      startTime: new Date(),
    });
    const runningPath = `/api/time-entry/running?workspaceId=${workspaceId}`;
    type Running = { entry: { taskTitle: string } | null };
    const atDesk = await request(runningPath, workerCookie);
    expect(((await atDesk.json()) as Running).entry?.taskTitle).toBe(
      "Dock secret",
    );
    const onDevice = await request(runningPath, browser.header);
    expect(onDevice.status).toBe(200);
    expect(((await onDevice.json()) as Running).entry).toBeNull();
    expect(
      (
        await request(
          `/api/task/by-key/${workspaceId}/DCK-${dockTask.number}`,
          browser.header,
        )
      ).status,
    ).toBe(403);
    expect(
      (await request(`/api/view?workspaceId=${workspaceId}`, browser.header))
        .status,
    ).toBe(403);
    expect(
      (await request(`/api/label/workspace/${workspaceId}`, browser.header))
        .status,
    ).toBe(200);

    // A rename keeps the person unlocked; a new project limit signs them out.
    const renamed = await request(
      `/api/shared-device/${deviceId}`,
      ownerCookie,
      {
        method: "PATCH",
        body: { name: "Dock tablet 2" },
      },
    );
    expect(renamed.status).toBe(200);
    expect(await deviceSessions(worker.id)).toHaveLength(1);
    const widened = await request(
      `/api/shared-device/${deviceId}`,
      ownerCookie,
      {
        method: "PATCH",
        body: { projectIds: [lineProject, dockProject] },
      },
    );
    expect(widened.status).toBe(200);
    expect(await deviceSessions(worker.id)).toHaveLength(0);
    expect(
      (await request(`/api/project?workspaceId=${workspaceId}`, browser.header))
        .status,
    ).toBe(401);
  });

  it("reports a machine problem from the floor, inside the device's projects", async () => {
    await db.insert(workspaceAppTable).values({
      workspaceId,
      appKey: "maintenance",
      enabled: true,
      enabledBy: owner.id,
    });
    const base = `/api/maintenance/workspace/${workspaceId}`;
    const pickProject = async (requestProjectId: string) => {
      const response = await request(`${base}/settings`, ownerCookie, {
        method: "PUT",
        body: { requestProjectId },
      });
      expect(response.status, await response.clone().text()).toBe(200);
    };
    await pickProject(lineProject);
    const { browser } = await unlockedWorker({
      name: "Line tablet",
      projectIds: [lineProject],
    });
    const report = () =>
      request(`${base}/requests`, browser.header, {
        method: "POST",
        body: { title: "Belt slips" },
      });
    const sent = await report();
    expect(sent.status, await sent.clone().text()).toBe(200);
    const order = (await sent.json()) as {
      id: string;
      allowedActions: string[];
    };
    // Reading it back is fine; changing the record is office work.
    expect(order.allowedActions).toEqual([]);
    expect(
      (await request(`/api/maintenance/orders/${order.id}`, browser.header))
        .status,
    ).toBe(200);
    const patch = await request(
      `/api/maintenance/orders/${order.id}`,
      browser.header,
      { method: "PATCH", body: { impact: "down" } },
    );
    expect(patch.status).toBe(403);
    // An order outside the device's projects is neither listed nor opened.
    const office = await request("/api/maintenance/orders", ownerCookie, {
      method: "POST",
      body: { projectId: dockProject, title: "Dock door" },
    });
    expect(office.status, await office.clone().text()).toBe(200);
    const dockOrder = (await office.json()) as { id: string };
    const list = (await (
      await request(`${base}/orders`, browser.header)
    ).json()) as { items: { id: string }[] };
    expect(list.items.map((item) => item.id)).toEqual([order.id]);
    expect(
      (await request(`/api/maintenance/orders/${dockOrder.id}`, browser.header))
        .status,
    ).toBe(404);
    // Reports that go to a project the device can't reach are off for it.
    await pickProject(dockProject);
    expect((await report()).status).toBe(404);
    const settings = await request(`${base}/settings`, browser.header);
    expect(await settings.json()).toEqual({
      requestProjectId: null,
      requestProjectName: null,
    });
  });

  describe("at an operation of the Production app", () => {
    /** The plant is the scene's workspace; the worker joins it as `role`. */
    async function operationOnDevice(
      role: string,
      device: (scene: {
        projectId: string;
        other: string;
      }) => Record<string, unknown> = () => ({ name: "Saw tablet" }),
    ) {
      const scene = await floorScene();
      // From here on people sign in for real.
      vi.restoreAllMocks();
      workspaceId = scene.workspaceId;
      await db.insert(schema.workspaceUserTable).values([
        { workspaceId, userId: owner.id, role: "owner", joinedAt: new Date() },
        { workspaceId, userId: worker.id, role, joinedAt: new Date() },
      ]);
      await db
        .insert(workspaceAppTable)
        .values({ workspaceId, appKey: "inventory", enabled: true })
        .onConflictDoNothing();
      const other = await createProjectFixture({
        workspaceId,
        name: "Other line",
        slug: "OTH",
      });
      const [material] = await db
        .select()
        .from(workOrderMaterialTable)
        .where(eq(workOrderMaterialTable.workOrderId, scene.first.id));
      if (!material) throw new Error("no material");
      const { browser } = await unlockedWorker(
        device({ projectId: scene.project.id, other: other.project.id }),
      );
      const api = `/api/production/${workspaceId}`;
      const operation = `${api}/operations/${scene.first.cut}`;
      const tap = (method: string, path: string, body?: unknown) =>
        request(path, browser.header, { method, body });
      return {
        scene,
        api,
        operation,
        tap,
        extras: () => tap("GET", `${operation}/extras`),
        ask: () =>
          tap("POST", `${operation}/material-requests`, {
            itemId: material.itemId,
            quantity: "5",
          }),
        scrap: () =>
          tap("POST", `${operation}/part-scrap`, {
            materialId: material.id,
            quantity: "1",
            note: "Torn seal",
          }),
      };
    }
    type AtOperation = Awaited<ReturnType<typeof operationOnDevice>>;
    const statuses = async (s: AtOperation) => [
      (await s.extras()).status,
      (await s.ask()).status,
      (await s.scrap()).status,
    ];
    const nothingSaved = async () => {
      expect(await db.select().from(materialRequestTable)).toEqual([]);
      expect(await db.select().from(workOrderPartScrapTable)).toEqual([]);
    };

    it("asks for material and scraps parts as the person, and no more", async () => {
      // An owner, so that every refusal below is the device's.
      const s = await operationOnDevice("owner");
      expect(await statuses(s)).toEqual([200, 200, 200]);
      const [asked] = await db.select().from(materialRequestTable);
      expect(asked).toMatchObject({ status: "open", requestedBy: worker.id });
      const [scrapped] = await db.select().from(workOrderPartScrapTable);
      expect(scrapped).toMatchObject({
        note: "Torn seal",
        recordedBy: worker.id,
      });
      const text = await (await s.extras()).text();
      expect(text).toContain("Torn seal");
      expect(text).not.toMatch(/"[A-Za-z]*(?:cost|rate|price)[A-Za-z]*":/i);

      for (const [method, path] of [
        ["POST", `${s.operation}/outside`],
        ["DELETE", `${s.operation}/outside`],
        ["POST", `${s.operation}/instruction/accept`],
        ["POST", `${s.operation}/reworks/x/apply`],
        ["POST", `${s.api}/batches`],
        ["POST", `${s.api}/batches/x/cancel`],
        ["GET", `${s.api}/material-requests`],
        ["POST", `${s.api}/material-requests/${asked?.id}/deliver`],
        ["POST", `${s.api}/material-requests/${asked?.id}/cancel`],
        [
          "POST",
          `${s.api}/orders/${s.scene.first.id}/part-scrap/${scrapped?.id}/reverse`,
        ],
        ["POST", `${s.api}/units/x/convert`],
      ] as const) {
        const answer = await s.tap(
          method,
          path,
          method === "POST" ? {} : undefined,
        );
        expect([method, path, answer.status]).toEqual([method, path, 403]);
      }
      // The batch an operation runs in is worked here, not planned here.
      expect((await s.tap("GET", `${s.api}/batches`)).status).toBe(200);
      for (const step of ["start", "finish"]) {
        const answer = await s.tap("POST", `${s.api}/batches/x/${step}`, {});
        expect(answer.status, step).not.toBe(403);
      }
    });

    it("keeps to the rights of the person who unlocked it", async () => {
      const s = await operationOnDevice("viewer");
      // A viewer reads work orders and reports nothing.
      expect(await statuses(s)).toEqual([200, 403, 403]);
      const become = (role: string) =>
        db
          .update(schema.workspaceUserTable)
          .set({ role })
          .where(
            and(
              eq(schema.workspaceUserTable.workspaceId, workspaceId),
              eq(schema.workspaceUserTable.userId, worker.id),
            ),
          );
      await db.insert(workspaceRoleTable).values({
        workspaceId,
        role: "visitor",
        permission: JSON.stringify({
          workspace: ["read"],
          project: ["read"],
          task: ["read"],
        }),
      });
      await become("visitor");
      expect(await statuses(s)).toEqual([403, 403, 403]);

      // A project role below the workspace role holds on the device too.
      await become("member");
      const projectId = s.scene.project.id;
      await db
        .update(schema.projectTable)
        .set({ visibility: "restricted" })
        .where(eq(schema.projectTable.id, projectId));
      expect(await statuses(s)).toEqual([404, 404, 404]);
      await db
        .insert(projectMemberTable)
        .values({ projectId, userId: worker.id, role: "viewer" });
      expect(await statuses(s)).toEqual([200, 403, 403]);
      await nothingSaved();
      await db
        .update(projectMemberTable)
        .set({ role: "member" })
        .where(eq(projectMemberTable.projectId, projectId));
      expect(await statuses(s)).toEqual([200, 200, 200]);
    });

    it("finds only operations of the device's projects", async () => {
      const s = await operationOnDevice("owner", ({ other }) => ({
        name: "Other tablet",
        projectIds: [other],
      }));
      expect(await statuses(s)).toEqual([404, 404, 404]);
      await nothingSaved();
    });
  });

  it("gives an instance admin no admin reach on a device", async () => {
    // The owner signed up first, so they are the instance admin.
    expect((await setPin(ownerCookie, "739164")).status).toBe(200);
    await enable();
    const { browser } = await deviceBrowser();
    expect(
      (await unlock(browser, { userId: owner.id, pin: "739164" })).status,
    ).toBe(200);

    // Instance admins otherwise reach every workspace.
    expect(
      (
        await request(
          `/api/project?workspaceId=${otherWorkspaceId}`,
          ownerCookie,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          `/api/project?workspaceId=${otherWorkspaceId}`,
          browser.header,
        )
      ).status,
    ).toBe(404);
    expect(
      (await request("/api/instance-admin/users", browser.header)).status,
    ).toBe(403);
    const caps = await request(
      `/api/workspace/${workspaceId}/permissions`,
      browser.header,
    );
    const body = JSON.stringify(await caps.json());
    expect(body).not.toMatch(/"manage_settings":true|"canManageSettings":true/);
  });

  it("keeps the person as the author, with the device as a hint", async () => {
    const { browser, deviceId } = await unlockedWorker();
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: lineProject,
        title: "Check torque",
        status: "to-do",
        number: 901,
      })
      .returning();
    const comment = await request(`/api/comment/${task?.id}`, browser.header, {
      method: "POST",
      body: { content: "Torque checked at 40 Nm" },
    });
    expect(comment.status).toBe(200);
    const [row] = await db
      .select()
      .from(schema.activityTable)
      .where(
        and(
          eq(schema.activityTable.taskId, task?.id ?? ""),
          eq(schema.activityTable.type, "comment"),
        ),
      );
    expect(row?.userId).toBe(worker.id);
    expect(row?.eventData).toMatchObject({
      sharedDevice: { id: deviceId, name: "Line 3 tablet" },
    });

    // The same person signed in normally leaves no device hint.
    const normal = await request(`/api/comment/${task?.id}`, workerCookie, {
      method: "POST",
      body: { content: "From my desk" },
    });
    const normalId = ((await normal.json()) as { id: string }).id;
    const [plain] = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.id, normalId));
    expect(
      (plain?.eventData as Record<string, unknown> | null)?.sharedDevice,
    ).toBeUndefined();
  });

  it("records and signs off inspections but leaves checklists alone", async () => {
    await db
      .update(schema.projectTable)
      .set({ inspectionsEnabled: true })
      .where(eq(schema.projectTable.id, lineProject));
    const definition = {
      name: "Press pre-shift",
      sections: [
        {
          id: "checks",
          title: "Checks",
          items: [
            { id: "guard", kind: "pass_fail", label: "Guard", required: true },
            { id: "hours", kind: "number", label: "Hours", required: true },
          ],
        },
      ],
    };
    const created = await request(
      `/api/inspection/project/${lineProject}/checklists`,
      ownerCookie,
      { method: "POST", body: definition },
    );
    expect(created.status, await created.clone().text()).toBe(200);
    const checklist = (await created.json()) as { id: string };
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: lineProject,
        title: "Press 4 shift check",
        status: "to-do",
        number: await claimTaskNumber(lineProject),
        createdBy: owner.id,
      })
      .returning();

    const { browser } = await unlockedWorker();
    const base = "/api/inspection";
    expect(
      (
        await request(
          `${base}/project/${lineProject}/checklists`,
          browser.header,
        )
      ).status,
    ).toBe(200);
    expect(
      (await request(`${base}/checklist/${checklist.id}`, browser.header))
        .status,
    ).toBe(200);

    const started = await request(`${base}/task/${task?.id}`, browser.header, {
      method: "POST",
      body: { checklistId: checklist.id, start: true },
    });
    expect(started.status, await started.clone().text()).toBe(200);
    const run = (await started.json()) as { id: string };
    for (const [itemId, answer] of [
      ["guard", { result: "pass" }],
      ["hours", { numberValue: 1200 }],
    ] as const) {
      const answered = await request(
        `${base}/run/${run.id}/items/${itemId}`,
        browser.header,
        { method: "PUT", body: answer },
      );
      expect(answered.status, await answered.clone().text()).toBe(200);
    }
    const done = await request(
      `${base}/run/${run.id}/complete`,
      browser.header,
      {
        method: "POST",
        body: { statement: "I performed this inspection." },
      },
    );
    expect(done.status, await done.clone().text()).toBe(200);
    expect(await done.json()).toMatchObject({
      status: "completed",
      signOff: { by: { id: worker.id } },
    });
    expect(
      (await request(`${base}/run/${run.id}`, browser.header)).status,
    ).toBe(200);
    expect(
      (await request(`${base}/task/${task?.id}`, browser.header)).status,
    ).toBe(200);

    // A signed-off run stays; an unfinished one of their own can go.
    expect(
      (
        await request(`${base}/run/${run.id}`, browser.header, {
          method: "DELETE",
        })
      ).status,
    ).toBe(409);
    const second = await request(`${base}/task/${task?.id}`, browser.header, {
      method: "POST",
      body: { checklistId: checklist.id, start: true },
    });
    const unfinished = (await second.json()) as { id: string };
    expect(
      (
        await request(`${base}/run/${unfinished.id}`, browser.header, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);

    // Checklist definitions and exports stay off the device.
    const refused = [
      [`${base}/project/${lineProject}/checklists`, "POST", definition],
      [`${base}/checklist/${checklist.id}`, "PATCH", { name: "Renamed" }],
      [`${base}/checklist/${checklist.id}`, "DELETE", undefined],
      [`${base}/project/${lineProject}/runs/export`, "GET", undefined],
    ] as const;
    for (const [path, method, body] of refused) {
      expect(
        (await request(path, browser.header, { method, body })).status,
        `${method} ${path}`,
      ).toBe(403);
    }
  });

  it("locks a person out after repeated wrong PINs, and the device after many", async () => {
    expect((await setPin(workerCookie)).status).toBe(200);
    await enable();
    const { browser } = await deviceBrowser();

    for (let i = 0; i < 5; i += 1) {
      expect(
        (await unlock(browser, { userId: worker.id, pin: "739164" })).status,
      ).toBe(401);
    }
    const locked = await unlock(browser, { userId: worker.id, pin: PIN });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    const [audit] = await db
      .select()
      .from(auditLogTable)
      .where(eq(auditLogTable.action, "shared_device.locked_out"));
    expect(audit).toBeDefined();

    // Spread over many names, the device itself locks.
    resetSignInLockoutMemory();
    for (let i = 0; i < 5; i += 1) {
      expect(
        (await unlock(browser, { userId: `nobody-${i}`, pin: "739164" }))
          .status,
      ).toBe(401);
    }
    expect(
      (await unlock(browser, { userId: "nobody-6", pin: "739164" })).status,
    ).toBe(429);
  });

  it("keeps the device's wrong PINs when someone else gets theirs right", async () => {
    expect((await setPin(workerCookie)).status).toBe(200);
    expect((await setPin(ownerCookie, "730518")).status).toBe(200);
    await enable();
    const { browser } = await deviceBrowser();

    for (let i = 0; i < 4; i += 1) {
      expect(
        (await unlock(browser, { userId: `nobody-${i}`, pin: "739164" }))
          .status,
      ).toBe(401);
    }
    // An insider unlocking as themselves doesn't buy more guesses.
    expect(
      (await unlock(browser, { userId: owner.id, pin: "730518" })).status,
    ).toBe(200);
    expect(
      (await unlock(browser, { userId: "nobody-5", pin: "739164" })).status,
    ).toBe(401);
    expect(
      (await unlock(browser, { userId: "nobody-6", pin: "739164" })).status,
    ).toBe(429);
  });

  it("caps a person's and a device's wrong PINs for the day", async () => {
    expect((await setPin(workerCookie)).status).toBe(200);
    await enable();
    const { browser } = await deviceBrowser();
    // The short waits forgotten, as if the guesses were spread over hours.
    const spread = () => {
      resetSignInLockoutMemory();
      resetRateLimitMemory();
    };

    for (let i = 0; i < PERSON_DAILY_FAILURES; i += 1) {
      if (i % 4 === 0) spread();
      expect(
        (await unlock(browser, { userId: worker.id, pin: "739164" })).status,
      ).toBe(401);
    }
    spread();
    // Even the right PIN waits for tomorrow.
    const capped = await unlock(browser, { userId: worker.id, pin: PIN });
    expect(capped.status).toBe(429);
    expect(Number(capped.headers.get("retry-after"))).toBeGreaterThan(
      23 * 60 * 60,
    );
    const audits = await db
      .select()
      .from(auditLogTable)
      .where(eq(auditLogTable.action, "shared_device.locked_out"));
    const reasons = audits.map(
      (row) => (row.metadata as { reason?: string; scope?: string }) ?? {},
    );
    expect(reasons).toContainEqual(
      expect.objectContaining({ scope: "person", reason: "sustained" }),
    );
    expect(reasons).toContainEqual(
      expect.objectContaining({ scope: "person", reason: "daily_limit" }),
    );
    // A new PIN, chosen from their own account, starts them afresh.
    expect((await setPin(workerCookie, "604913")).status).toBe(200);
    expect(
      (await unlock(browser, { userId: worker.id, pin: "604913" })).status,
    ).toBe(200);

    // The device's own day, spread over many names. So far it counted the
    // worker's wrong PINs and the attempt their cap refused; the success
    // gave its own attempt back.
    for (let i = PERSON_DAILY_FAILURES + 1; i < DEVICE_DAILY_FAILURES; i += 1) {
      if (i % 4 === 0) spread();
      expect(
        (await unlock(browser, { userId: `nobody-${i}`, pin: "739164" }))
          .status,
        `attempt ${i}`,
      ).toBe(401);
    }
    spread();
    expect(
      (await unlock(browser, { userId: worker.id, pin: "604913" })).status,
    ).toBe(429);
    const deviceAudits = await db
      .select()
      .from(auditLogTable)
      .where(eq(auditLogTable.action, "shared_device.locked_out"));
    expect(
      deviceAudits.map((row) => row.metadata as Record<string, unknown>),
    ).toContainEqual(
      expect.objectContaining({ scope: "device", reason: "daily_limit" }),
    );
  });

  it("locks people out when the device is revoked or they leave", async () => {
    const first = await unlockedWorker();
    expect(await deviceSessions(worker.id)).toHaveLength(1);
    const revoke = await request(
      `/api/shared-device/${first.deviceId}`,
      ownerCookie,
      {
        method: "DELETE",
      },
    );
    expect(revoke.status).toBe(200);
    expect(await deviceSessions(worker.id)).toHaveLength(0);
    expect(
      (
        await request(
          `/api/project?workspaceId=${workspaceId}`,
          first.browser.header,
        )
      ).status,
    ).toBe(401);
    expect(
      (await request("/api/shared-device/device", first.browser.header)).status,
    ).toBe(401);

    const second = await deviceBrowser();
    expect(
      (await unlock(second.browser, { userId: worker.id, pin: PIN })).status,
    ).toBe(200);
    await afterWorkspaceMemberRemoved(workspaceId, worker.id, {
      byThemselves: false,
    });
    expect(await deviceSessions(worker.id)).toHaveLength(0);
    expect(
      (
        await request(
          `/api/project?workspaceId=${workspaceId}`,
          second.browser.header,
        )
      ).status,
    ).toBe(401);
  });

  it("moves a device to another browser with a new setup link", async () => {
    const { browser, deviceId } = await unlockedWorker();
    const link = (cookie: string, id = deviceId) =>
      request(`/api/shared-device/${id}/setup-link`, cookie, {
        method: "POST",
      });
    expect((await link(workerCookie)).status).toBe(403);
    expect((await link(browser.header)).status).toBe(403);
    expect((await link(ownerCookie, "nope")).status).toBe(404);
    const stranger = await signUpWithSession(app, "stranger@example.com");
    expect((await link(stranger.cookie)).status).toBe(404);

    const first = (await (await link(ownerCookie)).json()) as {
      setupCode: string;
    };
    const response = await link(ownerCookie);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { device, setupCode } = (await response.json()) as {
      device: { id: string };
      setupCode: string;
    };
    expect(device.id).toBe(deviceId);
    const [row] = await db
      .select()
      .from(sharedDeviceTable)
      .where(eq(sharedDeviceTable.id, deviceId));
    expect(row?.setupCodeHash).toBeTruthy();
    expect(row?.setupCodeHash).not.toBe(setupCode);
    // The old browser works until the link is used, and only the newest
    // link does.
    expect(
      (await request("/api/shared-device/device", browser.header)).status,
    ).toBe(200);
    expect(
      (await authPost(app, "/shared-device/redeem", { code: first.setupCode }))
        .status,
    ).toBe(400);
    const tablet = new Jar();
    expect(
      tablet.take(
        await authPost(app, "/shared-device/redeem", { code: setupCode }),
      ).status,
    ).toBe(200);
    expect(
      (await request("/api/shared-device/device", tablet.header)).status,
    ).toBe(200);
    expect(
      (await request("/api/shared-device/device", browser.header)).status,
    ).toBe(401);
    expect(await deviceSessions(worker.id)).toHaveLength(0);

    await db
      .update(schema.sessionTable)
      .set({ createdAt: new Date(Date.now() - 2 * 60 * 60_000) })
      .where(eq(schema.sessionTable.userId, owner.id));
    const stale = await link(ownerCookie);
    expect(stale.status).toBe(403);
    expect(await stale.text()).toMatch(/sign in again/i);
  });

  it("forgets the device in this browser and ends who was unlocked on it", async () => {
    const { browser, deviceId } = await unlockedWorker();
    const forget = (headers: Record<string, string>) =>
      authPost(app, "/shared-device/forget", {}, headers);
    const bearer = await forget({
      Authorization: `Bearer ${browser.value("session_token")}`,
    });
    expect(bearer.status).toBe(401);
    expect(await deviceSessions(worker.id)).toHaveLength(1);

    const used = browser.header;
    expect(browser.take(await forget({ cookie: used })).status).toBe(200);
    expect(browser.value("shared_device")).toBeNull();
    expect(browser.value("session_token")).toBeNull();
    expect(await deviceSessions(worker.id)).toHaveLength(0);
    expect(
      (await request(`/api/project?workspaceId=${workspaceId}`, used)).status,
    ).toBe(401);
    // Only this browser forgot: the device is still enrolled, and the
    // person's own sign-in elsewhere goes on.
    const [row] = await db
      .select()
      .from(sharedDeviceTable)
      .where(eq(sharedDeviceTable.id, deviceId));
    expect(row?.secretHash).toBeTruthy();
    expect((await request("/api/user/security", workerCookie)).status).toBe(
      200,
    );
    // Nothing to forget is fine too.
    expect((await forget({})).status).toBe(200);
  });

  it("locks people out when they remove their PIN or the workspace turns devices off", async () => {
    const { browser } = await unlockedWorker();
    expect(
      (
        await request("/api/shared-device/pin", workerCookie, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
    expect(await deviceSessions(worker.id)).toHaveLength(0);

    await setPin(workerCookie);
    expect(
      (await unlock(browser, { userId: worker.id, pin: PIN })).status,
    ).toBe(200);
    await enable({ enabled: false });
    expect(await deviceSessions(worker.id)).toHaveLength(0);
    expect(
      (await unlock(browser, { userId: worker.id, pin: PIN })).status,
    ).toBe(403);
  });

  it("locks an idle device and signs out on lock", async () => {
    const { browser } = await unlockedWorker();
    const cookie = browser.header;
    expect(
      (await request(`/api/project?workspaceId=${workspaceId}`, cookie)).status,
    ).toBe(200);

    await db
      .update(sharedDeviceSessionTable)
      .set({ lastSeenAt: new Date(Date.now() - 10 * 60_000) })
      .where(eq(sharedDeviceSessionTable.userId, worker.id));
    expect(
      (await request(`/api/project?workspaceId=${workspaceId}`, cookie)).status,
    ).toBe(401);
    expect(await deviceSessions(worker.id)).toHaveLength(0);

    // The sweep catches a device nobody touches.
    expect(
      (await unlock(browser, { userId: worker.id, pin: PIN })).status,
    ).toBe(200);
    await db
      .update(sharedDeviceSessionTable)
      .set({ lastSeenAt: new Date(Date.now() - 10 * 60_000) })
      .where(eq(sharedDeviceSessionTable.userId, worker.id));
    expect(await sweepIdleDeviceSessions()).toBe(1);
    expect(await deviceSessions(worker.id)).toHaveLength(0);

    // "Lock" is a sign-out that ends the session server-side.
    expect(
      (await unlock(browser, { userId: worker.id, pin: PIN })).status,
    ).toBe(200);
    const signOut = await authPost(
      app,
      "/sign-out",
      {},
      { cookie: browser.header },
    );
    expect(signOut.status).toBe(200);
    expect(await deviceSessions(worker.id)).toHaveLength(0);
  });

  it("leaves normal sessions and bearer tokens as they were", async () => {
    const session = await request("/api/auth/get-session", workerCookie);
    expect(((await session.json()) as { user: { id: string } }).user.id).toBe(
      worker.id,
    );
    expect((await request("/api/user/security", workerCookie)).status).toBe(
      200,
    );
    const token = (
      await db
        .select({ token: schema.sessionTable.token })
        .from(schema.sessionTable)
        .where(eq(schema.sessionTable.userId, worker.id))
    )[0]?.token;
    const bearer = await app.request(
      `/api/project?workspaceId=${workspaceId}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    expect(bearer.status).toBe(200);
  });

  it("works with a task's approvals and panels, but not its settings or integrations", async () => {
    const { browser } = await unlockedWorker();
    const cookie = browser.header;
    const task = await insertTask(lineProject, "Torque check");

    // The owner asks the worker, who decides on the device as themself.
    const asked = await request(
      `/api/task-approval/task/${task.id}`,
      ownerCookie,
      {
        method: "POST",
        body: { approverIds: [worker.id], reason: "Sign off the torque" },
      },
    );
    expect(asked.status).toBe(200);
    const read = await request(`/api/task-approval/task/${task.id}`, cookie);
    expect(read.status).toBe(200);
    const view = (await read.json()) as {
      current: { id: string } | null;
      can: { decide: boolean; reopen: boolean };
    };
    expect(view.can.decide).toBe(true);
    const decided = await request(
      `/api/task-approval/task/${task.id}/decision`,
      cookie,
      {
        method: "POST",
        body: { requestId: view.current?.id, decision: "approved" },
      },
    );
    expect(decided.status).toBe(200);
    expect(
      (
        await request(
          `/api/task-approval/project/${lineProject}/summary`,
          cookie,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          `/api/task-approval/mine?workspaceId=${workspaceId}`,
          cookie,
        )
      ).status,
    ).toBe(200);

    // A task's other panels.
    for (const path of [
      `/api/task-recurrence/${task.id}`,
      `/api/external-link/task/${task.id}`,
      `/api/project/access/mine?workspaceId=${workspaceId}`,
    ]) {
      expect((await request(path, cookie)).status, path).toBe(200);
    }
    // The request a task came from: this one came from none.
    const origin = await request(`/api/intake/task/${task.id}`, cookie);
    expect(await origin.text()).not.toMatch(/shared device/i);

    // Settings, reopening, integrations, publishing, billing, AI, feedback
    // and the roles list stay off the device.
    for (const [method, path, body] of [
      ["POST", `/api/task-approval/task/${task.id}/reopen`, { reason: "x" }],
      [
        "PUT",
        `/api/task-approval/project/${lineProject}/settings`,
        { columns: [] },
      ],
      ["GET", `/api/billing/${workspaceId}`],
      ["GET", `/api/github-integration/project/${lineProject}`],
      ["GET", `/api/gitea-integration/project/${lineProject}`],
      ["GET", `/api/publication/project/${lineProject}`],
      ["GET", `/api/coding-agent/task/${task.id}`],
      ["GET", `/api/ai/agents?workspaceId=${workspaceId}`],
      ["GET", "/api/feedback/config"],
      ["GET", `/api/intake/project/${lineProject}`],
      [
        "GET",
        `/api/auth/organization/list-roles?organizationId=${workspaceId}`,
      ],
    ] as const) {
      const response = await request(path, cookie, { method, body });
      expect(response.status, `${method} ${path}`).toBe(403);
      expect(await response.text()).toMatch(/shared device/i);
    }
  });

  it("shows the person's own task notifications of the device's workspace only", async () => {
    const { browser } = await unlockedWorker();
    const cookie = browser.header;
    const lineTask = await insertTask(lineProject, "Line task");
    const elsewhereTask = await insertTask(otherProject, "Elsewhere task");
    const mine = await notify(worker.id, "Line for Wanda", {
      taskId: lineTask.id,
      workspaceId,
    });
    const elsewhere = await notify(worker.id, "Office for Wanda", {
      taskId: elsewhereTask.id,
      workspaceId: otherWorkspaceId,
    });
    await notify(worker.id, "Account notice", null);
    await notify(owner.id, "Line for the owner", {
      taskId: lineTask.id,
      workspaceId,
    });

    const inboxPath = `/api/notification/inbox?workspaceId=${workspaceId}`;
    const atDesk = (await (
      await request(inboxPath, workerCookie)
    ).json()) as Inbox;
    expect(atDesk.items.map((item) => item.title).sort()).toEqual([
      "Account notice",
      "Line for Wanda",
    ]);
    const onDevice = await request(inboxPath, cookie);
    expect(onDevice.status).toBe(200);
    expect(
      ((await onDevice.json()) as Inbox).items.map((item) => item.title),
    ).toEqual(["Line for Wanda"]);
    const counts = await request(
      `/api/notification/counts?workspaceId=${workspaceId}`,
      cookie,
    );
    expect(counts.status).toBe(200);
    expect(((await counts.json()) as { unread: number }).unread).toBe(1);

    // Their own notification of another workspace is out of reach.
    expect(
      (
        await request(
          `/api/notification/inbox?workspaceId=${otherWorkspaceId}`,
          cookie,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await request(`/api/notification/${elsewhere.id}/read`, cookie, {
          method: "PATCH",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(`/api/notification/${mine.id}/read`, cookie, {
          method: "PATCH",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          `/api/notification/read-all?workspaceId=${workspaceId}`,
          cookie,
          { method: "PATCH" },
        )
      ).status,
    ).toBe(200);
    const [stillUnread] = await db
      .select({ isRead: schema.notificationTable.isRead })
      .from(schema.notificationTable)
      .where(eq(schema.notificationTable.id, elsewhere.id));
    expect(stillUnread?.isRead).toBe(false);

    // No list across workspaces, no clearing, no desktop alerts.
    for (const [method, path] of [
      ["GET", "/api/notification"],
      ["DELETE", `/api/notification/clear-all?workspaceId=${workspaceId}`],
      ["GET", `/api/notification/${mine.id}/desktop`],
    ] as const) {
      expect(
        (await request(path, cookie, { method })).status,
        `${method} ${path}`,
      ).toBe(403);
    }
  });

  it("narrows notifications and workspace reads to a limited device's projects", async () => {
    const { browser } = await unlockedWorker({
      name: "Line tablet",
      projectIds: [lineProject],
    });
    const cookie = browser.header;
    const lineTask = await insertTask(lineProject, "Line task");
    const dockTask = await insertTask(dockProject, "Dock task");
    await notify(worker.id, "Line for Wanda", {
      taskId: lineTask.id,
      workspaceId,
    });
    await notify(worker.id, "Dock for Wanda", {
      taskId: dockTask.id,
      workspaceId,
    });

    const inbox = await request(
      `/api/notification/inbox?workspaceId=${workspaceId}`,
      cookie,
    );
    expect(
      ((await inbox.json()) as Inbox).items.map((item) => item.title),
    ).toEqual(["Line for Wanda"]);

    // Workspace-wide reads that narrow to the device's projects.
    await db
      .insert(projectMemberTable)
      .values([
        { projectId: restrictedProject, userId: worker.id, role: "member" },
      ]);
    const rights = await request(
      `/api/project/access/mine?workspaceId=${workspaceId}`,
      cookie,
    );
    expect(rights.status).toBe(200);
    expect(
      ((await rights.json()) as { projects: Array<{ projectId: string }> })
        .projects,
    ).toEqual([]);
    expect(
      (
        await request(
          `/api/task-approval/mine?workspaceId=${workspaceId}`,
          cookie,
        )
      ).status,
    ).toBe(200);
    expect(
      (await request(`/api/task-approval/task/${dockTask.id}`, cookie)).status,
    ).toBe(404);
  });
});
