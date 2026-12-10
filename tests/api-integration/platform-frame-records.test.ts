import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerAppRecordType } from "../../apps/api/src/app-record/registry";
import db, { schema } from "../../apps/api/src/database";
import {
  maintenanceOrderTable,
  maintenancePlanTable,
  postingKeyTable,
  projectMemberTable,
  qualityIssueTable,
  recordEventTable,
  recordTaskLinkTable,
  workCenterTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { deleteOrder } from "../../apps/api/src/maintenance/orders";
import { deletePlan } from "../../apps/api/src/maintenance/plans";
import { deleteWorkCenter } from "../../apps/api/src/maintenance/work-centers";
import {
  raiseSequencePastNumber,
  takeNextNumber,
  updateSequence,
} from "../../apps/api/src/numbering/service";
import { deleteIssue } from "../../apps/api/src/quality/issues";
import { appRecordEntityId } from "../../apps/api/src/record-link/service";
import { hardDeleteTasks } from "../../apps/api/src/trash/hard-delete";
import { hardDeleteProject } from "../../apps/api/src/trash/project-trash";
import { withSafePosting } from "../../apps/api/src/utils/posting/safe-posting";
import { mockAuthenticatedSession } from "./helpers/auth";
import { json } from "./helpers/cycles";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The shared services every app record uses: readable numbers, safe
// posting, and the task links and history behind <RecordTasksPanel> and
// <RecordHistory>.

type User = typeof schema.userTable.$inferSelect;

// A stand-in record type of the quality app: three records in the
// workspace it was registered for, none elsewhere. r3 belongs to a
// restricted project.
let restrictedProjectId = "";
const RECORDS = new Map([
  ["r1", { id: "r1", number: "QI-0001", title: "Leak at press 4" }],
  ["r2", { id: "r2", number: "QI-0002", title: "Burr on bracket" }],
  ["r3", { id: "r3", number: "QI-0003", title: "Secret supplier defect" }],
]);
const projectOf = (id: string) => (id === "r3" ? restrictedProjectId : null);
let recordWorkspaceId = "";

registerAppRecordType({
  type: "test_issue",
  appKey: "quality",
  permissions: { read: { task: ["read"] }, update: { task: ["update"] } },
  load: async (workspaceId, ids) =>
    new Map(
      ids.flatMap((id) => {
        const record = RECORDS.get(id);
        return record && workspaceId === recordWorkspaceId
          ? [
              [
                id,
                {
                  ...record,
                  status: "open",
                  path: `quality/issues/${id}`,
                  projectId: projectOf(id),
                },
              ],
            ]
          : [];
      }),
    ),
  findByNumber: async (workspaceId, code) =>
    workspaceId === recordWorkspaceId
      ? [...RECORDS.values()]
          .filter(
            (record) => record.number.toLowerCase() === code.toLowerCase(),
          )
          .map((record) => record.id)
      : [],
  search: async (workspaceId, text) =>
    workspaceId === recordWorkspaceId
      ? [...RECORDS.values()]
          .filter((record) =>
            `${record.number} ${record.title}`
              .toLowerCase()
              .includes(text.toLowerCase()),
          )
          .map((record) => ({
            ...record,
            status: "open",
            path: `quality/issues/${record.id}`,
            projectId: projectOf(record.id),
          }))
      : [],
});

async function scene() {
  const { user: admin, workspace } = await createWorkspaceMember({
    role: "admin",
    userName: "Ada",
  });
  recordWorkspaceId = workspace.id;
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const { user: outsider } = await createWorkspaceMember({ role: "admin" });
  const { project, columns } = await createProjectFixture({
    workspaceId: workspace.id,
  });
  const { project: secret } = await createProjectFixture({
    workspaceId: workspace.id,
    name: "Supplier audit",
  });
  await db
    .update(schema.projectTable)
    .set({ visibility: "restricted" })
    .where(eq(schema.projectTable.id, secret.id));
  restrictedProjectId = secret.id;
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      projectId: project.id,
      title: "Replace the seal",
      number: 1,
      status: columns.todo.slug,
      columnId: columns.todo.id,
      description: "",
    })
    .returning();
  if (!task) throw new Error("task not created");
  // Inserted directly, so move the project's counter past it as the API would.
  await db
    .update(schema.projectTable)
    .set({ lastTaskNumber: 1 })
    .where(eq(schema.projectTable.id, project.id));
  const { app } = createApp();
  const as =
    (user: User) =>
    (path: string, init?: RequestInit): Promise<Response> => {
      mockAuthenticatedSession(user);
      return app.request(`/api${path}`, init);
    };
  return {
    workspace,
    project,
    task,
    admin: as(admin),
    adminUser: admin,
    memberUser: member,
    secret,
    member: as(member),
    viewer: as(viewer),
    outsider: as(outsider),
  };
}

async function enableQuality(
  s: Awaited<ReturnType<typeof scene>>,
): Promise<void> {
  const response = await s.admin(
    `/workspace/${s.workspace.id}/apps/quality`,
    json("PUT", { enabled: true }),
  );
  expect(response.status).toBe(200);
}

beforeEach(async () => {
  await resetTestDatabase();
});

describe("readable numbers", () => {
  it("gives concurrent saves distinct numbers in order", async () => {
    const { workspace } = await createWorkspaceMember({ role: "admin" });
    const numbers = await Promise.all(
      Array.from({ length: 20 }, () =>
        db.transaction((tx) =>
          takeNextNumber(tx, {
            workspaceId: workspace.id,
            sequenceKey: "quality_issue",
          }),
        ),
      ),
    );
    expect(new Set(numbers).size).toBe(20);
    expect([...numbers].sort()).toEqual(
      Array.from(
        { length: 20 },
        (_, index) => `QI-${String(index + 1).padStart(4, "0")}`,
      ),
    );
  });

  it("takes no number for a save that rolls back", async () => {
    const { workspace } = await createWorkspaceMember({ role: "admin" });
    const take = () =>
      db.transaction((tx) =>
        takeNextNumber(tx, {
          workspaceId: workspace.id,
          sequenceKey: "gauge",
        }),
      );
    expect(await take()).toBe("GA-0001");
    await expect(
      db.transaction(async (tx) => {
        await takeNextNumber(tx, {
          workspaceId: workspace.id,
          sequenceKey: "gauge",
        });
        throw new Error("save failed");
      }),
    ).rejects.toThrow("save failed");
    // The counter moves inside the save's own transaction, so a rollback
    // takes its step back too; a number that was committed is never reused.
    expect(await take()).toBe("GA-0002");
  });

  it("moves past a typed number and refuses to move back", async () => {
    const { user, workspace } = await createWorkspaceMember({ role: "admin" });
    await db.transaction((tx) =>
      raiseSequencePastNumber(tx, {
        workspaceId: workspace.id,
        sequenceKey: "maintenance_order",
        number: "MO-0041",
      }),
    );
    expect(
      await db.transaction((tx) =>
        takeNextNumber(tx, {
          workspaceId: workspace.id,
          sequenceKey: "maintenance_order",
        }),
      ),
    ).toBe("MO-0042");
    await expect(
      updateSequence({
        workspaceId: workspace.id,
        sequenceKey: "maintenance_order",
        userId: user.id,
        update: { next: 5 },
      }),
    ).rejects.toMatchObject({ status: 409 });
    // A long counter is printed whole, never cut to the padding.
    await updateSequence({
      workspaceId: workspace.id,
      sequenceKey: "maintenance_order",
      userId: user.id,
      update: { next: 123456 },
    });
    expect(
      await db.transaction((tx) =>
        takeNextNumber(tx, {
          workspaceId: workspace.id,
          sequenceKey: "maintenance_order",
        }),
      ),
    ).toBe("MO-123456");
  });

  it("lets only settings managers list and change sequences", async () => {
    const s = await scene();
    await enableQuality(s);
    const list = await s.admin(`/workspace/${s.workspace.id}/numbering`);
    expect(list.status).toBe(200);
    const body = (await list.json()) as { sequences: { key: string }[] };
    expect(body.sequences.map((sequence) => sequence.key)).toContain(
      "quality_issue",
    );
    expect(
      (await s.member(`/workspace/${s.workspace.id}/numbering`)).status,
    ).toBe(403);
    expect(
      (
        await s.member(
          `/workspace/${s.workspace.id}/numbering/quality_issue`,
          json("PATCH", { prefix: "Q-" }),
        )
      ).status,
    ).toBe(403);
    const preview = await s.viewer(
      `/workspace/${s.workspace.id}/numbering/quality_issue/preview`,
    );
    expect(preview.status).toBe(200);
    expect(((await preview.json()) as { preview: string }).preview).toBe(
      "QI-0001",
    );
  });
});

describe("safe posting", () => {
  it("replays a repeated idempotency key without writing again", async () => {
    const { user, workspace } = await createWorkspaceMember({ role: "admin" });
    const run = vi.fn(async () => ({ posted: 3 }));
    const post = (key: string, scope = "test.post") =>
      withSafePosting(
        {
          workspaceId: workspace.id,
          userId: user.id,
          scope,
          recordType: "test_issue",
          recordId: "r1",
          idempotencyKey: key,
          lock: async () => ({ id: "r1" }),
        },
        run,
      );
    expect(await post("key-00000001")).toEqual({
      result: { posted: 3 },
      replayed: false,
    });
    expect(await post("key-00000001")).toEqual({
      result: { posted: 3 },
      replayed: true,
    });
    expect(run).toHaveBeenCalledTimes(1);
    await expect(post("key-00000001", "other.post")).rejects.toBeInstanceOf(
      HTTPException,
    );
  });

  it("answers 404 when the record is gone and keeps no key", async () => {
    const { user, workspace } = await createWorkspaceMember({ role: "admin" });
    await expect(
      withSafePosting(
        {
          workspaceId: workspace.id,
          userId: user.id,
          scope: "test.post",
          recordType: "test_issue",
          recordId: "gone",
          idempotencyKey: "key-00000002",
          lock: async () => undefined,
        },
        async () => "never",
      ),
    ).rejects.toMatchObject({ status: 404 });
    const keys = await db
      .select()
      .from(postingKeyTable)
      .where(
        and(
          eq(postingKeyTable.workspaceId, workspace.id),
          eq(postingKeyTable.key, "key-00000002"),
        ),
      );
    expect(keys).toEqual([]);
  });
});

describe("record task links and history", () => {
  it("links, lists, unlinks and records each step", async () => {
    const s = await scene();
    await enableQuality(s);
    const base = `/workspace/${s.workspace.id}/records/test_issue/r1`;

    const linked = await s.member(
      `${base}/tasks`,
      json("POST", { taskId: s.task.id }),
    );
    expect(linked.status).toBe(200);

    const list = await s.viewer(`${base}/tasks`);
    expect(list.status).toBe(200);
    const tasks = ((await list.json()) as { tasks: { taskId: string }[] })
      .tasks;
    expect(tasks.map((task) => task.taskId)).toEqual([s.task.id]);

    const fromTask = await s.viewer(
      `/workspace/${s.workspace.id}/tasks/${s.task.id}/records`,
    );
    expect(
      ((await fromTask.json()) as { records: { number: string }[] }).records,
    ).toEqual([expect.objectContaining({ number: "QI-0001" })]);

    const unlinked = await s.member(`${base}/tasks/${s.task.id}`, {
      method: "DELETE",
    });
    expect(unlinked.status).toBe(200);
    const after = (await (await s.viewer(`${base}/tasks`)).json()) as {
      tasks: unknown[];
    };
    expect(after.tasks).toEqual([]);

    const history = (await (await s.viewer(`${base}/history`)).json()) as {
      events: { action: string }[];
    };
    expect(history.events.map((event) => event.action)).toEqual([
      "task_unlinked",
      "task_linked",
    ]);
  });

  it("refuses viewers, outsiders, unknown records and apps that are off", async () => {
    const s = await scene();
    const base = `/workspace/${s.workspace.id}/records/test_issue/r1`;
    // The app is off: nothing is served.
    expect((await s.viewer(`${base}/tasks`)).status).toBe(403);
    await enableQuality(s);
    expect(
      (await s.viewer(`${base}/tasks`, json("POST", { taskId: s.task.id })))
        .status,
    ).toBe(403);
    // Another workspace's member is refused before the record is read.
    expect([403, 404]).toContain((await s.outsider(`${base}/tasks`)).status);
    expect(
      (
        await s.viewer(
          `/workspace/${s.workspace.id}/records/test_issue/missing/tasks`,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await s.viewer(
          `/workspace/${s.workspace.id}/records/nope_type/r1/tasks`,
        )
      ).status,
    ).toBe(404);
  });

  it("finds a record by its number through the scan lookup, read-only", async () => {
    const s = await scene();
    await enableQuality(s);
    const response = await s.viewer(
      `/workspace/${s.workspace.id}/scan/${encodeURIComponent("qi-0002")}`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      matches: { kind: string; recordId: string; path: string }[];
    };
    expect(body.matches).toEqual([
      expect.objectContaining({
        kind: "record",
        recordId: "r2",
        path: "quality/issues/r2",
      }),
    ]);
    expect(
      (await s.viewer(`/workspace/${s.workspace.id}/scan/NOTHING-HERE`)).status,
    ).toBe(404);
  });

  it("hides a record of a restricted project from people outside it", async () => {
    const s = await scene();
    await enableQuality(s);
    const base = `/workspace/${s.workspace.id}/records/test_issue/r3`;
    // The admin sees every project; the member is not in the restricted one.
    expect((await s.admin(`${base}/tasks`)).status).toBe(200);
    for (const path of [`${base}/tasks`, `${base}/history`]) {
      const response = await s.member(path);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("Secret supplier");
    }
    expect(
      (await s.member(`${base}/tasks`, json("POST", { taskId: s.task.id })))
        .status,
    ).toBe(404);
    expect(
      (await s.member(`/workspace/${s.workspace.id}/scan/QI-0003`)).status,
    ).toBe(404);
    expect(
      (await s.admin(`/workspace/${s.workspace.id}/scan/QI-0003`)).status,
    ).toBe(200);

    const search = (who: typeof s.member) =>
      who(
        `/search?q=${encodeURIComponent("supplier")}&workspaceId=${s.workspace.id}&type=records`,
      ).then((response) => response.text());
    expect(await search(s.member)).not.toContain("Secret supplier");
    expect(await search(s.admin)).toContain("Secret supplier");

    // Linked to a task the member can see, the record still stays out of
    // the task's linked records for them.
    await s.admin(`${base}/tasks`, json("POST", { taskId: s.task.id }));
    const fromTask = await s.member(
      `/workspace/${s.workspace.id}/tasks/${s.task.id}/records`,
    );
    expect(await fromTask.text()).not.toContain("Secret supplier");
  });
});

describe("task rights in the target project", () => {
  it("refuses linking or creating tasks where a project-role viewer may not change tasks", async () => {
    const s = await scene();
    await enableQuality(s);
    // The member sees the restricted project, but only as a viewer.
    await db.insert(projectMemberTable).values({
      projectId: s.secret.id,
      userId: s.memberUser.id,
      role: "viewer",
    });
    const [secretColumn] = await db
      .select()
      .from(schema.columnTable)
      .where(eq(schema.columnTable.projectId, s.secret.id))
      .limit(1);
    const [secretTask] = await db
      .insert(schema.taskTable)
      .values({
        projectId: s.secret.id,
        title: "Audit the supplier",
        // Clear of the numbers the API hands out to new tasks below.
        number: 900,
        status: secretColumn?.slug ?? "to-do",
        columnId: secretColumn?.id ?? null,
        description: "",
      })
      .returning();
    if (!secretTask) throw new Error("task not created");
    const base = `/workspace/${s.workspace.id}/records/test_issue/r1`;

    expect(
      (await s.member(`${base}/tasks`, json("POST", { taskId: secretTask.id })))
        .status,
    ).toBe(403);
    expect(
      (
        await s.member(
          `${base}/tasks/new`,
          json("POST", { projectId: s.secret.id, title: "Follow up" }),
        )
      ).status,
    ).toBe(403);
    // Linked by an admin, the member can't take the link away either.
    expect(
      (await s.admin(`${base}/tasks`, json("POST", { taskId: secretTask.id })))
        .status,
    ).toBe(200);
    expect(
      (await s.member(`${base}/tasks/${secretTask.id}`, { method: "DELETE" }))
        .status,
    ).toBe(403);
    // A project the caller can't see at all reads as missing.
    await db
      .delete(projectMemberTable)
      .where(eq(projectMemberTable.userId, s.memberUser.id));
    expect(
      (
        await s.member(
          `${base}/tasks/new`,
          json("POST", { projectId: s.secret.id, title: "Follow up" }),
        )
      ).status,
    ).toBe(404);
    // In the open project the member may do both.
    expect(
      (
        await s.member(
          `${base}/tasks/new`,
          json("POST", { projectId: s.project.id, title: "Follow up" }),
        )
      ).status,
    ).toBe(200);
    expect(
      (await s.member(`${base}/tasks`, json("POST", { taskId: s.task.id })))
        .status,
    ).toBe(200);
  });
});

describe("record clean-up", () => {
  // A second task, owned by the record under test; s.task is the task the
  // record links to.
  async function ownerTask(s: Awaited<ReturnType<typeof scene>>) {
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: s.project.id,
        title: "Record's own task",
        number: 2,
        status: s.task.status,
        columnId: s.task.columnId,
        description: "",
      })
      .returning();
    if (!task) throw new Error("task not created");
    return task;
  }

  // A task link, a history entry, a favourite and a recent visit.
  async function seedPlatformData(
    s: Awaited<ReturnType<typeof scene>>,
    recordType: string,
    recordId: string,
  ) {
    const entityId = appRecordEntityId(recordType, recordId);
    await db.insert(recordTaskLinkTable).values({
      workspaceId: s.workspace.id,
      recordType,
      recordId,
      taskId: s.task.id,
    });
    await db.insert(recordEventTable).values({
      workspaceId: s.workspace.id,
      recordType,
      recordId,
      action: "created",
    });
    await db.insert(schema.favoriteTable).values({
      userId: s.adminUser.id,
      workspaceId: s.workspace.id,
      entityType: "app_record",
      entityId,
    });
    await db.insert(schema.recentVisitTable).values({
      userId: s.adminUser.id,
      workspaceId: s.workspace.id,
      entityType: "app_record",
      entityId,
    });
  }

  async function platformData(recordType: string, recordId: string) {
    const entityId = appRecordEntityId(recordType, recordId);
    const [links, events, favorites, visits] = await Promise.all([
      db
        .select()
        .from(recordTaskLinkTable)
        .where(
          and(
            eq(recordTaskLinkTable.recordType, recordType),
            eq(recordTaskLinkTable.recordId, recordId),
          ),
        ),
      db
        .select({ action: recordEventTable.action })
        .from(recordEventTable)
        .where(
          and(
            eq(recordEventTable.recordType, recordType),
            eq(recordEventTable.recordId, recordId),
          ),
        ),
      db
        .select()
        .from(schema.favoriteTable)
        .where(eq(schema.favoriteTable.entityId, entityId)),
      db
        .select()
        .from(schema.recentVisitTable)
        .where(eq(schema.recentVisitTable.entityId, entityId)),
    ]);
    return {
      links: links.length,
      events: events.map((event) => event.action),
      favorites: favorites.length,
      visits: visits.length,
    };
  }

  async function linkedTaskStays(taskId: string) {
    const [task] = await db
      .select({ id: schema.taskTable.id })
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, taskId));
    expect(task).toBeDefined();
  }

  it("deleting a maintenance order drops its links, history, favourites and visits", async () => {
    const s = await scene();
    const own = await ownerTask(s);
    const [order] = await db
      .insert(maintenanceOrderTable)
      .values({
        workspaceId: s.workspace.id,
        taskId: own.id,
        number: "MO-0001",
      })
      .returning();
    if (!order) throw new Error("order not created");
    await seedPlatformData(s, "maintenance_order", order.id);

    await deleteOrder(order, s.adminUser.id);

    expect(await platformData("maintenance_order", order.id)).toEqual({
      links: 0,
      events: ["deleted"],
      favorites: 0,
      visits: 0,
    });
    await linkedTaskStays(s.task.id);
  });

  it("deleting an NCR drops its links, history, favourites and visits", async () => {
    const s = await scene();
    const own = await ownerTask(s);
    const [issue] = await db
      .insert(qualityIssueTable)
      .values({
        workspaceId: s.workspace.id,
        projectId: s.project.id,
        taskId: own.id,
        number: "QI-0001",
      })
      .returning();
    if (!issue) throw new Error("issue not created");
    await seedPlatformData(s, "quality_issue", issue.id);

    await deleteIssue(issue, { userId: s.adminUser.id, hidden: [] });

    expect(await platformData("quality_issue", issue.id)).toEqual({
      links: 0,
      events: ["deleted"],
      favorites: 0,
      visits: 0,
    });
    await linkedTaskStays(s.task.id);
  });

  it("purging the task an NCR or order belongs to drops that record's data", async () => {
    const s = await scene();
    const own = await ownerTask(s);
    const [issue] = await db
      .insert(qualityIssueTable)
      .values({
        workspaceId: s.workspace.id,
        projectId: s.project.id,
        taskId: own.id,
        number: "QI-0001",
      })
      .returning();
    const [order] = await db
      .insert(maintenanceOrderTable)
      .values({
        workspaceId: s.workspace.id,
        taskId: own.id,
        number: "MO-0001",
      })
      .returning();
    if (!issue || !order) throw new Error("records not created");
    await seedPlatformData(s, "quality_issue", issue.id);
    await seedPlatformData(s, "maintenance_order", order.id);
    // A record whose task is not purged keeps everything.
    await seedPlatformData(s, "test_issue", "r1");

    await hardDeleteTasks([own.id], s.adminUser.id);

    const gone = { links: 0, events: [], favorites: 0, visits: 0 };
    expect(await platformData("quality_issue", issue.id)).toEqual(gone);
    expect(await platformData("maintenance_order", order.id)).toEqual(gone);
    expect(await platformData("test_issue", "r1")).toEqual({
      links: 1,
      events: ["created"],
      favorites: 1,
      visits: 1,
    });
    await linkedTaskStays(s.task.id);
  });

  it("purging a project drops the data of the records its tasks own", async () => {
    const s = await scene();
    const { project: doomed, columns } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    const [own] = await db
      .insert(schema.taskTable)
      .values({
        projectId: doomed.id,
        title: "Record's own task",
        number: 1,
        status: columns.todo.slug,
        columnId: columns.todo.id,
        description: "",
      })
      .returning();
    if (!own) throw new Error("task not created");
    const [issue] = await db
      .insert(qualityIssueTable)
      .values({
        workspaceId: s.workspace.id,
        projectId: doomed.id,
        taskId: own.id,
        number: "QI-0001",
      })
      .returning();
    const [order] = await db
      .insert(maintenanceOrderTable)
      .values({
        workspaceId: s.workspace.id,
        taskId: own.id,
        number: "MO-0001",
      })
      .returning();
    if (!issue || !order) throw new Error("records not created");
    await seedPlatformData(s, "quality_issue", issue.id);
    await seedPlatformData(s, "maintenance_order", order.id);

    expect(await hardDeleteProject(doomed, s.adminUser.id)).not.toBeNull();

    const gone = { links: 0, events: [], favorites: 0, visits: 0 };
    expect(await platformData("quality_issue", issue.id)).toEqual(gone);
    expect(await platformData("maintenance_order", order.id)).toEqual(gone);
    await linkedTaskStays(s.task.id);
  });

  it("deleting a work center or a plan drops its links, history, favourites and visits", async () => {
    const s = await scene();
    const [center] = await db
      .insert(workCenterTable)
      .values({ workspaceId: s.workspace.id, name: "Press 4" })
      .returning();
    const [plan] = await db
      .insert(maintenancePlanTable)
      .values({
        workspaceId: s.workspace.id,
        name: "Grease the press",
        frequency: "monthly",
        anchorDate: "2026-12-01",
      })
      .returning();
    if (!center || !plan) throw new Error("records not created");
    await seedPlatformData(s, "work_center", center.id);
    await seedPlatformData(s, "maintenance_plan", plan.id);

    expect((await deleteWorkCenter(center, s.adminUser.id)).deleted).toBe(true);
    await deletePlan(plan, s.adminUser.id);

    // Only the "deleted" history entry stays.
    const gone = { links: 0, events: ["deleted"], favorites: 0, visits: 0 };
    expect(await platformData("work_center", center.id)).toEqual(gone);
    expect(await platformData("maintenance_plan", plan.id)).toEqual(gone);
    await linkedTaskStays(s.task.id);
  });

  it("purging a linked task removes only that link", async () => {
    const s = await scene();
    await seedPlatformData(s, "test_issue", "r1");

    await hardDeleteTasks([s.task.id], s.adminUser.id);

    expect(await platformData("test_issue", "r1")).toEqual({
      links: 0,
      events: ["created"],
      favorites: 1,
      visits: 1,
    });
  });
});
