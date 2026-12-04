import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "../../apps/api/src/auth";
import db, { schema } from "../../apps/api/src/database";
import { projectMemberTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { auditRows } from "./helpers/audit-log";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { intakeScene } from "./helpers/intake";

// The paths closed after the first approvals round: intake accept, column
// delete and group changes, the task's other data on a locked task, and the
// audit entry of a settings change.

type User = typeof schema.userTable.$inferSelect;

function json(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function as(user: User) {
  vi.restoreAllMocks();
  mockAuthenticatedSession(user);
}

async function setColumn(
  columnId: string,
  values: { requiresApproval?: boolean; locksTasks?: boolean },
) {
  await db
    .update(schema.columnTable)
    .set(values)
    .where(eq(schema.columnTable.id, columnId));
}

async function scene() {
  const owner = await createWorkspaceMember({ role: "owner" });
  const fixture = await createProjectFixture({
    workspaceId: owner.workspace.id,
  });
  const member = await addWorkspaceMember(owner.workspace.id, "member");
  const [closed, open] = await db
    .insert(schema.taskTable)
    .values([
      {
        projectId: fixture.project.id,
        title: "Closed batch record",
        status: "done",
        columnId: fixture.columns.done.id,
        number: 1,
      },
      {
        projectId: fixture.project.id,
        title: "Open task",
        status: "to-do",
        columnId: fixture.columns.todo.id,
        number: 2,
      },
    ])
    .returning();
  if (!closed || !open) throw new Error("no tasks");
  // Tasks created through the API next take numbers after these.
  await db
    .update(schema.projectTable)
    .set({ lastTaskNumber: 10 })
    .where(eq(schema.projectTable.id, fixture.project.id));
  await setColumn(fixture.columns.done.id, { locksTasks: true });
  const { app } = createApp();
  return { ...owner, ...fixture, member, closed, open, app };
}

describe("API integration: approval and lock guards", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("refuses accepting an intake request into a column that needs approval", async () => {
    const s = await intakeScene();
    await setColumn(s.columns.inProgress.id, { requiresApproval: true });
    const item = await s.submit(s.viewer);

    const refused = await s.action(s.member, item.id, "accept", {
      status: "in-progress",
    });
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("requires an approved approval");

    const accepted = await s.action(s.member, item.id, "accept", {
      status: "to-do",
    });
    expect(accepted.status).toBe(200);
  });

  it("refuses deleting a guarded column or moving a locking one out of the closed groups", async () => {
    const s = await scene();
    as(s.user);
    const regroup = await s.app.request(
      `/api/column/${s.columns.done.id}`,
      json("PUT", { group: "started" }),
    );
    expect(regroup.status).toBe(409);
    expect(await regroup.text()).toContain("Turn off locking");

    // Moving between the closed groups keeps the lock, so it is allowed.
    const cancelled = await s.app.request(
      `/api/column/${s.columns.done.id}`,
      json("PUT", { group: "cancelled" }),
    );
    expect(cancelled.status).toBe(200);

    await setColumn(s.columns.inReview.id, { requiresApproval: true });
    for (const column of [s.columns.done, s.columns.inReview]) {
      const deleted = await s.app.request(`/api/column/${column.id}`, {
        method: "DELETE",
      });
      expect({ column: column.slug, status: deleted.status }).toEqual({
        column: column.slug,
        status: 409,
      });
    }
  });

  it("refuses relations, links, subtasks, time and repeats on a locked task", async () => {
    const s = await scene();
    as(s.member);
    const now = new Date();
    const refused: [string, RequestInit][] = [
      [
        "/api/task-relation",
        json("POST", {
          sourceTaskId: s.open.id,
          targetTaskId: s.closed.id,
          relationType: "related",
        }),
      ],
      [
        `/api/task-relation/parent/${s.open.id}`,
        json("PUT", { parentTaskId: s.closed.id }),
      ],
      [
        `/api/task-relation/parent/${s.closed.id}`,
        json("PUT", { parentTaskId: s.open.id }),
      ],
      [
        `/api/task-link/${s.closed.id}`,
        json("POST", { url: "https://example.com/spec" }),
      ],
      [
        "/api/time-entry",
        json("POST", {
          taskId: s.closed.id,
          startTime: new Date(now.getTime() - 3_600_000).toISOString(),
          endTime: now.toISOString(),
        }),
      ],
      [
        `/api/task-recurrence/${s.closed.id}`,
        json("PUT", { frequency: "daily", interval: 1 }),
      ],
      [
        `/api/task/${s.project.id}`,
        json("POST", {
          title: "Subtask",
          description: "",
          priority: "low",
          status: "to-do",
          parentId: s.closed.id,
        }),
      ],
    ];
    for (const [path, init] of refused) {
      const response = await s.app.request(path, init);
      expect({ path, status: response.status }).toEqual({ path, status: 409 });
    }

    // The same writes on the open task still work.
    const link = await s.app.request(
      `/api/task-link/${s.open.id}`,
      json("POST", { url: "https://example.com/spec" }),
    );
    expect(link.status).toBe(200);
  });

  it("writes approval setting changes to the audit log", async () => {
    const s = await scene();
    as(s.user);
    const response = await s.app.request(
      `/api/task-approval/project/${s.project.id}/settings`,
      json("PUT", {
        columns: [
          {
            columnId: s.columns.inReview.id,
            requiresApproval: true,
            locksTasks: false,
          },
        ],
      }),
    );
    expect(response.status).toBe(200);
    const rows = await auditRows(s.workspace.id, "project.settings_changed");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.metadata).toMatchObject({
      changed: ["approvals"],
      columns: [
        {
          columnId: s.columns.inReview.id,
          requiresApproval: true,
          previous: { requiresApproval: false, locksTasks: false },
        },
      ],
    });

    // Saving the same values again records nothing new.
    await s.app.request(
      `/api/task-approval/project/${s.project.id}/settings`,
      json("PUT", {
        columns: [
          {
            columnId: s.columns.inReview.id,
            requiresApproval: true,
            locksTasks: false,
          },
        ],
      }),
    );
    expect(
      await auditRows(s.workspace.id, "project.settings_changed"),
    ).toHaveLength(1);
  });
});

type ApprovalsJson = {
  fingerprint: string | null;
  current: { id: string } | null;
  can: { decide: boolean };
};

async function approvalScene() {
  const s = await scene();
  const approver = await addWorkspaceMember(s.workspace.id, "member");
  const viewer = await addWorkspaceMember(s.workspace.id, "viewer");
  as(s.member);
  const requested = await s.app.request(
    `/api/task-approval/task/${s.open.id}`,
    json("POST", { approverIds: [approver.id], reason: "Check the drawing" }),
  );
  expect(requested.status, await requested.clone().text()).toBe(200);
  const body = (await requested.json()) as ApprovalsJson;
  const requestId = body.current?.id ?? "";
  const read = async (user: User) => {
    as(user);
    const response = await s.app.request(
      `/api/task-approval/task/${s.open.id}`,
    );
    expect(response.status).toBe(200);
    return (await response.json()) as ApprovalsJson;
  };
  const decide = (user: User, extra: Record<string, unknown> = {}) => {
    as(user);
    return s.app.request(
      `/api/task-approval/task/${s.open.id}/decision`,
      json("POST", { requestId, decision: "approved", ...extra }),
    );
  };
  return { ...s, approver, viewer, requestId, read, decide };
}

describe("API integration: new tasks and columns that require approval", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("starts a copy of a task in an approval column in the entry column", async () => {
    const s = await scene();
    await setColumn(s.columns.inReview.id, { requiresApproval: true });
    const [approved] = await db
      .insert(schema.taskTable)
      .values({
        projectId: s.project.id,
        title: "Approved drawing",
        status: "in-review",
        columnId: s.columns.inReview.id,
        number: 3,
      })
      .returning();
    if (!approved) throw new Error("no task");
    as(s.member);
    const response = await s.app.request(
      `/api/task-copy/${approved.id}`,
      json("POST", {}),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const { task } = (await response.json()) as {
      task: { id: string; status: string; columnId: string | null };
    };
    expect(task).toMatchObject({
      status: "to-do",
      columnId: s.columns.todo.id,
    });
  });

  it("imports rows aimed at approval columns into the entry column", async () => {
    const s = await scene();
    await setColumn(s.columns.inReview.id, { requiresApproval: true });
    await setColumn(s.columns.done.id, { requiresApproval: true });
    as(s.user);
    const response = await s.app.request(
      `/api/task/import/${s.project.id}`,
      json("POST", {
        tasks: [
          { title: "Straight into review", status: "in-review" },
          // The legacy archived status prefers a completed column.
          { title: "Old and archived", status: "archived" },
          { title: "Ordinary", status: "in-progress" },
        ],
      }),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    const rows = await db
      .select({
        title: schema.taskTable.title,
        status: schema.taskTable.status,
        columnId: schema.taskTable.columnId,
        archivedAt: schema.taskTable.archivedAt,
      })
      .from(schema.taskTable)
      .where(eq(schema.taskTable.projectId, s.project.id));
    const byTitle = new Map(rows.map((row) => [row.title, row]));
    expect(byTitle.get("Straight into review")).toMatchObject({
      status: "to-do",
      columnId: s.columns.todo.id,
    });
    expect(byTitle.get("Old and archived")).toMatchObject({
      status: "to-do",
      columnId: s.columns.todo.id,
    });
    expect(byTitle.get("Old and archived")?.archivedAt).not.toBeNull();
    expect(byTitle.get("Ordinary")).toMatchObject({
      status: "in-progress",
      columnId: s.columns.inProgress.id,
    });
  });
});

describe("API integration: who may approve, and what they saw", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("lists only people who can change the project's tasks as approvers", async () => {
    const s = await approvalScene();
    as(s.member);
    const response = await s.app.request(
      `/api/task-approval/project/${s.project.id}/approvers`,
    );
    expect(response.status).toBe(200);
    const ids = ((await response.json()) as { id: string }[]).map(
      (person) => person.id,
    );
    expect(ids).toEqual(
      expect.arrayContaining([s.user.id, s.member.id, s.approver.id]),
    );
    expect(ids).not.toContain(s.viewer.id);
    // The viewer can't ask for approval, so it gets no list either.
    as(s.viewer);
    expect(
      (
        await s.app.request(
          `/api/task-approval/project/${s.project.id}/approvers`,
        )
      ).status,
    ).toBe(403);
    as(s.member);

    // A restricted project caps members by their project role.
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, s.project.id));
    await db.insert(projectMemberTable).values([
      { projectId: s.project.id, userId: s.member.id, role: "member" },
      { projectId: s.project.id, userId: s.approver.id, role: "viewer" },
    ]);
    const capped = await s.app.request(
      `/api/task-approval/project/${s.project.id}/approvers`,
    );
    const cappedIds = ((await capped.json()) as { id: string }[]).map(
      (person) => person.id,
    );
    expect(cappedIds).toContain(s.member.id);
    expect(cappedIds).not.toContain(s.approver.id);
  });

  it("refuses naming an approver whose project role can't change tasks", async () => {
    const s = await scene();
    const capped = await addWorkspaceMember(s.workspace.id, "member");
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, s.project.id));
    await db.insert(projectMemberTable).values([
      { projectId: s.project.id, userId: s.member.id, role: "member" },
      { projectId: s.project.id, userId: capped.id, role: "viewer" },
    ]);
    as(s.member);
    const refused = await s.app.request(
      `/api/task-approval/task/${s.open.id}`,
      json("POST", { approverIds: [capped.id], reason: "Check" }),
    );
    expect(refused.status).toBe(400);
  });

  it("refuses a decision once the approver may no longer change tasks", async () => {
    const s = await approvalScene();
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "viewer" })
      .where(eq(schema.workspaceUserTable.userId, s.approver.id));
    expect((await s.read(s.approver)).can.decide).toBe(false);
    const refused = await s.decide(s.approver);
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("change this project's tasks");
  });

  it("refuses a decision on a version the approver did not see", async () => {
    const s = await approvalScene();
    const seen = (await s.read(s.approver)).fingerprint;
    expect(seen).toEqual(expect.any(String));

    await db
      .update(schema.taskTable)
      .set({ title: "Swapped while the approver was reading" })
      .where(eq(schema.taskTable.id, s.open.id));

    const stale = await s.decide(s.approver, { expectedFingerprint: seen });
    expect(stale.status).toBe(409);
    expect(await stale.text()).toContain("changed after you opened it");

    const current = (await s.read(s.approver)).fingerprint;
    expect(current).not.toBe(seen);
    const accepted = await s.decide(s.approver, {
      expectedFingerprint: current,
    });
    expect(accepted.status, await accepted.clone().text()).toBe(200);
  });

  it("refuses decisions over a legacy MCP connection token", async () => {
    const s = await approvalScene();
    vi.restoreAllMocks();
    const now = new Date();
    vi.spyOn(auth.api, "getSession").mockResolvedValue({
      session: {
        id: "legacy-mcp",
        token: "mcpat_legacy-connection",
        userId: s.approver.id,
        expiresAt: new Date(now.getTime() + 3_600_000),
        createdAt: now,
        updatedAt: now,
        ipAddress: null,
        userAgent: null,
      },
      user: s.approver,
    });
    const read = await s.app.request(`/api/task-approval/task/${s.open.id}`);
    expect(((await read.json()) as ApprovalsJson).can.decide).toBe(false);
    const refused = await s.app.request(
      `/api/task-approval/task/${s.open.id}/decision`,
      json("POST", { requestId: s.requestId, decision: "approved" }),
    );
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("AI agents and MCP connections");
  });

  it("does not count a formula value as a change since approval", async () => {
    const s = await approvalScene();
    const [formula] = await db
      .insert(schema.customFieldDefinitionTable)
      .values({
        projectId: s.project.id,
        name: "Days open",
        type: "formula",
      })
      .returning();
    if (!formula) throw new Error("no field");
    const before = (await s.read(s.approver)).fingerprint;
    await db.insert(schema.customFieldValueTable).values({
      taskId: s.open.id,
      fieldId: formula.id,
      value: "12",
    });
    expect((await s.read(s.approver)).fingerprint).toBe(before);
  });
});
