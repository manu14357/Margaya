import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { projectMemberTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { createApiKey } from "./helpers/api-keys";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

type User = typeof schema.userTable.$inferSelect;

type Approvals = {
  state: string;
  changedSinceApproval: string[];
  locked: boolean;
  current: {
    id: string;
    status: string;
    approvedCount: number;
    approvers: {
      userId: string;
      decision: string | null;
      isTurn: boolean;
      comment: string | null;
    }[];
  } | null;
  requests: { id: string; status: string }[];
  can: { request: boolean; decide: boolean; cancel: boolean; reopen: boolean };
};

function json(method: string, body: unknown, headers = {}): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  };
}

async function setup() {
  const owner = await createWorkspaceMember({ role: "owner" });
  const fixture = await createProjectFixture({
    workspaceId: owner.workspace.id,
  });
  const requester = await addWorkspaceMember(owner.workspace.id, "member");
  const alice = await addWorkspaceMember(owner.workspace.id, "member");
  const bob = await addWorkspaceMember(owner.workspace.id, "member");
  const carol = await addWorkspaceMember(owner.workspace.id, "member");
  const viewer = await addWorkspaceMember(owner.workspace.id, "viewer");
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId: fixture.project.id,
      title: "Engineering change 412",
      description: "Swap the bracket supplier",
      status: "in-review",
      columnId: fixture.columns.inReview.id,
      number: 1,
    })
    .returning();
  if (!task) throw new Error("no task");
  const { app } = createApp();
  return {
    ...owner,
    ...fixture,
    requester,
    alice,
    bob,
    carol,
    viewer,
    task,
    app,
  };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

function as(user: User | Ctx["user"]) {
  vi.restoreAllMocks();
  mockAuthenticatedSession(user as User);
}

async function requestApproval(
  ctx: Ctx,
  body: Record<string, unknown>,
  user: User = ctx.requester,
) {
  as(user);
  return ctx.app.request(
    `/api/task-approval/task/${ctx.task.id}`,
    json("POST", { reason: "Change board review", ...body }),
  );
}

async function decide(
  ctx: Ctx,
  user: User,
  requestId: string,
  decision: string,
  comment?: string,
) {
  as(user);
  return ctx.app.request(
    `/api/task-approval/task/${ctx.task.id}/decision`,
    json("POST", { requestId, decision, comment }),
  );
}

async function approvals(ctx: Ctx, user: User = ctx.requester) {
  as(user);
  const response = await ctx.app.request(
    `/api/task-approval/task/${ctx.task.id}`,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as Approvals;
}

async function notificationsOf(userId: string, type: string) {
  return db
    .select()
    .from(schema.notificationTable)
    .where(
      and(
        eq(schema.notificationTable.userId, userId),
        eq(schema.notificationTable.type, type),
      ),
    );
}

async function activityTypes(taskId: string) {
  const rows = await db
    .select({ type: schema.activityTable.type })
    .from(schema.activityTable)
    .where(eq(schema.activityTable.taskId, taskId));
  return rows.map((row) => row.type);
}

async function settings(
  ctx: Ctx,
  columns: {
    columnId: string;
    requiresApproval: boolean;
    locksTasks: boolean;
  }[],
  user: User | Ctx["user"] = ctx.user,
) {
  as(user);
  return ctx.app.request(
    `/api/task-approval/project/${ctx.project.id}/settings`,
    json("PUT", { columns }),
  );
}

async function approveFully(ctx: Ctx) {
  const created = (await (
    await requestApproval(ctx, { approverIds: [ctx.alice.id] })
  ).json()) as Approvals;
  const requestId = created.current?.id ?? "";
  expect((await decide(ctx, ctx.alice, requestId, "approved")).status).toBe(
    200,
  );
  return requestId;
}

describe("API integration: approval records", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("records a request, notifies the approvers and keeps one pending at a time", async () => {
    const ctx = await setup();
    const response = await requestApproval(ctx, {
      approverIds: [ctx.alice.id, ctx.bob.id],
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Approvals;
    expect(body.state).toBe("pending");
    expect(body.current?.approvers.map((a) => a.isTurn)).toEqual([true, true]);

    await vi.waitFor(async () => {
      expect(
        await notificationsOf(ctx.alice.id, "task_approval_requested"),
      ).toHaveLength(1);
      expect(
        await notificationsOf(ctx.bob.id, "task_approval_requested"),
      ).toHaveLength(1);
      expect(await activityTypes(ctx.task.id)).toContain("approval_requested");
    });

    const again = await requestApproval(ctx, { approverIds: [ctx.alice.id] });
    expect(again.status).toBe(409);
  });

  it("refuses self-approval, outsiders, viewers and AI agents as approvers", async () => {
    const ctx = await setup();
    // Seeing the project is not enough: approvers must be able to change
    // its tasks.
    const viewer = await requestApproval(ctx, { approverIds: [ctx.viewer.id] });
    expect(viewer.status).toBe(400);
    expect(await viewer.text()).toContain("allowed to change its tasks");

    expect(
      (await requestApproval(ctx, { approverIds: [ctx.requester.id] })).status,
    ).toBe(400);

    const stranger = await createWorkspaceMember();
    expect(
      (await requestApproval(ctx, { approverIds: [stranger.user.id] })).status,
    ).toBe(400);

    const agent = await addWorkspaceMember(ctx.workspace.id, "member");
    await db
      .update(schema.userTable)
      .set({ kind: "agent" })
      .where(eq(schema.userTable.id, agent.id));
    expect(
      (await requestApproval(ctx, { approverIds: [agent.id] })).status,
    ).toBe(400);
  });

  it("approves once all approvers approve and notifies the requester", async () => {
    const ctx = await setup();
    const created = (await (
      await requestApproval(ctx, { approverIds: [ctx.alice.id, ctx.carol.id] })
    ).json()) as Approvals;
    const requestId = created.current?.id ?? "";

    expect((await decide(ctx, ctx.bob, requestId, "approved")).status).toBe(
      403,
    );
    expect(
      (await decide(ctx, ctx.alice, requestId, "approved", "Looks right"))
        .status,
    ).toBe(200);
    expect((await approvals(ctx)).state).toBe("pending");
    expect((await decide(ctx, ctx.carol, requestId, "approved")).status).toBe(
      200,
    );
    const done = await approvals(ctx);
    expect(done.state).toBe("approved");
    expect(done.current?.approvers[0]?.comment).toBe("Looks right");

    await vi.waitFor(async () => {
      const [notice] = await notificationsOf(
        ctx.requester.id,
        "task_approval_resolved",
      );
      expect(notice?.eventData).toMatchObject({ outcome: "approved" });
      expect(await activityTypes(ctx.task.id)).toEqual(
        expect.arrayContaining(["approval_decided", "approval_resolved"]),
      );
    });

    expect((await decide(ctx, ctx.alice, requestId, "approved")).status).toBe(
      409,
    );
  });

  it("closes an all-approvers request on the first rejection", async () => {
    const ctx = await setup();
    const created = (await (
      await requestApproval(ctx, { approverIds: [ctx.alice.id, ctx.bob.id] })
    ).json()) as Approvals;
    const requestId = created.current?.id ?? "";
    expect(
      (await decide(ctx, ctx.alice, requestId, "rejected", "Wrong part"))
        .status,
    ).toBe(200);
    const after = await approvals(ctx);
    expect(after.state).toBe("rejected");
    expect((await decide(ctx, ctx.bob, requestId, "approved")).status).toBe(
      409,
    );
    // A new request can follow; the old record stays.
    const next = (await (
      await requestApproval(ctx, { approverIds: [ctx.alice.id] })
    ).json()) as Approvals;
    expect(next.requests.map((request) => request.status)).toEqual([
      "pending",
      "rejected",
    ]);
  });

  it("marks changes requested when nobody rejected", async () => {
    const ctx = await setup();
    const created = (await (
      await requestApproval(ctx, { approverIds: [ctx.alice.id] })
    ).json()) as Approvals;
    await decide(
      ctx,
      ctx.alice,
      created.current?.id ?? "",
      "changes_requested",
    );
    expect((await approvals(ctx)).state).toBe("changes_requested");
  });

  it("approves any N of the approvers and survives a rejection while N is reachable", async () => {
    const ctx = await setup();
    const created = (await (
      await requestApproval(ctx, {
        approverIds: [ctx.alice.id, ctx.bob.id, ctx.carol.id],
        requiredCount: 2,
      })
    ).json()) as Approvals;
    const requestId = created.current?.id ?? "";
    await decide(ctx, ctx.alice, requestId, "rejected");
    expect((await approvals(ctx)).state).toBe("pending");
    await decide(ctx, ctx.bob, requestId, "approved");
    expect((await approvals(ctx)).state).toBe("pending");
    await decide(ctx, ctx.carol, requestId, "approved");
    expect((await approvals(ctx)).state).toBe("approved");
  });

  it("lets ordered approvers decide one after another and notifies the next", async () => {
    const ctx = await setup();
    const created = (await (
      await requestApproval(ctx, {
        approverIds: [ctx.alice.id, ctx.bob.id],
        ordered: true,
      })
    ).json()) as Approvals;
    const requestId = created.current?.id ?? "";
    expect(created.current?.approvers.map((a) => a.isTurn)).toEqual([
      true,
      false,
    ]);
    await vi.waitFor(async () => {
      expect(
        await notificationsOf(ctx.alice.id, "task_approval_requested"),
      ).toHaveLength(1);
    });
    expect(
      await notificationsOf(ctx.bob.id, "task_approval_requested"),
    ).toHaveLength(0);

    expect((await decide(ctx, ctx.bob, requestId, "approved")).status).toBe(
      409,
    );
    expect((await decide(ctx, ctx.alice, requestId, "approved")).status).toBe(
      200,
    );
    await vi.waitFor(async () => {
      expect(
        await notificationsOf(ctx.bob.id, "task_approval_requested"),
      ).toHaveLength(1);
    });
    expect((await decide(ctx, ctx.bob, requestId, "approved")).status).toBe(
      200,
    );
    expect((await approvals(ctx)).state).toBe("approved");
  });

  it("lets the requester withdraw a request, and lists approvals awaiting me", async () => {
    const ctx = await setup();
    const created = (await (
      await requestApproval(ctx, { approverIds: [ctx.alice.id] })
    ).json()) as Approvals;

    as(ctx.alice);
    const mine = await ctx.app.request(
      `/api/task-approval/mine?workspaceId=${ctx.workspace.id}`,
    );
    const rows = (await mine.json()) as { taskId: string; isTurn: boolean }[];
    expect(rows).toEqual([
      expect.objectContaining({ taskId: ctx.task.id, isTurn: true }),
    ]);

    as(ctx.bob);
    const forbidden = await ctx.app.request(
      `/api/task-approval/task/${ctx.task.id}/cancel`,
      json("POST", { requestId: created.current?.id }),
    );
    expect(forbidden.status).toBe(403);

    as(ctx.requester);
    const cancelled = await ctx.app.request(
      `/api/task-approval/task/${ctx.task.id}/cancel`,
      json("POST", { requestId: created.current?.id }),
    );
    expect(cancelled.status).toBe(200);
    expect(((await cancelled.json()) as Approvals).state).toBe("none");
  });

  it("decides through the approver's own API key, but not a key without task:update", async () => {
    const ctx = await setup();
    const created = (await (
      await requestApproval(ctx, { approverIds: [ctx.alice.id] })
    ).json()) as Approvals;
    const requestId = created.current?.id ?? "";
    vi.restoreAllMocks();

    const narrow = await createApiKey(ctx.alice, {
      "margaya:access": ["custom"],
      task: ["read"],
    });
    const refused = await ctx.app.request(
      `/api/task-approval/task/${ctx.task.id}/decision`,
      json("POST", { requestId, decision: "approved" }, narrow.headers),
    );
    expect(refused.status).toBe(403);

    const full = await createApiKey(ctx.alice);
    const accepted = await ctx.app.request(
      `/api/task-approval/task/${ctx.task.id}/decision`,
      json("POST", { requestId, decision: "approved" }, full.headers),
    );
    expect(accepted.status).toBe(200);
  });
});

describe("API integration: required approval before a column", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("lets only project editors change the settings", async () => {
    const ctx = await setup();
    const member = await settings(
      ctx,
      [
        {
          columnId: ctx.columns.done.id,
          requiresApproval: true,
          locksTasks: false,
        },
      ],
      ctx.alice,
    );
    expect(member.status).toBe(403);
    const openLock = await settings(ctx, [
      {
        columnId: ctx.columns.todo.id,
        requiresApproval: false,
        locksTasks: true,
      },
    ]);
    expect(openLock.status).toBe(400);
  });

  it("blocks every move path into the column until the task is approved", async () => {
    const ctx = await setup();
    expect(
      (
        await settings(ctx, [
          {
            columnId: ctx.columns.done.id,
            requiresApproval: true,
            locksTasks: false,
          },
        ])
      ).status,
    ).toBe(200);
    as(ctx.requester);
    const { app, task } = ctx;

    const status = await app.request(
      `/api/task/status/${task.id}`,
      json("PUT", { status: "done" }),
    );
    expect(status.status).toBe(409);
    expect(await status.text()).toContain("requires an approved approval");

    const drag = await app.request(
      `/api/task/position/${task.id}`,
      json("PUT", { position: 0, status: "done" }),
    );
    expect(drag.status).toBe(409);

    const full = await app.request(
      `/api/task/${task.id}`,
      json("PUT", {
        title: task.title,
        status: "done",
        priority: "low",
        projectId: task.projectId,
        position: 0,
      }),
    );
    expect(full.status).toBe(409);

    const bulk = await app.request(
      "/api/task/bulk",
      json("PATCH", {
        taskIds: [task.id],
        operation: "updateStatus",
        value: "done",
      }),
    );
    expect(bulk.status).toBe(409);

    const created = await app.request(
      `/api/task/${task.projectId}`,
      json("POST", {
        title: "Born done",
        description: "",
        priority: "low",
        status: "done",
      }),
    );
    expect(created.status).toBe(409);

    // Moving elsewhere still works.
    const elsewhere = await app.request(
      `/api/task/status/${task.id}`,
      json("PUT", { status: "in-progress" }),
    );
    expect(elsewhere.status).toBe(200);

    await approveFully(ctx);
    as(ctx.requester);
    const approved = await app.request(
      `/api/task/status/${task.id}`,
      json("PUT", { status: "done" }),
    );
    expect(approved.status).toBe(200);
  });

  it("asks again when the task changed after approval", async () => {
    const ctx = await setup();
    await settings(ctx, [
      {
        columnId: ctx.columns.done.id,
        requiresApproval: true,
        locksTasks: false,
      },
    ]);
    await approveFully(ctx);
    as(ctx.requester);
    expect(
      (
        await ctx.app.request(
          `/api/task/title/${ctx.task.id}`,
          json("PUT", { title: "Engineering change 412, revised" }),
        )
      ).status,
    ).toBe(200);

    const view = await approvals(ctx);
    expect(view.changedSinceApproval).toEqual(["title"]);

    const summary = await ctx.app.request(
      `/api/task-approval/project/${ctx.project.id}/summary`,
    );
    expect(await summary.json()).toEqual([
      {
        taskId: ctx.task.id,
        state: "approved",
        changedSinceApproval: true,
        awaitingMe: false,
      },
    ]);

    as(ctx.requester);
    const moved = await ctx.app.request(
      `/api/task/status/${ctx.task.id}`,
      json("PUT", { status: "done" }),
    );
    expect(moved.status).toBe(409);
    expect(await moved.text()).toContain("changed after it was approved");
  });
});

describe("API integration: lock-on-close", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  async function lockedTask() {
    const ctx = await setup();
    await settings(ctx, [
      {
        columnId: ctx.columns.done.id,
        requiresApproval: false,
        locksTasks: true,
      },
    ]);
    await db
      .update(schema.taskTable)
      .set({ status: "done", columnId: ctx.columns.done.id })
      .where(eq(schema.taskTable.id, ctx.task.id));
    as(ctx.requester);
    return ctx;
  }

  it("refuses edits on every mutation path but allows comments and reordering", async () => {
    const ctx = await lockedTask();
    const { app, task } = ctx;
    const refused: [string, RequestInit][] = [
      [`/api/task/title/${task.id}`, json("PUT", { title: "x" })],
      [
        `/api/task/description/${task.id}`,
        json("PUT", { description: "changed" }),
      ],
      [`/api/task/priority/${task.id}`, json("PUT", { priority: "high" })],
      [`/api/task/due-date/${task.id}`, json("PUT", {})],
      [`/api/task/milestone/${task.id}`, json("PUT", { isMilestone: true })],
      [`/api/task/status/${task.id}`, json("PUT", { status: "to-do" })],
      [
        `/api/task/position/${task.id}`,
        json("PUT", { position: 0, status: "to-do" }),
      ],
      [
        "/api/task/bulk",
        json("PATCH", {
          taskIds: [task.id],
          operation: "updatePriority",
          value: "high",
        }),
      ],
      [
        `/api/task-attachment/${task.id}/upload`,
        json("POST", {
          filename: "evidence.pdf",
          contentType: "application/pdf",
          size: 10,
        }),
      ],
      [
        `/api/task-approval/task/${task.id}`,
        json("POST", { approverIds: [ctx.alice.id], reason: "late" }),
      ],
    ];
    for (const [path, init] of refused) {
      const response = await app.request(path, init);
      expect({ path, status: response.status }).toEqual({ path, status: 409 });
    }

    const [field] = await db
      .insert(schema.customFieldDefinitionTable)
      .values({ projectId: ctx.project.id, name: "Lot", type: "text" })
      .returning();
    const fieldValue = await app.request(
      "/api/custom-field/value",
      json("PUT", { taskId: task.id, fieldId: field?.id, value: "L-7" }),
    );
    expect(fieldValue.status).toBe(409);

    // task:assign is an owner's right here; the lock still wins.
    as(ctx.user);
    const assignees = await app.request(
      `/api/task/assignees/${task.id}`,
      json("PUT", { assigneeIds: [ctx.alice.id] }),
    );
    expect(assignees.status).toBe(409);
    const deleted = await app.request(`/api/task/${task.id}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(409);
    as(ctx.requester);

    const comment = await app.request(
      "/api/activity/comment",
      json("POST", { taskId: task.id, comment: "Closed with evidence" }),
    );
    expect(comment.status).toBe(200);

    const reorder = await app.request(
      `/api/task/position/${task.id}`,
      json("PUT", { position: 5 }),
    );
    expect(reorder.status).toBe(200);

    const archive = await app.request(
      "/api/task/bulk",
      json("PATCH", { taskIds: [task.id], operation: "archive" }),
    );
    expect(archive.status).toBe(200);
  });

  it("reopens only with locked_task:reopen and records the reason", async () => {
    const ctx = await lockedTask();
    const view = await approvals(ctx);
    expect(view.locked).toBe(true);
    expect(view.can.reopen).toBe(false);

    as(ctx.requester);
    const denied = await ctx.app.request(
      `/api/task-approval/task/${ctx.task.id}/reopen`,
      json("POST", { status: "in-progress", reason: "Customer return" }),
    );
    expect(denied.status).toBe(403);

    as(ctx.user);
    const closedTarget = await ctx.app.request(
      `/api/task-approval/task/${ctx.task.id}/reopen`,
      json("POST", { status: "done", reason: "x" }),
    );
    expect(closedTarget.status).toBe(400);

    const reopened = await ctx.app.request(
      `/api/task-approval/task/${ctx.task.id}/reopen`,
      json("POST", { status: "in-progress", reason: "Customer return" }),
    );
    expect(reopened.status).toBe(200);
    expect(((await reopened.json()) as Approvals).locked).toBe(false);

    await vi.waitFor(async () => {
      const [row] = await db
        .select()
        .from(schema.activityTable)
        .where(
          and(
            eq(schema.activityTable.taskId, ctx.task.id),
            eq(schema.activityTable.type, "reopened"),
          ),
        );
      expect(row?.eventData).toMatchObject({
        reason: "Customer return",
        toColumnName: "In Progress",
      });
    });

    as(ctx.requester);
    const editable = await ctx.app.request(
      `/api/task/title/${ctx.task.id}`,
      json("PUT", { title: "Reworked" }),
    );
    expect(editable.status).toBe(200);
  });

  it("forbids writing approval history through the activity route", async () => {
    const ctx = await lockedTask();
    as(ctx.user);
    const forged = await ctx.app.request(
      "/api/activity/create",
      json("POST", {
        taskId: ctx.task.id,
        message: null,
        type: "approval_decided",
        eventData: { decision: "approved" },
      }),
    );
    expect(forged.status).toBe(400);
  });
});

describe("API integration: approvals in restricted projects", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("hides the records from outsiders and refuses approvers who can't see the project", async () => {
    const ctx = await setup();
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, ctx.project.id));
    await db.insert(projectMemberTable).values({
      projectId: ctx.project.id,
      userId: ctx.requester.id,
      role: "member",
    });

    as(ctx.alice);
    const hidden = await ctx.app.request(
      `/api/task-approval/task/${ctx.task.id}`,
    );
    expect(hidden.status).toBe(404);

    const refused = await requestApproval(ctx, { approverIds: [ctx.alice.id] });
    expect(refused.status).toBe(400);

    await db.insert(projectMemberTable).values({
      projectId: ctx.project.id,
      userId: ctx.alice.id,
      role: "member",
    });
    const allowed = await requestApproval(ctx, { approverIds: [ctx.alice.id] });
    expect(allowed.status).toBe(200);
  });
});
