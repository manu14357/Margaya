import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  maintenanceOrderTable,
  processTable,
  projectMemberTable,
  recordEventTable,
  registerItemTable,
  unitTable,
  workCenterTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { syncOrdersForTasks } from "../../apps/api/src/maintenance/orders";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  addWorkspaceMember,
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// The Maintenance app end to end: the app gate, permissions, workspace
// boundaries, the derived down state and its events, safe delete, closed
// orders, floor requests and preventive plans that never double-create.

type User = typeof schema.userTable.$inferSelect;

const published: { type: string; data: Record<string, unknown> }[] = [];
const WATCHED = [
  "maintenance.work_center_down",
  "maintenance.work_center_up",
  "maintenance.order_created",
  "maintenance.order_completed",
];

beforeAll(async () => {
  for (const type of WATCHED) {
    await subscribeToEvent<Record<string, unknown>>(type, async (data) => {
      published.push({ type, data });
    });
  }
});

beforeEach(async () => {
  await resetTestDatabase();
  published.length = 0;
});

async function scene({ appOn = true } = {}) {
  const { user: owner, workspace } = await createWorkspaceMember({
    role: "owner",
  });
  const member = await addWorkspaceMember(workspace.id, "member");
  const viewer = await addWorkspaceMember(workspace.id, "viewer");
  const { project, columns } = await createProjectFixture({
    workspaceId: workspace.id,
  });
  if (appOn) {
    await db.insert(workspaceAppTable).values({
      workspaceId: workspace.id,
      appKey: "maintenance",
      enabled: true,
      enabledBy: owner.id,
    });
  }
  const { app } = createApp();
  const call = async (
    as: User,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api/maintenance${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  const w = `/workspace/${workspace.id}`;
  const addWorkCenter = async (name: string) => {
    const res = await call(owner, "POST", `${w}/work-centers`, { name });
    expect(res.status).toBe(200);
    return (await res.json()) as { id: string; down: boolean };
  };
  const raise = async (body: Record<string, unknown>, as: User = owner) =>
    call(as, "POST", "/orders", {
      projectId: project.id,
      title: "Hydraulic leak",
      ...body,
    });
  return {
    owner,
    member,
    viewer,
    workspace,
    project,
    columns,
    call,
    w,
    addWorkCenter,
    raise,
  };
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

async function completeTask(
  taskId: string,
  doneColumnId: string,
  actorId: string,
) {
  await db
    .update(schema.taskTable)
    .set({ columnId: doneColumnId, status: "done" })
    .where(eq(schema.taskTable.id, taskId));
  await syncOrdersForTasks([taskId], actorId);
}

describe("app gate and permissions", () => {
  it("answers 403 APP_DISABLED while Maintenance is off", async () => {
    const s = await scene({ appOn: false });
    const res = await s.call(s.owner, "GET", `${s.w}/work-centers`);
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("APP_DISABLED");
  });

  it("lets members raise orders but not manage work centers; viewers only read", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    expect(
      (await s.call(s.member, "POST", `${s.w}/work-centers`, { name: "X" }))
        .status,
    ).toBe(403);
    expect(
      (await s.call(s.member, "DELETE", `/work-centers/${wc.id}`)).status,
    ).toBe(403);
    expect((await s.raise({ workCenterId: wc.id }, s.member)).status).toBe(200);
    expect((await s.raise({ workCenterId: wc.id }, s.viewer)).status).toBe(403);
    expect((await s.call(s.viewer, "GET", `${s.w}/orders`)).status).toBe(200);
    expect((await s.call(s.viewer, "GET", `${s.w}/work-centers`)).status).toBe(
      200,
    );
  });

  it("hides another workspace's records as missing", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    const order = await (await s.raise({ workCenterId: wc.id })).json();
    const other = await createWorkspaceMember({ role: "owner" });
    expect(
      (await s.call(other.user, "GET", `/work-centers/${wc.id}`)).status,
    ).toBe(404);
    expect(
      (await s.call(other.user, "GET", `/orders/${order.id}`)).status,
    ).toBe(404);
    // A work center of another workspace can't be named on an order.
    const res = await s.call(
      other.user,
      "GET",
      `/workspace/${s.workspace.id}/orders`,
    );
    expect([403, 404]).toContain(res.status);
  });
});

describe("work centers", () => {
  it("refuses duplicate names and deletes only what nothing uses", async () => {
    const s = await scene();
    const used = await s.addWorkCenter("Press 1");
    expect(
      (
        await s.call(s.owner, "POST", `${s.w}/work-centers`, {
          name: "press 1",
        })
      ).status,
    ).toBe(409);
    await s.raise({ workCenterId: used.id });

    const blocked = await (
      await s.call(s.owner, "DELETE", `/work-centers/${used.id}`)
    ).json();
    expect(blocked.deleted).toBe(false);
    expect(blocked.references).toEqual([{ key: "orders", count: 1 }]);
    expect(
      await db
        .select()
        .from(workCenterTable)
        .where(eq(workCenterTable.id, used.id)),
    ).toHaveLength(1);

    const free = await s.addWorkCenter("Lathe 2");
    const done = await (
      await s.call(s.owner, "DELETE", `/work-centers/${free.id}`)
    ).json();
    expect(done.deleted).toBe(true);
  });

  it("keeps a work center or process a routing uses, and says so", async () => {
    const s = await scene();
    const center = await s.addWorkCenter("Lathe 3");
    const [process] = await db
      .insert(processTable)
      .values({ workspaceId: s.workspace.id, name: "Turning", type: "process" })
      .returning();
    if (!process) throw new Error("no process");
    const operation = await addRouting(s.workspace.id, {
      workCenterId: center.id,
      processId: process.id,
    });

    const blocked = await (
      await s.call(s.owner, "DELETE", `/work-centers/${center.id}`)
    ).json();
    expect(blocked).toEqual({
      deleted: false,
      references: [{ key: "routings", count: 1 }],
    });
    // Needs the regenerated migration: process_id restricts (was set null).
    const refused = await s.call(s.owner, "DELETE", `/processes/${process.id}`);
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("deactivate it instead");
    const [still] = await db
      .select({ processId: itemMethodOperationTable.processId })
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.id, operation.id));
    expect(still?.processId).toBe(process.id);

    await db
      .delete(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.id, operation.id));
    expect(
      (await s.call(s.owner, "DELETE", `/processes/${process.id}`)).status,
    ).toBe(200);
    const done = await (
      await s.call(s.owner, "DELETE", `/work-centers/${center.id}`)
    ).json();
    expect(done.deleted).toBe(true);
  });

  it("imports all rows or none", async () => {
    const s = await scene();
    const bad = await s.call(s.owner, "POST", `${s.w}/work-centers/import`, {
      csv: "name,always_on\nPress 1,yes\nPress 2,maybe\n",
      dryRun: false,
    });
    expect(bad.status).toBeLessThan(500);
    expect(await db.select().from(workCenterTable)).toHaveLength(0);

    const good = await s.call(s.owner, "POST", `${s.w}/work-centers/import`, {
      csv: "name,always_on\nPress 1,yes\nPress 2,no\n",
      dryRun: false,
    });
    expect(good.status).toBe(200);
    expect(await db.select().from(workCenterTable)).toHaveLength(2);
  });
});

describe("orders and the down state", () => {
  it("numbers orders, holds the work center down until done, and publishes ids only", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    const res = await s.raise({ workCenterId: wc.id, impact: "down" });
    expect(res.status).toBe(200);
    const order = await res.json();
    expect(order.number).toMatch(/^MO-0*1$/);
    expect(order.task.priority).toBe("urgent");

    const down = await (
      await s.call(s.owner, "GET", `/work-centers/${wc.id}`)
    ).json();
    expect(down.down).toBe(true);
    expect(
      published.some((e) => e.type === "maintenance.work_center_down"),
    ).toBe(true);

    await completeTask(order.task.id, s.columns.done.id, s.owner.id);
    const after = await (
      await s.call(s.owner, "GET", `/orders/${order.id}`)
    ).json();
    expect(after.status).toBe("completed");
    expect(after.actualEnd).not.toBeNull();
    const up = await (
      await s.call(s.owner, "GET", `/work-centers/${wc.id}`)
    ).json();
    expect(up.down).toBe(false);
    expect(published.some((e) => e.type === "maintenance.work_center_up")).toBe(
      true,
    );
    expect(
      published.some((e) => e.type === "maintenance.order_completed"),
    ).toBe(true);

    for (const event of published) {
      expect(JSON.stringify(event.data)).not.toMatch(/Hydraulic leak/);
    }
  });

  it("refuses a down order that names nothing, and locks a closed order to its actuals", async () => {
    const s = await scene();
    expect((await s.raise({ impact: "down" })).status).toBe(400);

    const order = await (await s.raise({ impact: "none" })).json();
    await completeTask(order.task.id, s.columns.done.id, s.owner.id);
    expect(
      (
        await s.call(s.owner, "PATCH", `/orders/${order.id}`, {
          impact: "down",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await s.call(s.owner, "PATCH", `/orders/${order.id}`, {
          actualEnd: new Date().toISOString(),
        })
      ).status,
    ).toBe(200);
  });

  it("an order on the asset alone takes its work center down too", async () => {
    const s = await scene();
    const [asset] = await db
      .insert(registerItemTable)
      .values({
        workspaceId: s.workspace.id,
        kind: "asset",
        name: "Press 7",
        code: "PRESS-07",
      })
      .returning();
    if (!asset) throw new Error("no asset");
    const created = await s.call(s.owner, "POST", `${s.w}/work-centers`, {
      name: "Press line",
      assetId: asset.id,
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const wc = (await created.json()) as { id: string };
    const order = await (
      await s.raise({ impact: "down", assetId: asset.id })
    ).json();
    expect(order.workCenter?.id).toBe(wc.id);
    const down = await (
      await s.call(s.owner, "GET", `/work-centers/${wc.id}`)
    ).json();
    expect(down.down).toBe(true);
  });

  it("keeps a retired work center editable on the orders that name it", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Old press");
    const order = await (await s.raise({ workCenterId: wc.id })).json();
    const off = await s.call(
      s.owner,
      "POST",
      `/work-centers/${wc.id}/deactivate`,
    );
    expect(off.status, await off.clone().text()).toBe(200);
    const same = await s.call(s.owner, "PATCH", `/orders/${order.id}`, {
      workCenterId: wc.id,
      severity: "oem_required",
    });
    expect(same.status, await same.clone().text()).toBe(200);
    const other = await (await s.raise({})).json();
    const moved = await s.call(s.owner, "PATCH", `/orders/${other.id}`, {
      workCenterId: wc.id,
    });
    expect(moved.status).toBe(400);
  });

  it("completing stops everyone's timers and writes who did it to the history", async () => {
    const s = await scene();
    const order = await (await s.raise({})).json();
    const startTime = new Date(Date.now() - 30 * 60_000);
    await db.insert(schema.timeEntryTable).values([
      { taskId: order.task.id, userId: s.owner.id, startTime },
      { taskId: order.task.id, userId: s.member.id, startTime },
    ]);
    await completeTask(order.task.id, s.columns.done.id, s.member.id);
    const entries = await db
      .select()
      .from(schema.timeEntryTable)
      .where(eq(schema.timeEntryTable.taskId, order.task.id));
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(entry.endTime).not.toBeNull();
      expect(entry.duration).toBeGreaterThanOrEqual(1800);
    }
    const events = await db
      .select()
      .from(recordEventTable)
      .where(
        and(
          eq(recordEventTable.recordId, order.id),
          eq(recordEventTable.action, "status_changed"),
        ),
      );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actorId: s.member.id,
      changes: { status: { from: "open", to: "completed" } },
    });
  });

  it("filters by assignee and overdue", async () => {
    const s = await scene();
    const mine = await (
      await s.raise({
        assigneeIds: [s.member.id],
        dueDate: "2020-01-02T00:00:00.000Z",
      })
    ).json();
    await s.raise({ assigneeIds: [s.owner.id] });
    for (const query of [`assigneeId=${s.member.id}`, "overdue=true"]) {
      const list = await (
        await s.call(s.owner, "GET", `${s.w}/orders?${query}`)
      ).json();
      expect(
        list.items.map((item: { id: string }) => item.id),
        query,
      ).toEqual([mine.id]);
    }
  });

  it("deleting an order keeps its task", async () => {
    const s = await scene();
    const order = await (await s.raise({})).json();
    expect(
      (await s.call(s.owner, "DELETE", `/orders/${order.id}`)).status,
    ).toBe(200);
    expect(await db.select().from(maintenanceOrderTable)).toHaveLength(0);
    const [task] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, order.task.id));
    expect(task).toBeDefined();
  });
});

describe("floor requests", () => {
  it("needs a request project, then raises a reactive order from the floor", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    expect(
      (
        await s.call(s.member, "POST", `${s.w}/requests`, {
          title: "Noise",
          workCenterId: wc.id,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await s.call(s.member, "PUT", `${s.w}/settings`, {
          requestProjectId: s.project.id,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await s.call(s.owner, "PUT", `${s.w}/settings`, {
          requestProjectId: s.project.id,
        })
      ).status,
    ).toBe(200);
    const res = await s.call(s.member, "POST", `${s.w}/requests`, {
      title: "Noise",
      workCenterId: wc.id,
      impact: "down",
    });
    expect(res.status).toBe(200);
    const order = await res.json();
    expect(order.fromFloor).toBe(true);
    expect(order.source).toBe("reactive");
    const now = await (
      await s.call(s.owner, "GET", `/work-centers/${wc.id}`)
    ).json();
    expect(now.down).toBe(true);
  });
});

describe("preventive plans", () => {
  it("creates each occurrence once, however often it runs", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    const res = await s.call(s.owner, "POST", `${s.w}/plans`, {
      name: "Grease the press",
      projectId: s.project.id,
      workCenterId: wc.id,
      frequency: "daily",
      leadDays: 1,
    });
    expect(res.status).toBe(200);
    const plan = await res.json();
    const orders = () =>
      db
        .select()
        .from(maintenanceOrderTable)
        .where(eq(maintenanceOrderTable.planId, plan.id));
    expect(await orders()).toHaveLength(1);

    const again = await (
      await s.call(s.owner, "POST", `/plans/${plan.id}/generate-now`)
    ).json();
    expect(again.created).toBe(0);
    await Promise.all([
      s.call(s.owner, "POST", `/plans/${plan.id}/generate-now`),
      s.call(s.owner, "POST", `/plans/${plan.id}/generate-now`),
    ]);
    const rows = await orders();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.source).toBe("scheduled");
    expect(rows[0]?.severity).toBe("preventive");
  });

  it("an edit that keeps the rhythm keeps the next due date", async () => {
    const s = await scene();
    const start = new Date(Date.now() + 5 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const rule = {
      frequency: "monthly",
      interval: 1,
      weekdays: [],
      skipNonWorkingDays: false,
    };
    const created = await s.call(s.owner, "POST", `${s.w}/plans`, {
      name: "Grease",
      projectId: s.project.id,
      startDate: start,
      ...rule,
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const plan = await created.json();
    expect(plan.nextDueDate).toBe(start);
    // The form sends the whole rule with every save.
    const edited = await (
      await s.call(s.owner, "PATCH", `/plans/${plan.id}`, {
        description: "Wipe the nipple first",
        ...rule,
      })
    ).json();
    expect(edited.nextDueDate).toBe(start);
    const weekly = await (
      await s.call(s.owner, "PATCH", `/plans/${plan.id}`, {
        ...rule,
        frequency: "weekly",
      })
    ).json();
    expect(weekly.nextDueDate).not.toBe(start);
  });

  it("refuses a start date in the past, and members can't create plans", async () => {
    const s = await scene();
    const body = {
      name: "Inspect",
      projectId: s.project.id,
      frequency: "monthly",
      startDate: "2020-01-01",
    };
    expect((await s.call(s.owner, "POST", `${s.w}/plans`, body)).status).toBe(
      400,
    );
    const { startDate: _, ...rest } = body;
    expect((await s.call(s.viewer, "POST", `${s.w}/plans`, rest)).status).toBe(
      403,
    );
  });
});

describe("restricted projects", () => {
  /** A restricted project where `member` holds only the viewer project role. */
  async function viewerOnlyProject(s: Awaited<ReturnType<typeof scene>>) {
    const { project } = await createProjectFixture({
      workspaceId: s.workspace.id,
    });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, project.id));
    await db.insert(projectMemberTable).values({
      projectId: project.id,
      userId: s.member.id,
      role: "viewer",
    });
    return project;
  }

  it("raises floor requests only where the caller may create tasks", async () => {
    const s = await scene();
    const locked = await viewerOnlyProject(s);
    const wc = await s.addWorkCenter("Press 1");
    expect(
      (
        await s.call(s.owner, "PUT", `${s.w}/settings`, {
          requestProjectId: locked.id,
        })
      ).status,
    ).toBe(200);
    // A project-role viewer can't create tasks there.
    expect(
      (
        await s.call(s.member, "POST", `${s.w}/requests`, {
          title: "Noise",
          workCenterId: wc.id,
        })
      ).status,
    ).toBe(403);
    // Someone who can't see the project reads it as missing, and the
    // settings don't name it to them.
    const outsider = await addWorkspaceMember(s.workspace.id, "member");
    const settingsOf = async (as: User) =>
      (await s.call(as, "GET", `${s.w}/settings`)).json();
    expect(await settingsOf(outsider)).toEqual({
      requestProjectId: null,
      requestProjectName: null,
    });
    expect((await settingsOf(s.member)).requestProjectId).toBe(locked.id);
    expect(
      (
        await s.call(outsider, "POST", `${s.w}/requests`, {
          title: "Noise",
          workCenterId: wc.id,
        })
      ).status,
    ).toBe(404);
    expect(await db.select().from(maintenanceOrderTable)).toHaveLength(0);
  });

  it("creates plans only where the caller may create tasks", async () => {
    const s = await scene();
    const locked = await viewerOnlyProject(s);
    const owned = await s.call(s.owner, "POST", `${s.w}/plans`, {
      name: "Grease the press",
      projectId: locked.id,
      frequency: "monthly",
    });
    expect(owned.status).toBe(200);
    const plan = await owned.json();
    const before = (await db.select().from(maintenanceOrderTable)).length;

    // A custom workspace role grants maintenance:update and task:create; the
    // viewer project role caps both in the restricted project.
    await db.insert(schema.workspaceRoleTable).values({
      workspaceId: s.workspace.id,
      role: "planner",
      permission: JSON.stringify({
        maintenance: ["read", "create", "update"],
        task: ["read", "create", "update"],
        project: ["read"],
        workspace: ["read"],
      }),
    });
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "planner" })
      .where(eq(schema.workspaceUserTable.userId, s.member.id));
    const body = { name: "Inspect", frequency: "monthly" };
    expect(
      (
        await s.call(s.member, "POST", `${s.w}/plans`, {
          ...body,
          projectId: locked.id,
        })
      ).status,
    ).toBe(403);
    expect(
      (await s.call(s.member, "POST", `/plans/${plan.id}/generate-now`)).status,
    ).toBe(403);
    expect((await db.select().from(maintenanceOrderTable)).length).toBe(before);
    // Someone who can't see the project reads it as missing.
    const outsider = await addWorkspaceMember(s.workspace.id, "member");
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "planner" })
      .where(eq(schema.workspaceUserTable.userId, outsider.id));
    expect(
      (
        await s.call(outsider, "POST", `${s.w}/plans`, {
          ...body,
          projectId: locked.id,
        })
      ).status,
    ).toBe(404);
    // In an open project the same member may.
    expect(
      (
        await s.call(s.member, "POST", `${s.w}/plans`, {
          ...body,
          projectId: s.project.id,
        })
      ).status,
    ).toBe(200);
  });
});

describe("KPIs and scoreboard", () => {
  it("answers counts for readers", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    await s.raise({ workCenterId: wc.id, impact: "down" });
    const kpis = await s.call(s.viewer, "GET", `${s.w}/kpis`);
    expect(kpis.status).toBe(200);
    const board = await (
      await s.call(s.viewer, "GET", `${s.w}/scoreboard`)
    ).json();
    expect(JSON.stringify(board)).toContain(wc.id);
  });

  it("adds up the time work centers were down, overlaps once", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    const hour = 3_600_000;
    const ago = (hours: number) => new Date(Date.now() - hours * hour);
    for (const [raised, ended] of [
      [5, 3],
      [4, 2],
    ] as const) {
      const order = await (
        await s.raise({ workCenterId: wc.id, impact: "down" })
      ).json();
      await completeTask(order.task.id, s.columns.done.id, s.member.id);
      await db
        .update(maintenanceOrderTable)
        .set({
          createdAt: ago(raised),
          actualStart: ago(raised),
          actualEnd: ago(ended),
        })
        .where(eq(maintenanceOrderTable.id, order.id));
    }
    const from = ago(48).toISOString().slice(0, 10);
    const kpis = await (
      await s.call(s.viewer, "GET", `${s.w}/kpis?from=${from}`)
    ).json();
    expect(kpis.current.downtimeMinutes).toBe(180);
    expect(kpis.worstDowntime).toEqual([
      { id: wc.id, name: "Press 1", minutes: 180 },
    ]);
    expect(kpis.current.mttrMinutes).toBe(120);
    // The board names who completed the last order, not its assignee.
    const board = await (
      await s.call(s.viewer, "GET", `${s.w}/scoreboard`)
    ).json();
    expect(board.items[0].lastCompleted.byName).toBe(s.member.name);
  });
});
