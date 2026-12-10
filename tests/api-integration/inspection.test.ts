import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  inspectionRunTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  taskRecurrenceTable,
  unitTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { claimTaskNumber } from "../../apps/api/src/task/controllers/claim-task-numbers";
import { spawnNextInstance } from "../../apps/api/src/task-recurrence/spawn";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Inspection checklists (frontline round, rank 5): the opt-in feature gate,
// roles, versioned checklists, scoring with critical items and number
// limits, read-only completed runs and amendments, follow-up tasks (also
// across projects, with restricted projects hidden) and fresh runs on each
// occurrence of a repeating task.

type User = typeof schema.userTable.$inferSelect;
type Run = {
  id: string;
  status: string;
  score: number | null;
  outcome: string | null;
  criticalFailed: boolean;
  failedCount: number;
  version: number | null;
  sections: { items: { id: string }[] }[];
  answers: {
    itemId: string;
    state: string;
    followUpTask: { id: string; projectId: string } | null;
    followUpHidden: boolean;
  }[];
  amendments: { reason: string; scoreBefore: number; scoreAfter: number }[];
  signOff: { statement: string; by: { id: string } } | null;
  blockers: { itemId: string; reason: string }[];
  canAnswer: boolean;
  canAmend: boolean;
};

const app = () => createApp().app;

async function call(user: User, method: string, path: string, body?: unknown) {
  mockAuthenticatedSession(user);
  return app().request(`/api/inspection${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function ok<T>(response: Response): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as T;
}

const forklift = {
  name: "Forklift pre-shift",
  sections: [
    {
      id: "visual",
      title: "Visual, motor off",
      items: [
        { id: "forks", kind: "pass_fail", label: "Forks", critical: true },
        {
          id: "tyres",
          kind: "pass_fail",
          label: "Tyres",
          photoOnFail: true,
          weight: 2,
        },
        {
          id: "hours",
          kind: "number",
          label: "Hour meter",
          required: true,
          min: 0,
          max: 5000,
          unit: "h",
        },
      ],
    },
    {
      id: "operational",
      title: "Operational, motor on",
      items: [
        { id: "horn", kind: "pass_fail", label: "Horn", required: true },
        { id: "notes", kind: "text", label: "Notes" },
      ],
    },
  ],
};

async function enable(projectId: string) {
  await db
    .update(schema.projectTable)
    .set({ inspectionsEnabled: true })
    .where(eq(schema.projectTable.id, projectId));
}

async function createTask(
  projectId: string,
  createdBy: string,
  title = "Truck 7 check",
) {
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId,
      title,
      number: await claimTaskNumber(projectId),
      status: "to-do",
      createdBy,
    })
    .returning();
  if (!task) throw new Error("task");
  return task;
}

async function addPhoto(
  task: { id: string; projectId: string },
  workspaceId: string,
) {
  const [asset] = await db
    .insert(schema.assetTable)
    .values({
      workspaceId,
      projectId: task.projectId,
      taskId: task.id,
      objectKey: `test/${randomUUID()}`,
      filename: "photo.jpg",
      mimeType: "image/jpeg",
      size: 10,
      kind: "image",
      surface: "attachment",
    })
    .returning();
  if (!asset) throw new Error("asset");
  return asset.id;
}

async function setup(options: { enabled?: boolean } = {}) {
  const owner = await createWorkspaceMember({ role: "owner" });
  const workspaceId = owner.workspace.id;
  const { project } = await createProjectFixture({ workspaceId, slug: "ops" });
  if (options.enabled !== false) await enable(project.id);
  const member = await addWorkspaceMember(workspaceId, "member");
  const viewer = await addWorkspaceMember(workspaceId, "viewer");
  const task = await createTask(project.id, owner.user.id);
  return { owner: owner.user, workspaceId, project, member, viewer, task };
}

/** An item whose routing has one operation, with the links given. */
async function addRouting(
  workspaceId: string,
  links: {
    processId?: string;
    workCenterId?: string;
    inspectionChecklistId?: string;
  },
) {
  const [unit] = await db
    .insert(unitTable)
    .values({
      workspaceId,
      code: `ea-${Math.random().toString(36).slice(2, 8)}`,
      name: "Each",
      dimension: "count",
    })
    .returning();
  if (!unit) throw new Error("no unit");
  const [item] = await db
    .insert(itemTable)
    .values({
      workspaceId,
      number: `IT-${Math.random().toString(36).slice(2, 8)}`,
      kind: "part",
      name: "Shaft",
      unitId: unit.id,
    })
    .returning();
  if (!item) throw new Error("no item");
  const [method] = await db
    .insert(itemMethodTable)
    .values({ workspaceId, itemId: item.id, version: 1 })
    .returning();
  if (!method) throw new Error("no method");
  const [operation] = await db
    .insert(itemMethodOperationTable)
    .values({ workspaceId, methodId: method.id, name: "Turn", ...links })
    .returning();
  if (!operation) throw new Error("no operation");
  return operation;
}

async function createChecklist(
  user: User,
  projectId: string,
  extra: Record<string, unknown> = {},
) {
  return ok<{ id: string; currentVersion: number }>(
    await call(user, "POST", `/project/${projectId}/checklists`, {
      ...forklift,
      ...extra,
    }),
  );
}

async function startRun(user: User, taskId: string, checklistId: string) {
  return ok<Run>(
    await call(user, "POST", `/task/${taskId}`, { checklistId, start: true }),
  );
}

function answer(user: User, runId: string, itemId: string, body: unknown) {
  return call(user, "PUT", `/run/${runId}/items/${itemId}`, body);
}

const SIGN_OFF = { statement: "I performed this inspection." };

describe("API integration: inspections", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("rejects anonymous callers and answers 403 while the feature is off", async () => {
    const { project, owner } = await setup({ enabled: false });
    mockAnonymousSession();
    expect(
      (await app().request(`/api/inspection/project/${project.id}/checklists`))
        .status,
    ).toBe(401);
    expect(
      (await call(owner, "GET", `/project/${project.id}/checklists`)).status,
    ).toBe(403);
    expect(
      (await call(owner, "POST", `/project/${project.id}/checklists`, forklift))
        .status,
    ).toBe(403);
  });

  it("lets only project:update manage checklists, and versions edits", async () => {
    const { project, owner, member, viewer, task } = await setup();
    expect(
      (
        await call(
          member,
          "POST",
          `/project/${project.id}/checklists`,
          forklift,
        )
      ).status,
    ).toBe(403);
    const checklist = await createChecklist(owner, project.id);
    expect(checklist.currentVersion).toBe(1);
    expect(
      (await call(viewer, "GET", `/project/${project.id}/checklists`)).status,
    ).toBe(200);

    const run = await startRun(member, task.id, checklist.id);
    expect(run.version).toBe(1);

    // Same items: no new version. Changed items: version 2.
    const same = await ok<{ currentVersion: number }>(
      await call(owner, "PATCH", `/checklist/${checklist.id}`, {
        name: "Forklift check",
        sections: forklift.sections,
      }),
    );
    expect(same.currentVersion).toBe(1);
    const edited = await ok<{ currentVersion: number }>(
      await call(owner, "PATCH", `/checklist/${checklist.id}`, {
        sections: [
          {
            ...forklift.sections[0],
            items: [{ id: "forks", kind: "pass_fail", label: "Forks" }],
          },
        ],
      }),
    );
    expect(edited.currentVersion).toBe(2);

    // The run keeps the version it started with.
    const again = await ok<Run>(await call(member, "GET", `/run/${run.id}`));
    expect(again.version).toBe(1);
    expect(again.sections.flatMap((s) => s.items)).toHaveLength(5);

    // Used checklists archive rather than delete.
    expect(
      (await call(owner, "DELETE", `/checklist/${checklist.id}`)).status,
    ).toBe(409);
  });

  it("refuses deleting a checklist a routing operation uses", async () => {
    const { project, owner, workspaceId } = await setup();
    const checklist = await createChecklist(owner, project.id);
    const operation = await addRouting(workspaceId, {
      inspectionChecklistId: checklist.id,
    });
    const refused = await call(owner, "DELETE", `/checklist/${checklist.id}`);
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("Routings use this checklist");

    await db
      .delete(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.id, operation.id));
    expect(
      (await call(owner, "DELETE", `/checklist/${checklist.id}`)).status,
    ).toBe(200);
  });

  it("scores a run, fails it on a critical item and checks number limits", async () => {
    const { project, owner, member, task } = await setup();
    const checklist = await createChecklist(owner, project.id, {
      passScore: 50,
    });
    const run = await startRun(member, task.id, checklist.id);

    // Required items block completion.
    let detail = await ok<Run>(
      await answer(member, run.id, "tyres", { result: "fail" }),
    );
    expect(detail.blockers).toEqual(
      expect.arrayContaining([
        { itemId: "tyres", reason: "photo_required" },
        { itemId: "hours", reason: "required" },
        { itemId: "horn", reason: "required" },
      ]),
    );
    expect(
      (await call(member, "POST", `/run/${run.id}/complete`, SIGN_OFF)).status,
    ).toBe(400);

    // A photo of another task is refused; one of this task is kept.
    const other = await createTask(project.id, owner.id, "Other");
    const stranger = await addPhoto(other, project.workspaceId);
    expect(
      (await answer(member, run.id, "tyres", { photoIds: [stranger] })).status,
    ).toBe(400);
    const photo = await addPhoto(task, project.workspaceId);
    await ok(await answer(member, run.id, "tyres", { photoIds: [photo] }));

    detail = await ok<Run>(
      await answer(member, run.id, "hours", { numberValue: 6000 }),
    );
    expect(detail.answers.find((a) => a.itemId === "hours")?.state).toBe(
      "fail",
    );
    await ok(await answer(member, run.id, "hours", { numberValue: 1200 }));
    await ok(await answer(member, run.id, "horn", { result: "pass" }));
    await ok(await answer(member, run.id, "forks", { result: "fail" }));

    // Someone else cannot answer or complete it.
    expect(
      (await answer(owner, run.id, "horn", { result: "fail" })).status,
    ).toBe(403);

    const done = await ok<Run>(
      await call(member, "POST", `/run/${run.id}/complete`, SIGN_OFF),
    );
    // Passed: hours (1) + horn (1) of forks 1 + tyres 2 + hours 1 + horn 1.
    expect(done).toMatchObject({
      status: "completed",
      score: 40,
      outcome: "fail",
      criticalFailed: true,
      failedCount: 2,
    });
    expect(done.signOff).toMatchObject({
      statement: SIGN_OFF.statement,
      by: { id: member.id },
    });

    const [activity] = await db
      .select()
      .from(schema.activityTable)
      .where(
        and(
          eq(schema.activityTable.taskId, task.id),
          eq(schema.activityTable.type, "inspection_completed"),
        ),
      );
    expect(activity?.eventData).toMatchObject({ outcome: "fail", score: 40 });
  });

  it("keeps completed runs read-only and records amendments", async () => {
    const { project, owner, member, viewer, task } = await setup();
    const checklist = await createChecklist(owner, project.id);
    const run = await startRun(member, task.id, checklist.id);
    await ok(await answer(member, run.id, "hours", { numberValue: 10 }));
    await ok(await answer(member, run.id, "horn", { result: "fail" }));
    const done = await ok<Run>(
      await call(member, "POST", `/run/${run.id}/complete`, SIGN_OFF),
    );
    expect(done).toMatchObject({ score: 50, outcome: "fail" });

    expect(
      (await answer(member, run.id, "horn", { result: "pass" })).status,
    ).toBe(409);
    expect((await call(member, "DELETE", `/run/${run.id}`)).status).toBe(409);
    expect(
      (
        await call(viewer, "POST", `/run/${run.id}/amend`, {
          itemId: "horn",
          result: "pass",
          reason: "Re-tested",
        })
      ).status,
    ).toBe(403);
    // Another member is neither the performer nor a manager.
    const other = await addWorkspaceMember(project.workspaceId, "member");
    expect(
      (
        await call(other, "POST", `/run/${run.id}/amend`, {
          itemId: "horn",
          result: "pass",
          reason: "Re-tested",
        })
      ).status,
    ).toBe(403);

    const amended = await ok<Run>(
      await call(member, "POST", `/run/${run.id}/amend`, {
        itemId: "horn",
        result: "pass",
        reason: "Horn wire was loose; re-tested after the fix",
      }),
    );
    expect(amended).toMatchObject({
      score: 100,
      outcome: "pass",
      status: "completed",
    });
    expect(amended.amendments).toMatchObject([
      { scoreBefore: 50, scoreAfter: 100 },
    ]);
    // The sign-off stays the performer's.
    expect(amended.signOff?.by.id).toBe(member.id);
    // Required items cannot be cleared by an amendment.
    expect(
      (
        await call(owner, "POST", `/run/${run.id}/amend`, {
          itemId: "horn",
          result: null,
          reason: "x",
        })
      ).status,
    ).toBe(400);
  });

  it("records a whole inspection at once and opens follow-ups automatically", async () => {
    const { project, owner, member, task } = await setup();
    const checklist = await createChecklist(owner, project.id, {
      followUpMode: "auto",
      followUpAssigneeId: owner.id,
      followUpDueDays: 1,
    });
    const run = await ok<Run>(
      await call(member, "POST", `/task/${task.id}/record`, {
        checklistId: checklist.id,
        location: "Truck 7",
        answers: [
          { itemId: "hours", numberValue: 10 },
          { itemId: "horn", result: "fail", comment: "No sound" },
        ],
        ...SIGN_OFF,
      }),
    );
    expect(run.status).toBe("completed");
    const horn = run.answers.find((a) => a.itemId === "horn");
    expect(horn?.followUpTask?.projectId).toBe(project.id);

    const [followUp] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, horn?.followUpTask?.id ?? ""));
    expect(followUp?.title).toContain("Horn");
    expect(followUp?.description).toContain("No sound");
    expect(followUp?.dueDate).not.toBeNull();
    const [assignee] = await db
      .select()
      .from(schema.taskAssigneeTable)
      .where(eq(schema.taskAssigneeTable.taskId, followUp?.id ?? ""));
    expect(assignee?.userId).toBe(owner.id);

    // The follow-up points back to the inspection.
    const origin = await ok<{ followUpOf: { runId: string; itemId: string } }>(
      await call(member, "GET", `/task/${followUp?.id}`),
    );
    expect(origin.followUpOf).toMatchObject({ runId: run.id, itemId: "horn" });

    // One per item.
    expect(
      (await call(member, "POST", `/run/${run.id}/items/horn/follow-up`, {}))
        .status,
    ).toBe(409);
    // Invalid answers store nothing.
    const before = await db.select().from(inspectionRunTable);
    expect(
      (
        await call(member, "POST", `/task/${task.id}/record`, {
          checklistId: checklist.id,
          answers: [{ itemId: "hours", numberValue: 10 }],
          ...SIGN_OFF,
        })
      ).status,
    ).toBe(400);
    expect(await db.select().from(inspectionRunTable)).toHaveLength(
      before.length,
    );
  });

  it("opens follow-ups in another project only with task:create there, and hides restricted projects", async () => {
    const { project, owner, member, task } = await setup();
    const { project: maintenance } = await createProjectFixture({
      workspaceId: project.workspaceId,
      slug: "mnt",
    });
    const { project: secret } = await createProjectFixture({
      workspaceId: project.workspaceId,
      slug: "sec",
    });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, secret.id));

    const checklist = await createChecklist(owner, project.id);
    const run = await ok<Run>(
      await call(member, "POST", `/task/${task.id}/record`, {
        checklistId: checklist.id,
        answers: [
          { itemId: "hours", numberValue: 10 },
          { itemId: "horn", result: "fail" },
          { itemId: "forks", result: "fail" },
        ],
        ...SIGN_OFF,
      }),
    );
    expect(
      run.answers.find((a) => a.itemId === "horn")?.followUpTask,
    ).toBeNull();

    // A restricted project the member is not in reads as missing.
    expect(
      (
        await call(member, "POST", `/run/${run.id}/items/horn/follow-up`, {
          projectId: secret.id,
        })
      ).status,
    ).toBe(404);
    // A viewer has no task:create anywhere (and no task:update here).
    const viewer = await addWorkspaceMember(project.workspaceId, "viewer");
    expect(
      (
        await call(viewer, "POST", `/run/${run.id}/items/horn/follow-up`, {
          projectId: maintenance.id,
        })
      ).status,
    ).toBe(403);
    // An item that passed or was not failed cannot open one.
    expect(
      (await call(member, "POST", `/run/${run.id}/items/hours/follow-up`, {}))
        .status,
    ).toBe(400);

    const created = await ok<{ task: { id: string; projectId: string } }>(
      await call(member, "POST", `/run/${run.id}/items/horn/follow-up`, {
        projectId: maintenance.id,
      }),
    );
    expect(created.task.projectId).toBe(maintenance.id);

    // The owner may open one in the restricted project; the member then
    // sees it as hidden.
    await ok(
      await call(owner, "POST", `/run/${run.id}/items/forks/follow-up`, {
        projectId: secret.id,
      }),
    );
    const seen = await ok<Run>(await call(member, "GET", `/run/${run.id}`));
    const forks = seen.answers.find((a) => a.itemId === "forks");
    expect(forks).toMatchObject({ followUpTask: null, followUpHidden: true });
  });

  it("answers 404 for runs and checklists of a restricted project", async () => {
    const { project, owner, member, task } = await setup();
    const checklist = await createChecklist(owner, project.id);
    const run = await startRun(owner, task.id, checklist.id);
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, project.id));
    expect((await call(member, "GET", `/run/${run.id}`)).status).toBe(404);
    expect(
      (await call(member, "GET", `/checklist/${checklist.id}`)).status,
    ).toBe(404);
    expect((await call(member, "GET", `/task/${task.id}`)).status).toBe(404);
    expect(
      (await call(member, "GET", `/project/${project.id}/runs`)).status,
    ).toBe(404);
  });

  it("lists, filters and exports a project's runs", async () => {
    const { project, owner, member, task } = await setup();
    const checklist = await createChecklist(owner, project.id);
    for (const horn of ["pass", "fail", "pass"]) {
      await ok(
        await call(member, "POST", `/task/${task.id}/record`, {
          checklistId: checklist.id,
          answers: [
            { itemId: "hours", numberValue: 1 },
            { itemId: "horn", result: horn },
          ],
          ...SIGN_OFF,
        }),
      );
    }
    await startRun(owner, task.id, checklist.id);

    const all = await ok<{
      runs: unknown[];
      summary: {
        total: number;
        completed: number;
        failed: number;
        failRate: number;
      };
    }>(await call(member, "GET", `/project/${project.id}/runs`));
    expect(all.summary).toMatchObject({ total: 4, completed: 3, failed: 1 });
    expect(all.summary.failRate).toBeCloseTo(1 / 3);

    const failed = await ok<{ runs: unknown[] }>(
      await call(member, "GET", `/project/${project.id}/runs?outcome=fail`),
    );
    expect(failed.runs).toHaveLength(1);
    const mine = await ok<{ runs: unknown[] }>(
      await call(
        member,
        "GET",
        `/project/${project.id}/runs?performerId=${owner.id}`,
      ),
    );
    expect(mine.runs).toHaveLength(1);
    const paged = await ok<{ runs: unknown[]; nextCursor: string }>(
      await call(member, "GET", `/project/${project.id}/runs?limit=3`),
    );
    expect(paged.runs).toHaveLength(3);
    const rest = await ok<{ runs: unknown[]; nextCursor: string | null }>(
      await call(
        member,
        "GET",
        `/project/${project.id}/runs?limit=3&cursor=${paged.nextCursor}`,
      ),
    );
    expect(rest.runs).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();

    const csv = await call(
      member,
      "GET",
      `/project/${project.id}/runs/export?status=completed`,
    );
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const lines = (await csv.text()).trim().split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain("Forklift pre-shift");
  });

  it("gives each occurrence of a repeating task a fresh pending run", async () => {
    const { project, owner, member, task } = await setup();
    const checklist = await createChecklist(owner, project.id);
    await ok(
      await call(member, "POST", `/task/${task.id}/record`, {
        checklistId: checklist.id,
        location: "Truck 7",
        answers: [
          { itemId: "hours", numberValue: 1 },
          { itemId: "horn", result: "pass" },
        ],
        ...SIGN_OFF,
      }),
    );
    mockAuthenticatedSession(owner);
    const rule = await app().request(`/api/task-recurrence/${task.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ frequency: "daily" }),
    });
    expect(rule.status, await rule.clone().text()).toBe(200);
    await db
      .update(schema.taskTable)
      .set({ status: "done", completedAt: new Date() })
      .where(eq(schema.taskTable.id, task.id));
    const [recurrence] = await db
      .select()
      .from(taskRecurrenceTable)
      .where(eq(taskRecurrenceTable.taskId, task.id));
    const spawned = await spawnNextInstance({
      ruleId: recurrence?.id ?? "",
      sourceTaskId: task.id,
      reason: "completion",
      actorId: owner.id,
    });
    expect(spawned).not.toBeNull();

    const next = await ok<{
      runs: { status: string; location: string; checklistId: string }[];
    }>(await call(member, "GET", `/task/${spawned?.task.id}`));
    expect(next.runs).toEqual([
      expect.objectContaining({
        status: "pending",
        location: "Truck 7",
        checklistId: checklist.id,
      }),
    ]);
    // The source keeps its completed run.
    const source = await ok<{ runs: { status: string }[] }>(
      await call(member, "GET", `/task/${task.id}`),
    );
    expect(source.runs.map((r) => r.status)).toEqual(["completed"]);
  });

  it("lets a pending run be started by anyone with task:update and discarded", async () => {
    const { project, owner, member, viewer, task } = await setup();
    const checklist = await createChecklist(owner, project.id);
    const pending = await ok<Run>(
      await call(owner, "POST", `/task/${task.id}`, {
        checklistId: checklist.id,
      }),
    );
    expect(pending.status).toBe("pending");
    expect(
      (await call(viewer, "POST", `/run/${pending.id}/start`, {})).status,
    ).toBe(403);
    const started = await ok<Run>(
      await call(member, "POST", `/run/${pending.id}/start`, {
        location: "Dock 3",
      }),
    );
    expect(started).toMatchObject({ status: "in_progress", canAnswer: true });
    expect(
      (await call(member, "POST", `/run/${pending.id}/start`, {})).status,
    ).toBe(409);
    // Another member may not discard someone else's run in progress.
    const other = await addWorkspaceMember(project.workspaceId, "member");
    expect((await call(other, "DELETE", `/run/${pending.id}`)).status).toBe(
      403,
    );
    await ok(await call(member, "DELETE", `/run/${pending.id}`));
    expect((await call(member, "GET", `/run/${pending.id}`)).status).toBe(404);
  });

  it("refuses answering, completing or discarding a run once its task is locked", async () => {
    const { project, owner, member, task } = await setup();
    const checklist = await createChecklist(owner, project.id);
    const run = await startRun(member, task.id, checklist.id);
    await ok(await answer(member, run.id, "horn", { result: "pass" }));

    // The task closes in a column that locks its tasks.
    const [done] = await db
      .update(schema.columnTable)
      .set({ locksTasks: true })
      .where(
        and(
          eq(schema.columnTable.projectId, project.id),
          eq(schema.columnTable.slug, "done"),
        ),
      )
      .returning();
    if (!done) throw new Error("done column");
    await db
      .update(schema.taskTable)
      .set({ status: "done", columnId: done.id })
      .where(eq(schema.taskTable.id, task.id));

    const refused = [
      await answer(member, run.id, "forks", { result: "pass" }),
      await call(member, "POST", `/run/${run.id}/complete`, SIGN_OFF),
      await call(member, "DELETE", `/run/${run.id}`),
    ];
    for (const response of refused) {
      expect(response.status, await response.clone().text()).toBe(409);
      expect(await response.text()).toContain("locked");
    }
    // Nothing changed: the run is still in progress with one answer.
    const [stored] = await db
      .select({ status: inspectionRunTable.status })
      .from(inspectionRunTable)
      .where(eq(inspectionRunTable.id, run.id));
    expect(stored?.status).toBe("in_progress");
  });
});
