import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  machineSourceTable,
  machineStateLogTable,
  maintenanceOrderTable,
  maintenancePlanTable,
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
import { clearScreenCache } from "../../apps/api/src/wallboard/screen";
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

  it("answers a plain task with null, an order's task with the order", async () => {
    const s = await scene();
    const order = await (await s.raise({})).json();
    const [plain] = await db
      .insert(schema.taskTable)
      .values({ projectId: s.project.id, title: "Plain task", number: 900 })
      .returning();
    if (!plain) throw new Error("No task");

    const ofOrder = await s.call(s.viewer, "GET", `/task/${order.task.id}`);
    expect(ofOrder.status).toBe(200);
    expect(((await ofOrder.json()) as { id: string }).id).toBe(order.id);

    const ofPlain = await s.call(s.viewer, "GET", `/task/${plain.id}`);
    expect(ofPlain.status).toBe(200);
    expect(await ofPlain.json()).toBeNull();

    // Another workspace still can't ask about it.
    const other = await createWorkspaceMember({ role: "owner" });
    const outsider = await s.call(other.user, "GET", `/task/${plain.id}`);
    expect([403, 404]).toContain(outsider.status);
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

  it("makes an order once the machine ran the plan's hours, and counts again", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    const start = new Date(Date.now() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const body = {
      name: "Change the oil",
      projectId: s.project.id,
      frequency: "yearly",
      startDate: start,
      usage: { meter: "run_hours", every: 10 },
    };
    // Usage is counted at a work center.
    expect((await s.call(s.owner, "POST", `${s.w}/plans`, body)).status).toBe(
      400,
    );
    const created = await s.call(s.owner, "POST", `${s.w}/plans`, {
      ...body,
      workCenterId: wc.id,
    });
    expect(created.status, await created.clone().text()).toBe(200);
    const plan = await created.json();
    expect(plan.usage).toMatchObject({
      meter: "run_hours",
      every: 10,
      used: 0,
    });
    const orders = () =>
      db
        .select()
        .from(maintenanceOrderTable)
        .where(eq(maintenanceOrderTable.planId, plan.id));
    expect(await orders()).toHaveLength(0);

    const hoursAgo = (hours: number) =>
      new Date(Date.now() - hours * 3_600_000);
    await db
      .update(maintenancePlanTable)
      .set({ usageSince: hoursAgo(12) })
      .where(eq(maintenancePlanTable.id, plan.id));
    const [source] = await db
      .insert(machineSourceTable)
      .values({
        workspaceId: s.workspace.id,
        workCenterId: wc.id,
        name: "Press PLC",
        keyHash: "hash",
        keyPrefix: "mk_test",
      })
      .returning();
    const run = (from: number, to: number | null, state = "running" as const) =>
      db.insert(machineStateLogTable).values({
        workspaceId: s.workspace.id,
        sourceId: source?.id ?? "",
        workCenterId: wc.id,
        state,
        startedAt: hoursAgo(from),
        endedAt: to === null ? null : hoursAgo(to),
      });
    // Before the count began, idle time, and six hours that count.
    await run(20, 14);
    await db.insert(machineStateLogTable).values({
      workspaceId: s.workspace.id,
      sourceId: source?.id ?? "",
      workCenterId: wc.id,
      state: "idle",
      startedAt: hoursAgo(14),
      endedAt: hoursAgo(10),
    });
    await run(10, 4);
    const read = async () =>
      (await (await s.call(s.owner, "GET", `/plans/${plan.id}`)).json()).usage;
    expect(await read()).toMatchObject({ used: 6, due: false });
    await s.call(s.owner, "POST", `/plans/${plan.id}/generate-now`);
    expect(await orders()).toHaveLength(0);
    // Still running: four more hours make ten.
    await run(4, null);
    expect((await read()).due).toBe(true);
    const made = await (
      await s.call(s.owner, "POST", `/plans/${plan.id}/generate-now`)
    ).json();
    expect(made.created).toBe(1);
    const [order] = await orders();
    expect(order).toMatchObject({
      severity: "preventive",
      source: "scheduled",
    });
    // The count starts again, and the calendar's next day stays.
    const after = await (
      await s.call(s.owner, "GET", `/plans/${plan.id}`)
    ).json();
    expect(after.usage.used).toBeLessThan(1);
    expect(after.nextDueDate).toBe(start);
    expect(
      (
        await (
          await s.call(s.owner, "POST", `/plans/${plan.id}/generate-now`)
        ).json()
      ).created,
    ).toBe(0);
    // A viewer can't change it; turning usage off clears it.
    expect(
      (
        await s.call(s.viewer, "PATCH", `/plans/${plan.id}`, {
          usage: { meter: "pieces", every: 5 },
        })
      ).status,
    ).toBe(403);
    const off = await (
      await s.call(s.owner, "PATCH", `/plans/${plan.id}`, { usage: null })
    ).json();
    expect(off.usage).toBeNull();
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

  it("takes no order without a title, and no repair that lies ahead", async () => {
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    const blank = await s.raise({ title: "   " });
    expect([blank.status, await blank.text()]).toEqual([
      400,
      "title: Say what is wrong or what to do",
    ]);
    const order = await (
      await s.raise({ title: " Belt slips ", workCenterId: wc.id })
    ).json();
    expect(order.task.title).toBe("Belt slips");
    const at = (hours: number) =>
      new Date(Date.now() + hours * 3_600_000).toISOString();
    for (const body of [
      { actualStart: at(24 * 365) },
      { actualStart: at(-2), actualEnd: at(1) },
    ]) {
      const answer = await s.call(
        s.member,
        "PATCH",
        `/orders/${order.id}`,
        body,
      );
      expect([answer.status, await answer.text()]).toEqual([
        400,
        "The actual start and end can't be in the future",
      ]);
    }
    const answer = await s.call(s.member, "PATCH", `/orders/${order.id}`, {
      actualStart: at(-3),
      actualEnd: at(-1),
    });
    expect(answer.status).toBe(200);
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

describe("the scoreboard on a wallboard", () => {
  it("shows each work center for the wallboard's project alone, with no ids or names", async () => {
    clearScreenCache();
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    const { project: other } = await createProjectFixture({
      workspaceId: s.workspace.id,
      name: "Other upkeep",
      slug: "OTH",
    });
    // Two repairs at the press: one in the wallboard's project, one not.
    expect((await s.raise({ workCenterId: wc.id })).status).toBe(200);
    expect(
      (await s.raise({ workCenterId: wc.id, projectId: other.id })).status,
    ).toBe(200);
    const { app } = createApp();
    const send = (method: string, path: string, body?: unknown) => {
      mockAuthenticatedSession(s.owner);
      return app.request(`/api${path}`, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    };
    const created = await send("POST", `/wallboard/project/${s.project.id}`, {
      name: "Upkeep",
      slides: [
        { source: "maintenance", dwellSeconds: 20 },
        { source: "board", dwellSeconds: 20 },
      ],
    });
    expect(created.status, await created.clone().text()).toBe(201);
    const { token } = await created.json();
    const get = async (path = "") => {
      clearScreenCache();
      return app.request(`/api/wallboard-screen/${token}${path}`);
    };
    const summary = await (await get()).json();
    expect(summary.slides[0]).toMatchObject({
      source: "maintenance",
      name: null,
      layout: "scoreboard",
    });
    const content = await (await get("/slides/0")).json();
    expect(content.layout).toBe("scoreboard");
    expect(content.scoreboard.workCenters).toEqual([
      expect.objectContaining({ name: "Press 1", unplanned: 1, down: false }),
    ]);
    const text = JSON.stringify(content);
    for (const secret of [wc.id, s.owner.id, s.project.id]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toContain(s.owner.name);
    // The app off takes the slide away.
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.workspaceId, s.workspace.id));
    expect((await (await get()).json()).slides).toEqual([
      expect.objectContaining({ source: "board" }),
    ]);
    expect((await get("/slides/0")).status).toBe(404);
  });

  /**
   * A wallboard made by someone with a custom role (owners and admins are
   * never capped), with the scoreboard first and the board second.
   */
  async function keeperWallboard() {
    clearScreenCache();
    const s = await scene();
    const wc = await s.addWorkCenter("Press 1");
    expect((await s.raise({ workCenterId: wc.id })).status).toBe(200);
    const role = (maintenance: boolean) =>
      JSON.stringify({
        project: ["read"],
        task: ["read"],
        wallboard: ["manage"],
        ...(maintenance ? { maintenance: ["read"] } : {}),
      });
    await db.insert(schema.workspaceRoleTable).values([
      {
        workspaceId: s.workspace.id,
        role: "wall-keeper",
        permission: role(true),
      },
      // A project role that reads tasks but no maintenance.
      {
        workspaceId: s.workspace.id,
        role: "no-upkeep",
        permission: role(false),
      },
    ]);
    const keeper = await addWorkspaceMember(s.workspace.id, "wall-keeper");
    const { app } = createApp();
    mockAuthenticatedSession(keeper);
    const created = await app.request(
      `/api/wallboard/project/${s.project.id}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Upkeep",
          slides: [
            { source: "maintenance", dwellSeconds: 20 },
            { source: "board", dwellSeconds: 20 },
          ],
        }),
      },
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const { token } = await created.json();
    const get = async (path = "") => {
      clearScreenCache();
      return app.request(`/api/wallboard-screen/${token}${path}`);
    };
    const sources = async () =>
      ((await (await get()).json()).slides as { source: string }[]).map(
        (slide) => slide.source,
      );
    return { ...s, keeper, role, get, sources };
  }

  it("leaves the scoreboard out once the wallboard's owner may no longer read maintenance", async () => {
    const s = await keeperWallboard();
    expect(await s.sources()).toEqual(["maintenance", "board"]);
    await db
      .update(schema.workspaceRoleTable)
      .set({ permission: s.role(false) })
      .where(
        and(
          eq(schema.workspaceRoleTable.workspaceId, s.workspace.id),
          eq(schema.workspaceRoleTable.role, "wall-keeper"),
        ),
      );
    expect(await s.sources()).toEqual(["board"]);
    // Slides keep their place: the scoreboard's no longer opens, the board's
    // still does.
    const gone = await s.get("/slides/0");
    expect(gone.status).toBe(404);
    expect(await gone.text()).not.toContain("Press 1");
    expect((await s.get("/slides/1")).status).toBe(200);
  });

  it("leaves the scoreboard out when the owner's project role reads no maintenance", async () => {
    const s = await keeperWallboard();
    expect(await s.sources()).toEqual(["maintenance", "board"]);
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, s.project.id));
    await db
      .insert(projectMemberTable)
      .values({
        projectId: s.project.id,
        userId: s.keeper.id,
        role: "no-upkeep",
      })
      .onConflictDoUpdate({
        target: [projectMemberTable.projectId, projectMemberTable.userId],
        set: { role: "no-upkeep" },
      });
    expect(await s.sources()).toEqual(["board"]);
    expect((await s.get("/slides/0")).status).toBe(404);
    expect((await s.get("/slides/1")).status).toBe(200);
    // A project role that reads maintenance gives it back.
    await db
      .update(projectMemberTable)
      .set({ role: "wall-keeper" })
      .where(eq(projectMemberTable.userId, s.keeper.id));
    expect(await s.sources()).toEqual(["maintenance", "board"]);
  });
});
