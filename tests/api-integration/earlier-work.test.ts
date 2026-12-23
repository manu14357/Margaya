import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  costingSettingsTable,
  notificationTable,
  peopleSettingsTable,
  productionReasonTable,
  productionSettingsTable,
  projectMemberTable,
  projectTable,
  recordEventTable,
  supplierTable,
  timeEntryTable,
  timeWeekTable,
  workOrderOutsideTable,
  workOrderQuantityTable,
  workOrderUnitTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { createApiKey } from "./helpers/api-keys";
import { addPerson } from "./helpers/assignees";
import { mockAnonymousSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import {
  floorScene,
  type Json,
  ok,
  operationRow,
  orderRow,
  refused,
  running,
  type User,
} from "./helpers/production-floor";

// Work of the past days, entered by a supervisor for whoever did it.

beforeEach(async () => {
  await resetTestDatabase();
});

const DAY = 86_400_000;
/** `hour` o'clock UTC, some days ago. */
const at = (daysAgo: number, hour: number, minute = 0) => {
  const day = new Date(Date.now() - daysAgo * DAY);
  day.setUTCHours(hour, minute, 0, 0);
  return day.toISOString();
};

async function scene(options?: Parameters<typeof floorScene>[0]) {
  const s = await floorScene(options);
  await db.insert(workspaceRoleTable).values({
    workspaceId: s.workspaceId,
    role: "supervisor",
    permission: JSON.stringify({
      workspace: ["read"],
      project: ["read"],
      task: ["read", "update"],
      work_order: ["read", "report", "supervise"],
    }),
  });
  const sue = await addPerson(s.workspaceId, "Sue", "supervisor");
  const olga = await addPerson(s.workspaceId, "Olga", "operator");
  const enter = (
    as: User,
    operationId: string,
    body: Json = {},
    headers: Record<string, string> = {},
  ) =>
    s.request(
      as,
      "POST",
      `/production/${s.workspaceId}/operations/${operationId}/earlier-work`,
      { userId: olga.id, start: at(9, 6), end: at(9, 14), ...body },
      headers,
    );
  return { ...s, sue, olga, enter };
}

describe("entering earlier work", () => {
  it("records the time and the pieces on the days they were made", async () => {
    const s = await scene();
    const { cut } = s.first;
    const entered = await ok(
      await s.enter(s.sue, cut, {
        good: "8",
        scrap: "1",
        note: "Bent on the clamp",
      }),
    );
    expect(entered).toMatchObject({
      status: "paused",
      orderStatus: "in_progress",
      goodQuantity: "8",
      scrappedQuantity: "1",
    });
    const [entry] = await db.select().from(timeEntryTable);
    expect(entry).toMatchObject({
      id: entered.timeEntryId,
      userId: s.olga.id,
      operationId: cut,
      workKind: "labour",
      workCenterId: s.saw,
      duration: 8 * 3600,
      startTime: new Date(at(9, 6)),
      endTime: new Date(at(9, 14)),
    });
    const reports = await db.select().from(workOrderQuantityTable);
    expect(reports).toHaveLength(2);
    for (const report of reports) {
      expect(report.recordedAt).toEqual(new Date(at(9, 14)));
      expect(report.recordedBy).toBe(s.sue.id);
    }
    expect((await orderRow(s.first.id)).startedAt).toEqual(new Date(at(9, 6)));

    // Older work moves the start back; the order's history says who and when.
    await ok(await s.enter(s.sue, cut, { start: at(12, 6), end: at(12, 7) }));
    expect((await operationRow(cut)).startedAt).toEqual(new Date(at(12, 6)));
    expect((await orderRow(s.first.id)).startedAt).toEqual(new Date(at(12, 6)));
    const history = await db
      .select()
      .from(recordEventTable)
      .where(eq(recordEventTable.action, "earlier_work_entered"));
    expect(history).toHaveLength(2);
    expect(history.every((row) => row.actorId === s.sue.id)).toBe(true);
    expect(JSON.stringify(history)).toContain("Olga");

    const notices = await vi.waitFor(async () => {
      const rows = await db
        .select()
        .from(notificationTable)
        .where(eq(notificationTable.userId, s.olga.id));
      expect(rows.length).toBeGreaterThan(0);
      return rows;
    });
    expect(notices[0]?.resourceId).toBe(s.first.taskId);
  });

  it("completes an order on the day its last operation was done", async () => {
    const s = await scene();
    const { cut, weld, paint } = s.first;
    const work = (id: string, day: number) =>
      s.enter(s.sue, id, {
        start: at(day, 8),
        end: at(day, 12),
        good: "10",
        finish: true,
      });
    expect(await ok(await work(cut, 9))).toMatchObject({ status: "done" });
    await ok(await work(weld, 6));
    // Entered last, but done before the welding was.
    expect(await ok(await work(paint, 8))).toMatchObject({
      status: "done",
      orderStatus: "completed",
    });
    const order = await orderRow(s.first.id);
    expect(order.completedAt).toEqual(new Date(at(6, 12)));
    expect(Number(order.receivedQuantity)).toBe(10);
    // Over: it says what to do.
    expect(await refused(await work(cut, 5))).toMatchObject({ status: 422 });
  });

  it("counts a repeated request once, and saves all or nothing", async () => {
    const s = await scene();
    const { cut } = s.first;
    const key = { "Idempotency-Key": "earlier-work-0001" };
    const one = await ok(await s.enter(s.sue, cut, { good: "3" }, key));
    expect(await ok(await s.enter(s.sue, cut, { good: "3" }, key))).toEqual(
      one,
    );
    expect(await db.select().from(timeEntryTable)).toHaveLength(1);

    // The scrap has no reason, so the time and the good pieces go too.
    const day = { start: at(3, 6), end: at(3, 8) };
    expect(
      await refused(
        await s.enter(s.sue, cut, { ...day, good: "2", scrap: "1" }),
      ),
    ).toMatchObject({ status: 422, codes: ["reason_required"] });
    expect(await db.select().from(timeEntryTable)).toHaveLength(1);
    expect(Number((await operationRow(cut)).goodQuantity)).toBe(3);
    const [reason] = await db
      .insert(productionReasonTable)
      .values({ workspaceId: s.workspaceId, kind: "scrap", name: "Bent" })
      .returning();
    await ok(
      await s.enter(s.sue, cut, {
        ...day,
        scrap: "1",
        scrapReasonId: reason?.id,
      }),
    );
  });

  it("never touches a timer, and doesn't finish while one runs", async () => {
    const s = await scene();
    const { cut } = s.first;
    const ben = await addPerson(s.workspaceId, "Ben");
    await ok(await s.act(ben, cut, "start"));
    await db
      .update(productionSettingsTable)
      .set({ autoFinish: true })
      .where(eq(productionSettingsTable.workspaceId, s.workspaceId));
    expect(
      await refused(await s.enter(s.sue, cut, { good: "10", finish: true })),
    ).toMatchObject({ status: 422, codes: ["earlier_timer_running"] });
    expect(await ok(await s.enter(s.sue, cut, { good: "10" }))).toMatchObject({
      status: "in_progress",
    });
    expect(await running(ben.id)).toHaveLength(1);
  });

  it("keeps the machine's time apart from the people's", async () => {
    const s = await scene();
    const { cut } = s.first;
    await ok(await s.enter(s.sue, cut));
    const machine = { kind: "machine", userId: null };
    await ok(await s.enter(s.sue, cut, machine));
    expect(
      await refused(await s.enter(s.sue, cut, { ...machine, end: at(9, 7) })),
    ).toMatchObject({ status: 422, codes: ["earlier_machine_overlaps"] });
    expect((await s.enter(s.sue, cut, { userId: null })).status).toBe(400);
    // Welding has no work center, so nothing to run.
    expect(
      (await refused(await s.enter(s.sue, s.first.weld, machine))).codes,
    ).toContain("work_center_missing");
  });

  it("can be taken back like other work", async () => {
    const s = await scene();
    const { cut } = s.first;
    const entered = await ok(await s.enter(s.sue, cut, { good: "4" }));
    await ok(
      await s.act(s.sue, cut, `reports/${entered.reportIds[0]}/reverse`),
    );
    expect(Number((await operationRow(cut)).goodQuantity)).toBe(0);
    const path = `/time-entry/${entered.timeEntryId}`;
    const ben = await addPerson(s.workspaceId, "Ben", "operator");
    expect((await s.request(ben, "DELETE", path)).status).toBe(403);
    await ok(await s.request(s.sue, "DELETE", path));
    expect(await db.select().from(timeEntryTable)).toHaveLength(0);
  });
});

describe("what is refused", () => {
  it("takes no time that can't be right", async () => {
    const s = await scene();
    const { cut } = s.first;
    const wrong: [string, Json][] = [
      ["ends first", { start: at(9, 14), end: at(9, 6) }],
      ["too long", { start: at(9, 1), end: at(8, 2) }],
      ["too old", { start: at(94, 6), end: at(94, 8) }],
      [
        "not over",
        {
          start: new Date(Date.now() - 3_600_000).toISOString(),
          end: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    ];
    for (const [name, body] of wrong) {
      expect([name, (await s.enter(s.sue, cut, body)).status]).toEqual([
        name,
        400,
      ]);
    }
    await ok(await s.enter(s.sue, cut));
    expect(
      await refused(
        await s.enter(s.sue, cut, { start: at(9, 13), end: at(9, 15) }),
      ),
    ).toMatchObject({ status: 422, codes: ["earlier_time_overlaps"] });
    // Right after it is no overlap.
    await ok(await s.enter(s.sue, cut, { start: at(9, 14), end: at(9, 15) }));
    // Two at the same moment: one of them.
    const both = await Promise.all(
      [0, 1].map(() => s.enter(s.sue, cut, { start: at(7, 6), end: at(7, 9) })),
    );
    expect(both.map(({ status }) => status).sort()).toEqual([200, 422]);
  });

  it("follows the quantity, the order of work and the state of the order", async () => {
    const s = await scene();
    const { cut, weld } = s.first;
    expect(
      (await refused(await s.enter(s.sue, cut, { good: "500" }))).codes,
    ).toEqual(["over_completion"]);
    expect((await refused(await s.enter(s.sue, weld))).codes).toContain(
      "operation_waiting",
    );
    const [supplier] = await db
      .insert(supplierTable)
      .values({
        workspaceId: s.workspaceId,
        number: "SU-1",
        name: "Plating shop",
        currency: "USD",
      })
      .returning();
    const out = await db
      .insert(workOrderOutsideTable)
      .values({
        workspaceId: s.workspaceId,
        workOrderId: s.first.id,
        operationId: cut,
        supplierId: supplier?.id ?? "",
        quantity: "10",
        status: "ordered",
      })
      .returning();
    expect((await refused(await s.enter(s.sue, cut))).codes).toEqual([
      "operation_outside",
    ]);
    await db
      .delete(workOrderOutsideTable)
      .where(eq(workOrderOutsideTable.id, out[0]?.id ?? ""));
    await ok(
      await s.request(s.owner, "POST", `${s.orders}/${s.first.id}/pause`, {}),
    );
    expect(await refused(await s.enter(s.sue, cut))).toMatchObject({
      status: 422,
      codes: ["order_paused"],
    });
  });

  it("wants to know which serial units", async () => {
    const s = await scene({ quantity: "2", serial: true });
    const { cut } = s.first;
    const [a, b] = await db
      .select({ lotId: workOrderUnitTable.lotId })
      .from(workOrderUnitTable)
      .where(eq(workOrderUnitTable.workOrderId, s.first.id));
    expect(
      (await refused(await s.enter(s.sue, cut, { good: "1", scrap: "1" })))
        .codes,
    ).toContain("unit_required");
    const entered = await ok(
      await s.enter(s.sue, cut, {
        good: "1",
        goodLotIds: [a?.lotId],
        scrap: "1",
        scrapLotIds: [b?.lotId],
        note: "Cracked",
      }),
    );
    expect(entered).toMatchObject({ goodQuantity: "1", scrappedQuantity: "1" });
  });

  it("leaves days that are locked in Costing alone", async () => {
    const s = await scene();
    const { cut } = s.first;
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId: s.workspaceId, appKey: "costing", enabled: true })
      .onConflictDoUpdate({
        target: [workspaceAppTable.workspaceId, workspaceAppTable.appKey],
        set: { enabled: true },
      });
    await db.insert(costingSettingsTable).values({
      workspaceId: s.workspaceId,
      currency: "USD",
      lockDate: at(9, 6).slice(0, 10),
    });
    const locked = await refused(await s.enter(s.sue, cut, { good: "1" }));
    expect(locked.status).toBe(422);
    expect(locked.text).toContain("locked");
    expect(await db.select().from(workOrderQuantityTable)).toHaveLength(0);
    await ok(await s.enter(s.sue, cut, { start: at(8, 6), end: at(8, 7) }));
  });

  it("leaves handed in weeks alone", async () => {
    const s = await scene();
    const { cut } = s.first;
    const day = at(9, 6).slice(0, 10);
    const monday = new Date(`${day}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId: s.workspaceId, appKey: "people", enabled: true })
      .onConflictDoUpdate({
        target: [workspaceAppTable.workspaceId, workspaceAppTable.appKey],
        set: { enabled: true },
      });
    await db
      .insert(peopleSettingsTable)
      .values({ workspaceId: s.workspaceId, weekSignOff: true })
      .onConflictDoUpdate({
        target: peopleSettingsTable.workspaceId,
        set: { weekSignOff: true },
      });
    await db.insert(timeWeekTable).values({
      workspaceId: s.workspaceId,
      userId: s.olga.id,
      weekStart: monday.toISOString().slice(0, 10),
      status: "submitted",
      submittedAt: new Date(),
    });
    expect((await s.enter(s.sue, cut)).status).toBe(409);
    // The week is Olga's; the machine has none.
    await ok(await s.enter(s.sue, cut, { kind: "machine", userId: null }));
  });
});

describe("who may", () => {
  it("is for supervisors of the order's project only", async () => {
    const s = await scene();
    const { cut } = s.first;
    const viewer = await addPerson(s.workspaceId, "Vic", "viewer");
    const member = await addPerson(s.workspaceId, "Mia");
    for (const person of [viewer, s.olga, member]) {
      expect([person.name, (await s.enter(person, cut)).status]).toEqual([
        person.name,
        403,
      ]);
    }
    const other = await createWorkspaceMember({ role: "owner" });
    expect((await s.enter(other.user, cut)).status).toBe(404);
    const elsewhere = `/production/${other.workspace.id}/operations/${cut}/earlier-work`;
    expect(
      (
        await s.request(other.user, "POST", elsewhere, {
          userId: other.user.id,
          start: at(9, 6),
          end: at(9, 7),
        })
      ).status,
    ).toBe(404);
    // Somebody of another workspace did no work here.
    expect(
      await refused(await s.enter(s.sue, cut, { userId: other.user.id })),
    ).toMatchObject({ status: 422, codes: ["assignee_no_access"] });

    // A project Sue isn't in is not there for her, and what a role there
    // allows caps what her own does.
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    expect((await s.enter(s.sue, cut)).status).toBe(404);
    await db.insert(projectMemberTable).values({
      projectId: s.project.id,
      userId: s.sue.id,
      role: "operator",
    });
    expect((await s.enter(s.sue, cut)).status).toBe(403);
    await db
      .update(projectMemberTable)
      .set({ role: "supervisor" })
      .where(
        and(
          eq(projectMemberTable.projectId, s.project.id),
          eq(projectMemberTable.userId, s.sue.id),
        ),
      );
    // Olga can't see the project now.
    expect((await refused(await s.enter(s.sue, cut))).codes).toEqual([
      "assignee_no_access",
    ]);
    await ok(await s.enter(s.sue, cut, { userId: s.sue.id }));
  });

  it("needs the right on an API key as well", async () => {
    const s = await scene();
    const { app } = createApp();
    const send = async (permissions: Record<string, string[]>) => {
      const key = await createApiKey(s.owner, permissions);
      mockAnonymousSession();
      return app.request(
        `/api/production/${s.workspaceId}/operations/${s.first.cut}/earlier-work`,
        {
          method: "POST",
          headers: { ...key.headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: s.olga.id,
            start: at(9, 6),
            end: at(9, 7),
          }),
        },
      );
    };
    const reads = { workspace: ["read"], project: ["read"], task: ["read"] };
    expect(
      (await send({ ...reads, work_order: ["read", "report"] })).status,
    ).toBe(403);
    await ok(
      await send({ ...reads, work_order: ["read", "report", "supervise"] }),
    );
  });

  it("shows the action to who may take it", async () => {
    const s = await scene();
    const actions = async (as: User) =>
      (await ok(await s.request(as, "GET", `${s.orders}/${s.first.id}`)))
        .allowedActions as string[];
    expect(await actions(s.sue)).toContain("enter_earlier_work");
    expect(await actions(s.olga)).not.toContain("enter_earlier_work");
  });
});
