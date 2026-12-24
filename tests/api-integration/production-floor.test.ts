import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  lotHoldTable,
  lotTable,
  maintenanceOrderTable,
  productionReasonTable,
  productionSettingsTable,
  taskTable,
  timeEntryTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderStepTable,
  workOrderUnitTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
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

// What people do at an operation, through the real routes: the counters add
// up, every refusal is a refusal, stopping a timer never is, and plain time
// tracking stays what it was.

beforeEach(async () => {
  await resetTestDatabase();
});

const rules = (
  workspaceId: string,
  set: Partial<typeof productionSettingsTable.$inferInsert>,
) =>
  db
    .update(productionSettingsTable)
    .set(set)
    .where(eq(productionSettingsTable.workspaceId, workspaceId));

describe("working at an operation", () => {
  it("starts, reports and finishes, up to the completed order", async () => {
    const s = await floorScene();
    const ben = await addPerson(s.workspaceId, "Ben");
    const { cut, weld, paint } = s.first;

    await ok(await s.act(ben, cut, "start", { kind: "setup" }));
    expect((await orderRow(s.first.id)).status).toBe("in_progress");
    expect((await operationRow(cut)).status).toBe("in_progress");
    // Setup done: the same person goes on with the work itself.
    await ok(await s.act(ben, cut, "start", { kind: "labour" }));
    expect((await running(ben.id)).map((row) => row.workKind)).toEqual([
      "labour",
    ]);
    const twice = await ok(await s.act(ben, cut, "start"));
    expect((await running(ben.id)).map((row) => row.id)).toEqual([
      twice.timeEntryId,
    ]);

    await ok(await s.act(ben, cut, "pause"));
    expect((await operationRow(cut)).status).toBe("paused");
    // Pausing without a timer is no error.
    await ok(await s.act(ben, cut, "pause"));

    const reported = await ok(await s.good(ben, cut, "4"));
    expect(reported).toMatchObject({ goodQuantity: "4", status: "paused" });
    const done = await ok(await s.act(ben, cut, "finish", { good: "6" }));
    expect(done.status).toBe("done");
    expect(done.next.map((one: Json) => [one.name, one.status])).toEqual([
      ["Weld", "ready"],
      ["Paint", "ready"],
    ]);

    await ok(await s.act(ben, weld, "start"));
    await ok(await s.act(ben, weld, "finish", { good: "10" }));
    expect(await running()).toHaveLength(0);
    expect(Number((await orderRow(s.first.id)).completedQuantity)).toBe(0);
    const last = await ok(await s.act(ben, paint, "finish", { good: "10" }));
    expect(last).toMatchObject({ status: "done", orderStatus: "completed" });
    const order = await orderRow(s.first.id);
    expect(Number(order.completedQuantity)).toBe(10);
    expect(Number(order.receivedQuantity)).toBe(10);
    expect(order.completedBy).toBe(ben.id);
  });

  it("adds up what people report at the same time", async () => {
    const s = await floorScene();
    const answers = await Promise.all(
      ["2", "1", "2", "1", "3"].map((quantity) =>
        s.good(s.owner, s.first.cut, quantity),
      ),
    );
    for (const answer of answers) await ok(answer);
    expect(Number((await operationRow(s.first.cut)).goodQuantity)).toBe(9);
    expect(await db.select().from(workOrderQuantityTable)).toHaveLength(5);
  });

  it("finishes by itself when the settings say so, once nothing is open", async () => {
    const s = await floorScene();
    await rules(s.workspaceId, { autoFinish: true });
    const [step] = await db
      .insert(workOrderStepTable)
      .values({
        workspaceId: s.workspaceId,
        operationId: s.first.cut,
        kind: "pass_fail",
        label: "Burr free",
        required: true,
      })
      .returning();
    // The step keeps it open; the report itself stays.
    const held = await ok(await s.good(s.owner, s.first.cut, "10"));
    expect(held).toMatchObject({ status: "in_progress", goodQuantity: "10" });
    await ok(
      await s.act(s.owner, s.first.cut, `steps/${step?.id}/answers`, {
        value: true,
      }),
    );
    await ok(await s.act(s.owner, s.first.cut, "finish"));
    const auto = await ok(await s.good(s.owner, s.first.weld, "10"));
    expect(auto.status).toBe("done");
  });

  it("keeps a repeated request from counting twice", async () => {
    const s = await floorScene();
    const key = { "Idempotency-Key": "tablet-1:report:0001" };
    const send = (quantity: string) =>
      s.act(s.owner, s.first.cut, "reports", { kind: "good", quantity }, key);
    const one = await ok(await send("3"));
    expect(await ok(await send("3"))).toEqual(one);
    expect(Number((await operationRow(s.first.cut)).goodQuantity)).toBe(3);
    expect((await send("4")).status).toBe(422);
  });

  it("dates an offline action when it was done, within a day", async () => {
    const s = await floorScene();
    const anHourAgo = new Date(Date.now() - 3_600_000);
    await ok(
      await s.act(s.owner, s.first.cut, "start", {
        occurredAt: anHourAgo.toISOString(),
      }),
    );
    expect((await running(s.owner.id))[0]?.startTime).toEqual(anHourAgo);
    expect((await orderRow(s.first.id)).startedAt).toEqual(anHourAgo);
    await ok(
      await s.act(s.owner, s.first.cut, "pause", {
        occurredAt: new Date(anHourAgo.getTime() + 600_000).toISOString(),
      }),
    );
    const [entry] = await db.select().from(timeEntryTable);
    expect(entry?.duration).toBe(600);

    const old = await s.act(s.owner, s.first.cut, "start", {
      occurredAt: new Date(Date.now() - 25 * 3_600_000).toISOString(),
    });
    expect(old.status).toBe(400);
    // It never ends a timer that began after it.
    await ok(await s.act(s.owner, s.first.cut, "start"));
    const late = await s.act(s.owner, s.first.cut, "start", {
      kind: "setup",
      occurredAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(late.status).toBe(409);
    expect(await running(s.owner.id)).toHaveLength(1);
  });
});

describe("what is refused", () => {
  it("doesn't start before the release, or before what comes first is done", async () => {
    const s = await floorScene();
    await rules(s.workspaceId, { startEarly: "warn" });
    const draft = await ok(
      await s.request(s.owner, "POST", s.orders, {
        itemId: s.itemId,
        quantity: "5",
      }),
    );
    const [operation] = await db
      .select()
      .from(workOrderOperationTable)
      .where(
        and(
          eq(workOrderOperationTable.workOrderId, draft.id),
          eq(workOrderOperationTable.name, "Cut"),
        ),
      );
    expect(
      await refused(await s.act(s.owner, operation?.id ?? "", "start")),
    ).toMatchObject({ status: 422, codes: ["order_not_released"] });

    const known = { acknowledgedWarnings: ["operation_waiting"] };
    expect(
      await refused(await s.act(s.owner, s.first.weld, "start")),
    ).toMatchObject({ status: 409, codes: ["operation_waiting"] });
    await ok(await s.act(s.owner, s.first.weld, "start", known));
    await rules(s.workspaceId, { startEarly: "block" });
    expect(
      await refused(await s.act(s.owner, s.first.paint, "start", known)),
    ).toMatchObject({ status: 422, codes: ["operation_waiting"] });
  });

  it("doesn't start on a machine that is down, and asks during planned work", async () => {
    const s = await floorScene();
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "maintenance",
      enabled: true,
      enabledBy: s.owner.id,
    });
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: s.project.id,
        title: "Blade",
        status: "to-do",
        number: 900,
      })
      .returning();
    const [down] = await db
      .insert(maintenanceOrderTable)
      .values({
        workspaceId: s.workspaceId,
        taskId: task?.id ?? "",
        number: "MO-1",
        workCenterId: s.saw,
        impact: "down",
      })
      .returning();
    expect(
      await refused(await s.act(s.owner, s.first.cut, "start")),
    ).toMatchObject({ status: 422, codes: ["work_center_down"] });
    const centers = await ok(
      await s.request(s.owner, "GET", `${s.floor}/work-centers`),
    );
    expect(
      centers.workCenters.map((one: Json) => [one.name, one.down]),
    ).toEqual([
      ["Laser", false],
      ["Saw", true],
    ]);

    await db
      .update(maintenanceOrderTable)
      .set({ impact: "planned", actualStart: new Date() })
      .where(eq(maintenanceOrderTable.id, down?.id ?? ""));
    expect(
      await refused(await s.act(s.owner, s.first.cut, "start")),
    ).toMatchObject({ status: 409, codes: ["work_center_in_maintenance"] });
    await ok(
      await s.act(s.owner, s.first.cut, "start", {
        acknowledgedWarnings: ["work_center_in_maintenance"],
      }),
    );
  });

  it("wants a reason for scrap, and the reason to be one of the list", async () => {
    const s = await floorScene();
    const scrap = (body: Json) =>
      s.act(s.owner, s.first.cut, "reports", {
        kind: "scrap",
        quantity: "1",
        ...body,
      });
    expect(await refused(await scrap({}))).toMatchObject({
      status: 422,
      codes: ["reason_required"],
    });
    expect((await scrap({ reasonId: "nope" })).status).toBe(400);
    const [reason] = await db
      .insert(productionReasonTable)
      .values({ workspaceId: s.workspaceId, kind: "scrap", name: "Cracked" })
      .returning();
    await ok(await scrap({ reasonId: reason?.id }));
    await ok(await scrap({ note: "Dropped" }));
    const shown = await s.open(s.owner, s.first.cut);
    expect(shown.scrappedQuantity).toBe("2");
    expect(shown.reports.map((row: Json) => [row.reason, row.note])).toEqual([
      [null, "Dropped"],
      ["Cracked", null],
    ]);
  });

  it("takes no impossible quantity", async () => {
    const s = await floorScene();
    for (const quantity of ["0", "-1", "1.5", "abc", "1e3", ""]) {
      const response = await s.good(s.owner, s.first.cut, quantity);
      expect([quantity, response.status]).toEqual([quantity, 400]);
    }
    expect(
      await refused(await s.good(s.owner, s.first.cut, "11")),
    ).toMatchObject({ status: 422, codes: ["over_completion"] });
  });

  it("asks about more pieces than came here, and more scrap than was planned", async () => {
    const s = await floorScene();
    const { cut, weld, paint } = s.first;
    const scrap = (operation: string, quantity: string, more: Json = {}) =>
      s.act(s.owner, operation, "reports", {
        kind: "scrap",
        quantity,
        note: "Bent",
        ...more,
      });
    // 10 are planned: 1000 is a typing mistake, or somebody says it is not.
    expect(await refused(await scrap(cut, "1000"))).toMatchObject({
      status: 409,
      codes: ["scrap_above_planned"],
    });
    await ok(await scrap(cut, "2"));
    await rules(s.workspaceId, { finishShort: "warn" });
    await ok(
      await s.act(s.owner, cut, "finish", {
        good: "8",
        shortReason: "Two bent",
        acknowledgedWarnings: ["finish_short"],
      }),
    );
    // 8 came here, so 9 can't leave.
    expect(await refused(await s.good(s.owner, weld, "9"))).toMatchObject({
      status: 409,
      codes: ["more_than_passed_on"],
    });
    await ok(await scrap(weld, "1"));
    expect(await refused(await s.good(s.owner, weld, "8"))).toMatchObject({
      codes: ["more_than_passed_on"],
    });
    await ok(await s.good(s.owner, weld, "7"));
    // Somebody found another piece: said once, it counts.
    await ok(
      await s.act(s.owner, weld, "reports", {
        kind: "good",
        quantity: "1",
        acknowledgedWarnings: ["more_than_passed_on"],
      }),
    );
    // Cut passes to Paint too, straight.
    await ok(await s.good(s.owner, paint, "8"));
    expect(await refused(await s.good(s.owner, paint, "1"))).toMatchObject({
      codes: ["more_than_passed_on"],
    });
  });

  it("asks why it is finished short, and needs a right to skip the checks", async () => {
    const s = await floorScene();
    const olga = await addPerson(s.workspaceId, "Olga", "operator");
    const finish = (body: Json = {}) =>
      s.act(s.owner, s.first.cut, "finish", body);
    expect(await refused(await finish())).toMatchObject({
      status: 422,
      codes: ["nothing_reported"],
    });
    await ok(await s.good(s.owner, s.first.cut, "7"));
    const short = {
      shortReason: "Bar stock ran out",
      acknowledgedWarnings: ["finish_short"],
    };
    expect(await refused(await finish(short))).toMatchObject({
      status: 422,
      codes: ["finish_short"],
    });
    await rules(s.workspaceId, { finishShort: "warn" });
    const [step] = await db
      .insert(workOrderStepTable)
      .values({
        workspaceId: s.workspaceId,
        operationId: s.first.cut,
        kind: "number",
        label: "Length",
        required: true,
        min: "9.9",
        max: "10.1",
      })
      .returning();
    expect(await refused(await finish(short))).toMatchObject({
      status: 422,
      codes: expect.arrayContaining(["steps_open"]),
    });
    const answer = (value: unknown) =>
      s.act(s.owner, s.first.cut, `steps/${step?.id}/answers`, { value });
    expect((await answer("long")).status).toBe(400);
    expect((await ok(await answer("12"))).passed).toBe(false);
    expect((await refused(await finish(short))).codes).toContain(
      "steps_failed",
    );
    // The newest answer counts.
    expect((await ok(await answer(10))).passed).toBe(true);
    await ok(await finish(short));
    expect((await operationRow(s.first.cut)).shortReason).toBe(
      "Bar stock ran out",
    );

    const skip = { overrideReason: "Checked by hand" };
    expect((await s.act(olga, s.first.weld, "finish", skip)).status).toBe(403);
    await ok(await s.act(s.owner, s.first.weld, "finish", skip));
  });

  it("doesn't work on a held serial unit, and names the scrapped one", async () => {
    const s = await floorScene({ quantity: "2", serial: true });
    const units = await db
      .select({ lotId: workOrderUnitTable.lotId })
      .from(workOrderUnitTable)
      .where(eq(workOrderUnitTable.workOrderId, s.first.id))
      .orderBy(workOrderUnitTable.position);
    expect(units).toHaveLength(2);
    const [a = "", b = ""] = units.map(({ lotId }) => lotId);
    const { cut } = s.first;
    const scrap = (body: Json = {}) =>
      s.act(s.owner, cut, "reports", {
        kind: "scrap",
        quantity: "1",
        note: "Bent",
        ...body,
      });
    const status = (value: "available" | "on_hold") =>
      db.update(lotTable).set({ status: value }).where(eq(lotTable.id, a));
    expect(await refused(await scrap())).toMatchObject({
      status: 422,
      codes: ["unit_required"],
    });

    await status("on_hold");
    await db.insert(lotHoldTable).values({
      workspaceId: s.workspaceId,
      lotId: a,
      source: "manual",
      reason: "Check the weld",
    });
    expect(
      await refused(await s.good(s.owner, cut, "1", { lotIds: [a] })),
    ).toMatchObject({ status: 422, codes: ["lot_on_hold"] });
    // One free unit is left, so the timer may run; with none it may not.
    await ok(await s.act(s.owner, cut, "start"));
    await ok(await s.act(s.owner, cut, "pause"));
    await ok(await scrap({ lotIds: [b] }));
    expect(await refused(await s.act(s.owner, cut, "start"))).toMatchObject({
      status: 422,
      codes: ["lot_on_hold"],
    });

    await status("available");
    const both = { lotIds: [a, b] };
    expect((await s.good(s.owner, cut, "3", both)).status).toBe(400);
    // Both or neither: the scrapped one refuses the pair.
    expect(
      (await refused(await s.good(s.owner, cut, "2", both))).codes,
    ).toEqual(["unit_scrapped"]);
    expect(Number((await operationRow(cut)).goodQuantity)).toBe(0);
    await ok(await s.good(s.owner, cut, "1", { lotIds: [a] }));

    const traveler = await ok(
      await s.request(s.owner, "GET", `${s.floor}/units/${a}`),
    );
    expect(traveler).toMatchObject({
      unitStatus: "in_progress",
      unitCount: 2,
      nextOperationId: s.first.weld,
    });
    expect(traveler.history).toHaveLength(1);
    const scanned = await ok(
      await s.request(
        s.owner,
        "GET",
        `${s.floor}/scan?code=${encodeURIComponent(traveler.lot.number)}`,
      ),
    );
    expect(scanned.matches).toMatchObject([{ type: "unit", id: a }]);
  });
});

describe("corrections", () => {
  it("takes a report back once, and only one's own without the right", async () => {
    const s = await floorScene();
    const olga = await addPerson(s.workspaceId, "Olga", "operator");
    const pia = await addPerson(s.workspaceId, "Pia", "operator");
    const { ids } = await ok(await s.good(olga, s.first.cut, "4"));
    const back = (as: User, operationId = s.first.cut) =>
      s.act(as, operationId, `reports/${ids[0]}/reverse`, { note: "Miscount" });
    expect((await back(pia)).status).toBe(403);
    expect((await back(olga, s.first.weld)).status).toBe(404);
    await ok(await back(olga));
    expect((await back(olga)).status).toBe(409);
    expect(Number((await operationRow(s.first.cut)).goodQuantity)).toBe(0);
    const shown = await s.open(pia, s.first.cut);
    expect(shown.reports).toHaveLength(2);
    expect(shown.reports.every((row: Json) => !row.canReverse)).toBe(true);
    // Newest first: the correction stands above what it takes back.
    expect(shown.reports.map((row: Json) => Number(row.quantity))).toEqual([
      -4, 4,
    ]);
  });

  it("opens finished operations again when more pieces are ordered", async () => {
    const s = await floorScene();
    const { cut, weld } = s.first;
    await ok(await s.act(s.owner, cut, "finish", { good: "10" }));
    const order = `/production/${s.workspaceId}/orders/${s.first.id}`;
    const change = async (body: Json) =>
      ok(await s.request(s.owner, "PATCH", order, body));
    await change({ notes: "Same number" });
    await change({ quantity: "8" });
    expect((await operationRow(cut)).status).toBe("done");
    await change({ quantity: "10" });
    expect((await operationRow(cut)).status).toBe("done");
    await change({ quantity: "12" });
    expect(await operationRow(cut)).toMatchObject({
      status: "paused",
      finishedAt: null,
    });
    expect((await operationRow(weld)).status).toBe("waiting");
    await ok(await s.act(s.owner, cut, "finish", { good: "2" }));
    expect((await operationRow(weld)).status).toBe("ready");
  });

  it("opens a finished operation again, and what comes after waits", async () => {
    const s = await floorScene();
    await ok(await s.act(s.owner, s.first.cut, "finish", { good: "10" }));
    expect((await operationRow(s.first.weld)).status).toBe("ready");
    expect(
      await refused(await s.good(s.owner, s.first.cut, "1")),
    ).toMatchObject({ status: 422, codes: ["operation_finished"] });
    await ok(
      await s.act(s.owner, s.first.cut, "reopen", { reason: "Two bad" }),
    );
    expect((await operationRow(s.first.cut)).status).toBe("paused");
    expect((await operationRow(s.first.weld)).status).toBe("waiting");
  });
});

describe("timers", () => {
  it("runs a machine once, whoever starts it, beside the people", async () => {
    const s = await floorScene();
    const second = await s.order();
    const machine = (operationId: string, action: string, body: Json = {}) =>
      s.act(s.owner, operationId, action, { kind: "machine", ...body });
    await ok(await s.act(s.owner, s.first.cut, "start"));
    await ok(await machine(s.first.cut, "start"));
    expect((await running()).map((row) => row.workKind).sort()).toEqual([
      "labour",
      "machine",
    ]);
    const runs = async () =>
      (await running()).filter((row) => row.workKind === "machine");
    expect(await runs()).toMatchObject([
      { userId: null, workCenterId: s.saw, operationId: s.first.cut },
    ]);

    expect(await refused(await machine(second.cut, "start"))).toMatchObject({
      status: 409,
      codes: ["machine_busy"],
    });
    await ok(
      await machine(second.cut, "start", {
        acknowledgedWarnings: ["machine_busy"],
      }),
    );
    expect(await runs()).toMatchObject([{ operationId: second.cut }]);
    // Pausing the one it left doesn't end what runs there now.
    await ok(await machine(s.first.cut, "pause"));
    expect(await runs()).toMatchObject([{ operationId: second.cut }]);
    await ok(await machine(second.cut, "pause"));
    expect(await runs()).toHaveLength(0);
    // Weld has no work center, so no machine either.
    expect(
      (await refused(await machine(s.first.weld, "start"))).codes,
    ).toContain("work_center_missing");
  });

  it("ends a shift: one's own timers stop, nobody else's, nothing finishes", async () => {
    const s = await floorScene();
    const ben = await addPerson(s.workspaceId, "Ben");
    await ok(await s.act(s.owner, s.first.cut, "start"));
    await ok(await s.act(ben, s.first.cut, "start"));
    const end = (as: User) => s.request(as, "POST", `${s.floor}/end-shift`, {});
    expect(await ok(await end(ben))).toEqual({ stopped: 1 });
    expect((await running()).map((row) => row.userId)).toEqual([s.owner.id]);
    expect((await operationRow(s.first.cut)).status).toBe("in_progress");
    await ok(await end(s.owner));
    expect((await operationRow(s.first.cut)).status).toBe("paused");
  });

  it("shares the one timer a person has with plain tasks", async () => {
    const s = await floorScene();
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: s.project.id,
        title: "Paperwork",
        status: "to-do",
        number: 901,
      })
      .returning();
    const plainTimer = async () =>
      ok(
        await s.request(s.owner, "POST", "/time-entry", {
          taskId: task?.id,
          startTime: new Date().toISOString(),
        }),
      );
    expect(await plainTimer()).toMatchObject({
      userId: s.owner.id,
      operationId: null,
      workKind: null,
    });
    await ok(await s.act(s.owner, s.first.cut, "start"));
    expect((await running(s.owner.id)).map((row) => row.taskId)).toEqual([
      s.first.taskId,
    ]);
    // The timer in the header stops the operation's too.
    const [now] = await running(s.owner.id);
    await ok(
      await s.request(s.owner, "POST", `/time-entry/${now?.id}/stop`, {}),
    );
    expect((await operationRow(s.first.cut)).status).toBe("paused");
    await ok(await s.act(s.owner, s.first.cut, "start"));
    await plainTimer();
    expect((await operationRow(s.first.cut)).status).toBe("paused");
  });

  it("names the operation in the task's time, and keeps machine time apart", async () => {
    const s = await floorScene();
    const entry = (
      values: Partial<typeof timeEntryTable.$inferInsert>,
    ): typeof timeEntryTable.$inferInsert => ({
      taskId: s.first.taskId,
      startTime: new Date("2026-03-10T08:00:00Z"),
      endTime: new Date("2026-03-10T09:00:00Z"),
      duration: 3600,
      ...values,
    });
    const atCut = { operationId: s.first.cut, workCenterId: s.saw };
    await db.insert(timeEntryTable).values([
      entry({ userId: s.owner.id }),
      entry({ userId: s.owner.id, ...atCut, workKind: "labour" }),
      entry({
        ...atCut,
        workKind: "machine",
        duration: 7200,
        endTime: new Date("2026-03-10T10:00:00Z"),
      }),
    ]);
    const entries = (await ok(
      await s.request(s.owner, "GET", `/time-entry/task/${s.first.taskId}`),
    )) as unknown as Json[];
    expect(entries).toHaveLength(3);
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ workKind: null, operationName: null }),
        expect.objectContaining({
          workKind: "labour",
          operationName: "Cut",
          workCenterName: "Saw",
        }),
        expect.objectContaining({ workKind: "machine", userId: null }),
      ]),
    );
    const report = await ok(
      await s.request(
        s.owner,
        "GET",
        `/time-entry/report?workspaceId=${s.workspaceId}&from=2026-03-01&to=2026-03-31&timeZone=UTC`,
      ),
    );
    expect(report.totalSeconds).toBe(7200);
    expect(report.machineSeconds).toBe(7200);
  });
});
