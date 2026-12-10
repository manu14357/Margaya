import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  requestRecordApproval,
  requiredApprovalsFor,
} from "../../apps/api/src/approval-policy/service";
import db, { schema } from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  taskApprovalRequestTable,
  unitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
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

  it("refuses when the requester is the only approver", async () => {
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
    await expect(
      requestRecordApproval({
        workspaceId: s.workspace.id,
        recordType: "change_request",
        recordId: "cr-2",
        taskId: task?.id ?? "",
        requestedBy: s.owner.id,
        reason: "Release CR-2",
      }),
    ).rejects.toMatchObject({ status: 409 });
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
