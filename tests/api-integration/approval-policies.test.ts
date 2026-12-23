import { eq, ne } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  requestRecordApproval,
  requiredApprovalsFor,
} from "../../apps/api/src/approval-policy/service";
import db, { schema } from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  changeRequestTable,
  floorOperatorTable,
  projectMemberTable,
  taskApprovalRequestTable,
  unitTable,
  workspaceAppTable,
  workspaceSignatureSettingsTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import decideApproval from "../../apps/api/src/task-approval/controllers/decide-approval";
import requestApproval from "../../apps/api/src/task-approval/controllers/request-approval";
import { createGroup } from "../../apps/api/src/workspace-group/service";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Approval policies: settings routes (workspace:manage_settings), the
// policy choice, and the request they start through the task-approval engine.

type User = typeof schema.userTable.$inferSelect;

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const admin = await addWorkspaceMember(workspace.id, "admin");
  const member = await addWorkspaceMember(workspace.id, "member");
  await db.insert(workspaceAppTable).values({
    workspaceId: workspace.id,
    appKey: "items",
    enabled: true,
    enabledBy: owner.id,
  });
  const { app } = createApp();
  const base = `/api/workspace/${workspace.id}/approval-policies`;
  const call = async (as: User, method: string, path = "", body?: unknown) => {
    mockAuthenticatedSession(as);
    return app.request(`${base}${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  return { owner, admin, member, workspace, call };
}

const policyBody = (overrides: Record<string, unknown> = {}) => ({
  recordType: "change_request",
  name: "Engineering releases",
  approverUserIds: [],
  approverRoles: ["admin"],
  ...overrides,
});

describe("approval policy routes", () => {
  it("lets owners create, list, change and delete policies", async () => {
    const s = await scene();
    const created = await s.call(
      s.owner,
      "POST",
      "",
      policyBody({
        approverUserIds: [s.member.id],
        requiredCount: 1,
      }),
    );
    expect(created.status).toBe(200);
    const policy = (await created.json()) as {
      id: string;
      approverUsers: { id: string }[];
    };
    expect(policy.approverUsers.map((user) => user.id)).toEqual([s.member.id]);

    const list = await s.call(s.admin, "GET");
    expect(list.status).toBe(200);
    const body = (await list.json()) as {
      policies: { id: string }[];
      recordTypes: { type: string; appEnabled: boolean }[];
    };
    expect(body.policies.map((p) => p.id)).toEqual([policy.id]);
    expect(body.recordTypes).toContainEqual(
      expect.objectContaining({ type: "change_request", appEnabled: true }),
    );

    const off = await s.call(s.owner, "PATCH", `/${policy.id}`, {
      active: false,
    });
    expect(off.status).toBe(200);
    expect(((await off.json()) as { active: boolean }).active).toBe(false);

    const removed = await s.call(s.owner, "DELETE", `/${policy.id}`);
    expect(removed.status).toBe(200);
    const gone = await s.call(s.owner, "DELETE", `/${policy.id}`);
    expect(gone.status).toBe(404);
  });

  it("refuses members, and policies of another workspace", async () => {
    const s = await scene();
    expect((await s.call(s.member, "GET")).status).toBe(403);
    expect((await s.call(s.member, "POST", "", policyBody())).status).toBe(403);

    const other = await createWorkspaceMember({ role: "owner" });
    const [foreign] = await db
      .insert(approvalPolicyTable)
      .values({
        workspaceId: other.workspace.id,
        recordType: "change_request",
        name: "Theirs",
        approverRoles: ["admin"],
      })
      .returning();
    const res = await s.call(s.owner, "PATCH", `/${foreign?.id}`, {
      name: "Mine",
    });
    expect(res.status).toBe(404);
  });

  it("validates approvers, counts, roles and totals", async () => {
    const s = await scene();
    const outsider = await createWorkspaceMember();
    const cases: Record<string, unknown>[] = [
      { approverRoles: [] },
      { approverRoles: [], approverUserIds: [s.member.id], requiredCount: 2 },
      { approverRoles: ["nonexistent"] },
      { approverRoles: ["guest"] },
      { approverRoles: [], approverUserIds: [outsider.user.id] },
      { minAmount: "100" },
      { recordType: "invoice" },
    ];
    for (const overrides of cases) {
      const res = await s.call(s.owner, "POST", "", policyBody(overrides));
      expect(res.status, JSON.stringify(overrides)).toBe(400);
    }
  });

  it("still saves a policy whose named approver has left", async () => {
    const s = await scene();
    const created = await s.call(
      s.owner,
      "POST",
      "",
      policyBody({
        approverUserIds: [s.member.id, s.admin.id],
        approverRoles: [],
      }),
    );
    const policy = (await created.json()) as { id: string };
    await db
      .delete(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.userId, s.member.id));

    const list = (await (await s.call(s.owner, "GET")).json()) as {
      policies: { removedApproverCount: number }[];
    };
    expect(list.policies[0]?.removedApproverCount).toBe(1);
    const off = await s.call(s.owner, "PATCH", `/${policy.id}`, {
      active: false,
    });
    expect(off.status).toBe(200);
    const stale = await s.call(s.owner, "PATCH", `/${policy.id}`, {
      approverUserIds: [s.member.id],
    });
    expect(stale.status).toBe(400);
  });
});

describe("requiredApprovalsFor and requestRecordApproval", () => {
  it("answers null without an active policy", async () => {
    const s = await scene();
    const input = { workspaceId: s.workspace.id, recordType: "change_request" };
    expect(await requiredApprovalsFor(db, input)).toBeNull();
    await db.insert(approvalPolicyTable).values({
      workspaceId: s.workspace.id,
      recordType: "change_request",
      name: "Off",
      approverRoles: ["admin"],
      active: false,
    });
    expect(await requiredApprovalsFor(db, input)).toBeNull();
  });

  it("names people first, then role holders", async () => {
    const s = await scene();
    await db.insert(approvalPolicyTable).values({
      workspaceId: s.workspace.id,
      recordType: "change_request",
      name: "Releases",
      approverUserIds: [s.member.id],
      approverRoles: ["admin", "owner"],
      requiredCount: 2,
      ordered: true,
    });
    const required = await requiredApprovalsFor(db, {
      workspaceId: s.workspace.id,
      recordType: "change_request",
    });
    expect(required?.approverIds[0]).toBe(s.member.id);
    expect(new Set(required?.approverIds)).toEqual(
      new Set([s.member.id, s.admin.id, s.owner.id]),
    );
    expect(required).toMatchObject({ requiredCount: 2, ordered: true });
  });

  it("starts a task approval without the requester", async () => {
    const s = await scene();
    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Change request CR-1",
        status: "to-do",
        columnId: columns.todo.id,
        number: 1,
      })
      .returning();
    await db.insert(approvalPolicyTable).values({
      workspaceId: s.workspace.id,
      recordType: "change_request",
      name: "Releases",
      approverRoles: ["admin", "owner"],
    });

    const result = await requestRecordApproval({
      workspaceId: s.workspace.id,
      recordType: "change_request",
      recordId: "cr-1",
      taskId: task?.id ?? "",
      requestedBy: s.owner.id,
      reason: "Release CR-1",
    });
    expect(result.required).toBe(true);
    if (!result.required) return;
    expect(result.approverIds).toEqual([s.admin.id]);
    const [request] = await db
      .select()
      .from(taskApprovalRequestTable)
      .where(eq(taskApprovalRequestTable.taskId, task?.id ?? ""));
    expect(request?.status).toBe("pending");
  });

  it("asks the requester only when nobody else named can approve", async () => {
    const s = await scene();
    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Change request CR-2",
        status: "to-do",
        columnId: columns.todo.id,
        number: 1,
      })
      .returning();
    await db.insert(approvalPolicyTable).values({
      workspaceId: s.workspace.id,
      recordType: "change_request",
      name: "Owner only",
      approverRoles: ["owner"],
    });
    const ask = (requestedBy: string) =>
      requestRecordApproval({
        workspaceId: s.workspace.id,
        recordType: "change_request",
        recordId: "cr-2",
        taskId: task?.id ?? "",
        requestedBy,
        reason: "Release CR-2",
      });
    // A signed step needs a second person, whoever is left.
    await db.insert(workspaceSignatureSettingsTable).values({
      workspaceId: s.workspace.id,
      kinds: ["change_request"],
    });
    await expect(ask(s.owner.id)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("second person"),
    });
    await db.delete(workspaceSignatureSettingsTable);
    expect(await ask(s.owner.id)).toMatchObject({ approverIds: [s.owner.id] });

    // Named by nobody who can approve: refused, never skipped.
    await db.delete(taskApprovalRequestTable);
    await db.update(approvalPolicyTable).set({ approverRoles: ["viewer"] });
    await expect(ask(s.owner.id)).rejects.toMatchObject({ status: 409 });
  });
});

describe("one person who may approve, and a project others can't see", () => {
  /** Mia's own restricted project: Ben, a member too, is not in it. */
  async function hidden() {
    const s = await scene();
    const ben = await addWorkspaceMember(s.workspace.id, "member");
    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, project.id));
    await db.insert(projectMemberTable).values({
      projectId: project.id,
      userId: s.member.id,
      role: "member",
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "Approve SU-1",
        status: "to-do",
        columnId: columns.todo.id,
        number: 1,
      })
      .returning();
    const taskId = task?.id ?? "";
    const name = (approverUserIds: string[], more = {}) =>
      db
        .update(approvalPolicyTable)
        .set({ approverUserIds, approverRoles: [], ...more });
    const ask = () =>
      requestRecordApproval({
        workspaceId: s.workspace.id,
        recordType: "supplier",
        recordId: "su-1",
        taskId,
        requestedBy: s.member.id,
        reason: "SU-1",
      });
    return {
      ...s,
      ben,
      projectId: project.id,
      taskId,
      name,
      ask,
      mia: s.member,
    };
  }

  it("counts everyone the policy names, also who can't see the project", async () => {
    const s = await hidden();
    await db.insert(approvalPolicyTable).values({
      workspaceId: s.workspace.id,
      recordType: "supplier",
      name: "New suppliers",
      approverUserIds: [s.mia.id, s.ben.id],
    });
    // Ben can't be asked here, but he may approve: Mia is not alone.
    await expect(s.ask()).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("names nobody who can approve it"),
    });
    expect(await db.select().from(taskApprovalRequestTable)).toHaveLength(0);
    // The same through a role both hold.
    await s.name([], { approverRoles: ["member"] });
    await expect(s.ask()).rejects.toMatchObject({ status: 409 });

    // Alone when asked; the policy changes before the decision.
    await s.name([s.mia.id]);
    const asked = await s.ask();
    if (!asked.required) throw new Error("nobody was asked");
    expect(asked.approverIds).toEqual([s.mia.id]);
    const approve = () =>
      decideApproval({
        taskId: s.taskId,
        requestId: asked.requestId,
        userId: s.mia.id,
        decision: "approved",
      });
    await s.name([s.mia.id, s.ben.id]);
    await expect(approve()).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining("Someone else can approve this now"),
    });
    await s.name([], { approverRoles: ["member"] });
    await expect(approve()).rejects.toMatchObject({ status: 403 });
    // It no longer names Mia either: being alone is not enough.
    await s.name([], { approverRoles: ["nobody-has-this-role"] });
    await expect(approve()).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining("no longer names you"),
    });
    // Someone who can't sign in any more doesn't count.
    await s.name([s.mia.id, s.ben.id]);
    await db
      .update(schema.userTable)
      .set({ banned: true })
      .where(eq(schema.userTable.id, s.ben.id));
    // An API key never approves its owner's own request.
    await expect(
      decideApproval({
        taskId: s.taskId,
        requestId: asked.requestId,
        userId: s.mia.id,
        decision: "approved",
        userSession: false,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(await approve()).toBe("approved");
  });

  it("doesn't let a change request move out of sight and approve itself", async () => {
    const s = await hidden();
    await db.insert(changeRequestTable).values({
      workspaceId: s.workspace.id,
      taskId: s.taskId,
      number: "CR-1",
    });
    const askMyself = () =>
      requestApproval({
        taskId: s.taskId,
        userId: s.mia.id,
        approverIds: [s.mia.id],
        reason: "Just me here",
      });
    // Without a policy, everyone who may change tasks may approve.
    await expect(askMyself()).rejects.toMatchObject({ status: 400 });
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "viewer" })
      .where(ne(schema.workspaceUserTable.userId, s.mia.id));
    // A guest may change tasks too, but only where they were invited.
    const guest = await addWorkspaceMember(s.workspace.id, "guest");
    await db.insert(projectMemberTable).values({
      projectId: s.projectId,
      userId: guest.id,
      role: "member",
    });
    await expect(askMyself()).rejects.toMatchObject({ status: 400 });
    await db
      .delete(projectMemberTable)
      .where(eq(projectMemberTable.userId, guest.id));
    await expect(askMyself()).resolves.toEqual(expect.any(String));
  });

  it("never asks only someone who can't act any more", async () => {
    const s = await hidden();
    await db.insert(projectMemberTable).values({
      projectId: s.projectId,
      userId: s.ben.id,
      role: "member",
    });
    await db.insert(approvalPolicyTable).values({
      workspaceId: s.workspace.id,
      recordType: "supplier",
      name: "New suppliers",
      approverUserIds: [s.mia.id, s.ben.id],
    });
    const asked = async () => {
      const result = await s.ask();
      await db.delete(taskApprovalRequestTable);
      return result.required ? result.approverIds : [];
    };
    const ban = (values: { banned: boolean; banExpires?: Date | null }) =>
      db
        .update(schema.userTable)
        .set(values)
        .where(eq(schema.userTable.id, s.ben.id));
    expect(await asked()).toEqual([s.ben.id]);
    await ban({ banned: true });
    expect(await asked()).toEqual([s.mia.id]);
    // A ban that ran out is over.
    await ban({ banned: true, banExpires: new Date(Date.now() - 60_000) });
    expect(await asked()).toEqual([s.ben.id]);
    await ban({ banned: false, banExpires: null });
    await db.insert(floorOperatorTable).values({
      workspaceId: s.workspace.id,
      userId: s.ben.id,
      deactivatedAt: new Date(),
    });
    expect(await asked()).toEqual([s.mia.id]);
  });
});

describe("groups as approvers", () => {
  async function taskIn(workspaceId: string, title: string) {
    const { project, columns } = await createProjectFixture({ workspaceId });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title,
        status: "to-do",
        columnId: columns.todo.id,
        number: 1,
      })
      .returning();
    return task?.id ?? "";
  }

  it("saves groups, asks their people, and never the requester", async () => {
    const s = await scene();
    const leads = await createGroup({
      workspaceId: s.workspace.id,
      userId: s.owner.id,
      name: "Quality leads",
      memberIds: [s.admin.id, s.member.id],
    });
    const created = await s.call(
      s.owner,
      "POST",
      "",
      policyBody({
        approverRoles: [],
        approverGroupIds: [leads.id],
        requiredCount: 1,
      }),
    );
    expect(created.status).toBe(200);
    const policy = (await created.json()) as {
      id: string;
      approverGroups: { id: string; name: string }[];
    };
    expect(policy.approverGroups).toEqual([
      { id: leads.id, name: "Quality leads" },
    ]);

    const required = await requiredApprovalsFor(db, {
      workspaceId: s.workspace.id,
      recordType: "change_request",
    });
    expect(new Set(required?.approverIds)).toEqual(
      new Set([s.admin.id, s.member.id]),
    );

    // The member asks: only the other person of the group is asked.
    const taskId = await taskIn(s.workspace.id, "Change request CR-3");
    const result = await requestRecordApproval({
      workspaceId: s.workspace.id,
      recordType: "change_request",
      recordId: "cr-3",
      taskId,
      requestedBy: s.member.id,
      reason: "Release CR-3",
    });
    expect(result.required && result.approverIds).toEqual([s.admin.id]);

    // A group in use can't be deleted unnoticed.
    const { app } = createApp();
    mockAuthenticatedSession(s.owner);
    const del = await app.request(
      `/api/workspace/${s.workspace.id}/groups/${leads.id}`,
      { method: "DELETE" },
    );
    expect(del.status).toBe(409);

    const cleared = await s.call(s.owner, "PATCH", `/${policy.id}`, {
      approverGroupIds: [],
      approverRoles: ["admin"],
    });
    expect(cleared.status).toBe(200);
    mockAuthenticatedSession(s.owner);
    const delAgain = await app.request(
      `/api/workspace/${s.workspace.id}/groups/${leads.id}`,
      { method: "DELETE" },
    );
    expect(delAgain.status).toBe(200);
  });

  it("refuses a group of another workspace, and members", async () => {
    const s = await scene();
    const other = await createWorkspaceMember({ role: "owner" });
    const foreign = await createGroup({
      workspaceId: other.workspace.id,
      userId: other.user.id,
      name: "Theirs",
      memberIds: [other.user.id],
    });
    const res = await s.call(
      s.owner,
      "POST",
      "",
      policyBody({ approverRoles: [], approverGroupIds: [foreign.id] }),
    );
    expect(res.status).toBe(400);

    const mine = await createGroup({
      workspaceId: s.workspace.id,
      userId: s.owner.id,
      name: "Mine",
      memberIds: [s.admin.id],
    });
    const asMember = await s.call(
      s.member,
      "POST",
      "",
      policyBody({ approverRoles: [], approverGroupIds: [mine.id] }),
    );
    expect(asMember.status).toBe(403);
  });
});

describe("who can report", () => {
  it("lists members whose role grants a permission, for admins only", async () => {
    const s = await scene();
    const { app } = createApp();
    const path = `/api/workspace/${s.workspace.id}/roles/who-can?permission=`;
    mockAuthenticatedSession(s.owner);
    const res = await app.request(`${path}workspace:manage_settings`);
    expect(res.status).toBe(200);
    const report = (await res.json()) as {
      roles: { role: string; grants: boolean }[];
      members: { id: string; role: string }[];
    };
    const ids = report.members.map((member) => member.id);
    expect(ids).toEqual(expect.arrayContaining([s.owner.id, s.admin.id]));
    expect(ids).not.toContain(s.member.id);
    expect(report.roles).toContainEqual(
      expect.objectContaining({ role: "member", grants: false }),
    );

    mockAuthenticatedSession(s.owner);
    expect((await app.request(`${path}task:fly`)).status).toBe(400);
    mockAuthenticatedSession(s.member);
    expect((await app.request(`${path}task:read`)).status).toBe(403);
  });

  it("lists the working API keys of members who have it, never the key", async () => {
    const s = await scene();
    const { app } = createApp();
    const addKey = async (
      userId: string,
      name: string,
      extra: Partial<typeof schema.apikeyTable.$inferInsert> = {},
    ) => {
      await db.insert(schema.apikeyTable).values({
        referenceId: userId,
        userId,
        key: `hashed-${name}`,
        start: "mgy_abcdef",
        name,
        createdAt: new Date(),
        updatedAt: new Date(),
        enabled: true,
        ...extra,
      });
    };
    await addKey(s.admin.id, "Full key");
    await addKey(s.admin.id, "Read key", {
      permissions: JSON.stringify({
        "margaya:access": ["read"],
        workspace: ["read"],
      }),
    });
    await addKey(s.admin.id, "Off key", { enabled: false });
    await addKey(s.admin.id, "Old key", {
      expiresAt: new Date(Date.now() - 60_000),
    });
    // Limited to a project of this workspace, to one here and one elsewhere,
    // and only to another workspace's: the last is not this one's to list.
    const { project: here } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const { workspace: elsewhere } = await createWorkspaceMember();
    const { project: outside } = await createProjectFixture({
      workspaceId: elsewhere.id,
    });
    for (const [name, projects] of [
      ["Here key", [here.id]],
      ["Mixed key", [outside.id, here.id]],
      ["Elsewhere key", [outside.id]],
    ] as const) {
      await addKey(s.admin.id, name, {
        permissions: JSON.stringify({
          "margaya:access": ["full"],
          "margaya:projects": projects,
        }),
      });
    }
    // The member lacks the permission, so their key can't either.
    await addKey(s.member.id, "Member key");

    mockAuthenticatedSession(s.owner);
    const res = await app.request(
      `/api/workspace/${s.workspace.id}/roles/who-can?permission=workspace:manage_settings`,
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("hashed-");
    expect(text).not.toContain("mgy_abcdef");
    const report = JSON.parse(text) as {
      apiKeys: { name: string; ownerId: string; access: string }[];
    };
    expect(report.apiKeys).toEqual([
      expect.objectContaining({
        name: "Full key",
        ownerId: s.admin.id,
        access: "full",
      }),
      expect.objectContaining({ name: "Here key", projectsOnly: true }),
      expect.objectContaining({ name: "Mixed key", projectsOnly: true }),
    ]);
  });
});

describe("record PDF route", () => {
  it("serves an item sheet, and refuses unknown documents and other workspaces", async () => {
    const s = await scene();
    // The item form always sends a unit; this workspace needs one.
    await db.insert(unitTable).values({
      workspaceId: s.workspace.id,
      code: "EA",
      name: "Each",
      dimension: "count",
    });
    const { app } = createApp();
    mockAuthenticatedSession(s.owner);
    const created = await app.request(
      `/api/items/workspace/${s.workspace.id}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          number: "IT-100",
          kind: "part",
          name: "Bracket",
        }),
      },
    );
    expect(created.status).toBe(200);
    const item = (await created.json()) as { id: string };
    const base = `/api/workspace/${s.workspace.id}/records/item/${item.id}/pdf`;

    mockAuthenticatedSession(s.member);
    const sheet = await app.request(`${base}/sheet?locale=de-DE`);
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get("content-type")).toBe("application/pdf");
    expect(sheet.headers.get("content-disposition")).toContain("item-IT-100");
    const bytes = Buffer.from(await sheet.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");

    mockAuthenticatedSession(s.member);
    expect((await app.request(`${base}/label`)).status).toBe(404);

    const stranger = await createWorkspaceMember({ role: "owner" });
    mockAuthenticatedSession(stranger.user);
    const foreign = await app.request(
      `/api/workspace/${stranger.workspace.id}/records/item/${item.id}/pdf/sheet`,
    );
    // The items app is off there too; either way nothing leaks.
    expect([403, 404]).toContain(foreign.status);
  });
});
