import { and, eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  notificationTable,
  projectTable,
  scheduleOrderTable,
  scheduleReservationTable,
  scheduleRunTable,
  workOrderOperationTable,
  workOrderTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { requestReplan } from "../../apps/api/src/schedule/service";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import { recordEvents } from "./helpers/inbox";
import {
  type Json,
  ok,
  operationRow,
  orderRow,
} from "./helpers/production-floor";
import {
  DAY,
  dayFromNow,
  HOUR,
  plannedOperation,
  plannedOrder,
  scheduleScene,
} from "./helpers/schedule";

// The plan end to end: made, read, explained, nudged and given to the floor.

beforeEach(async () => {
  await resetTestDatabase();
});

const at = (value: string) => Date.parse(value);

describe("the plan", () => {
  it("plans an order and leaves the order itself alone", async () => {
    const s = await scheduleScene();
    const { first } = s;
    const [order, cutRow] = [
      await orderRow(first.id),
      await operationRow(first.cut),
    ];
    expect((await ok(await s.api("GET", "/plan/state"))).run).toBeNull();

    const state = await ok(await s.api("POST", "/plan/run"));
    expect(state).toMatchObject({
      planning: false,
      staleOrders: 0,
      autoPlan: true,
      run: { outcome: "done", trigger: "person", orders: 1, operations: 3 },
    });

    const plan = await s.read();
    expect(plan.timeZone).toBe("UTC");
    expect(plan.truncated).toBe(false);
    const [cut, weld, paint] = [first.cut, first.weld, first.paint].map((id) =>
      s.operationOf(plan, id),
    ) as [Json, Json, Json];
    expect(cut).toMatchObject({
      workCenterId: s.saw,
      ownWorkCenterId: s.saw,
      remainingMinutes: 5,
      suggestedRank: 1,
      delay: null,
    });
    expect(at(cut.end) - at(cut.start)).toBe(5 * 60_000);
    // Weld waits for the cut; paint is done at the same time as welding.
    expect(weld.dependsOn).toEqual([first.cut]);
    expect(at(weld.start)).toBe(at(cut.end));
    expect(at(weld.end) - at(weld.start)).toBe(20 * 60_000);
    expect(weld.delay).toMatchObject({
      code: "waits_for_operation",
      operation: { id: first.cut, name: "Cut" },
    });
    expect(paint.dependsOn).toEqual([first.cut]);
    expect(s.orderOf(plan, first.id)).toMatchObject({
      projectedEnd: weld.end,
      late: false,
      stale: false,
      deadline: "soft",
    });
    expect(plan.workCenters.map((row: Json) => row.name).sort()).toEqual([
      "Booth",
      "Laser",
      "Saw",
    ]);
    // Only the schedule's own tables were written.
    expect(await orderRow(first.id)).toEqual(order);
    expect(await operationRow(first.cut)).toEqual(cutRow);

    // The same facts give the same plan.
    const before = await db.select().from(scheduleReservationTable);
    await s.run();
    const after = await db.select().from(scheduleReservationTable);
    const shape = (rows: typeof before) =>
      rows
        .map((row) => [row.operationId, row.workCenterId, row.workMinutes])
        .sort();
    expect(shape(after)).toEqual(shape(before));
  });

  it("puts the urgent order first and says who is in the way", async () => {
    const s = await scheduleScene();
    const second = await s.order({ priority: "urgent" });
    await s.place(second);
    expect(await s.run()).toBe("done");
    const plan = await s.read();
    const [ahead, behind] = [second.cut, s.first.cut].map((id) =>
      s.operationOf(plan, id),
    ) as [Json, Json];
    expect([ahead.suggestedRank, behind.suggestedRank]).toEqual([1, 2]);
    expect(at(behind.start)).toBe(at(ahead.end));
    expect(behind.delay).toMatchObject({
      code: "queued_behind",
      order: { id: second.id, number: second.number },
    });

    const why = await ok(
      await s.api("GET", `/plan/operations/${s.first.weld}`),
    );
    expect(why).toMatchObject({
      workCenter: { name: "Laser" },
      setupMinutes: 0,
      runMinutes: 20,
      qualified: null,
      order: { id: s.first.id },
    });
    expect(why.before).toEqual([
      expect.objectContaining({ id: s.first.cut, done: false, order: null }),
    ]);
  });

  it("keeps pins and targets, and lets go of them again", async () => {
    const s = await scheduleScene();
    const { cut, weld } = s.first;
    const start = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 30 * HOUR);
    const target = new Date(Date.now() + HOUR);
    await ok(
      await s.api("PATCH", `/plan/operations/${cut}`, {
        pinnedStart: start.toISOString(),
      }),
    );
    await ok(
      await s.api("PATCH", `/plan/operations/${weld}`, {
        needBy: target.toISOString(),
      }),
    );
    expect(await plannedOrder(s.first.id)).toMatchObject({
      staleReason: "order",
    });
    expect((await ok(await s.api("GET", "/plan/state"))).planning).toBe(true);
    await s.run();
    let plan = await s.read();
    expect(s.operationOf(plan, cut)).toMatchObject({
      start: start.toISOString(),
      pinnedStart: start.toISOString(),
      delay: { code: "pinned" },
    });
    expect(s.operationOf(plan, weld)).toMatchObject({
      needBy: target.toISOString(),
      needByPinned: true,
      behindTarget: true,
    });
    for (const [id, body] of [
      [cut, { pinnedStart: null }],
      [weld, { needBy: null }],
    ] as const) {
      await ok(await s.api("PATCH", `/plan/operations/${id}`, body));
    }
    await s.run();
    plan = await s.read();
    expect(at(s.operationOf(plan, cut).start)).toBeLessThan(start.getTime());
    expect(s.operationOf(plan, weld)).toMatchObject({
      needBy: null,
      needByPinned: false,
      behindTarget: false,
    });

    const past = { pinnedStart: new Date(Date.now() - DAY).toISOString() };
    const far = { pinnedStart: new Date(Date.now() + 800 * DAY).toISOString() };
    for (const body of [past, far, {}]) {
      expect(
        (await s.api("PATCH", `/plan/operations/${cut}`, body)).status,
      ).toBe(400);
    }
    await db
      .update(workOrderOperationTable)
      .set({ status: "done" })
      .where(eq(workOrderOperationTable.id, cut));
    expect(
      (await s.api("PATCH", `/plan/operations/${cut}`, { needBy: null }))
        .status,
    ).toBe(409);
  });

  it("gives the floor its sequence, over what people ranked", async () => {
    const s = await scheduleScene();
    const second = await s.order({ priority: "urgent" });
    await s.place(second);
    expect((await s.api("POST", "/plan/publish", {})).status).toBe(409);
    await ok(await s.plan(s.first.cut, { position: "first" }));
    await s.run();
    // The plan never moved anything by itself.
    expect((await operationRow(second.cut)).dispatchRank).toBeNull();
    const published = await recordEvents("schedule.published");
    const answer = await ok(
      await s.api("POST", "/plan/publish", { workCenterIds: [s.saw] }),
    );
    expect(answer).toEqual({ workCenters: 1, operations: 2 });
    expect((await operationRow(second.cut)).dispatchRank).toBeLessThan(
      (await operationRow(s.first.cut)).dispatchRank as number,
    );
    expect((await operationRow(second.weld)).dispatchRank).toBeNull();
    expect(published).toHaveLength(1);
    expect(
      await ok(
        await s.api("POST", "/plan/publish", { workCenterIds: [s.saw] }),
      ),
    ).toEqual({ workCenters: 0, operations: 0 });
    expect(
      (await s.api("POST", "/plan/publish", { workCenterIds: ["nope"] }))
        .status,
    ).toBe(400);
  });

  it("answers what if for a draft and saves nothing", async () => {
    const s = await scheduleScene();
    await s.run();
    const draft = await ok(
      await s.request(s.owner, "POST", s.orders, {
        itemId: s.itemId,
        quantity: "60",
        dueDate: dayFromNow(30),
      }),
    );
    const before = await db.select().from(scheduleReservationTable);
    const answer = await ok(
      await s.api("POST", `/plan/orders/${draft.id}/what-if`),
    );
    expect(answer).toMatchObject({ currentFinish: null, late: false });
    expect(at(answer.finish)).toBeGreaterThan(Date.now());
    expect(answer.operations.map((row: Json) => row.name)).toEqual([
      "Cut",
      "Weld",
      "Paint",
    ]);
    expect(answer.displaced).toEqual([
      expect.objectContaining({ orderId: s.first.id, becomesLate: false }),
    ]);
    expect(await db.select().from(scheduleReservationTable)).toEqual(before);
    expect(await plannedOrder(draft.id)).toBeUndefined();
    await db
      .update(workOrderTable)
      .set({ status: "cancelled" })
      .where(eq(workOrderTable.id, draft.id));
    expect(
      (await s.api("POST", `/plan/orders/${draft.id}/what-if`)).status,
    ).toBe(409);
  });

  it("says once that an order turns late, and once that it is back", async () => {
    const s = await scheduleScene();
    const late = await recordEvents("work_order.late");
    const back = await recordEvents("work_order.back_on_time");
    const due = (dueDate: string | null) =>
      db
        .update(workOrderTable)
        .set({ dueDate })
        .where(eq(workOrderTable.id, s.first.id));
    await due(dayFromNow(-3));
    await s.run();
    await s.run();
    expect(late).toHaveLength(1);
    expect(late[0]).toMatchObject({
      workOrder: { id: s.first.id, number: s.first.number },
      schedule: { dueDate: dayFromNow(-3) },
    });
    expect(s.orderOf(await s.read(), s.first.id).late).toBe(true);
    await due(dayFromNow(20));
    await s.run();
    await s.run();
    expect(back).toHaveLength(1);
    const notices = await db
      .select()
      .from(notificationTable)
      .where(
        inArray(notificationTable.type, [
          "work_orders_late",
          "work_orders_back_on_time",
        ]),
      );
    expect(notices.map((row) => [row.userId, row.type]).sort()).toEqual([
      [s.owner.id, "work_orders_back_on_time"],
      [s.owner.id, "work_orders_late"],
    ]);

    // An order whose date means nothing is never late.
    await due(dayFromNow(-3));
    await ok(
      await s.api("PATCH", `/plan/orders/${s.first.id}`, { deadline: "none" }),
    );
    await s.run();
    expect(late).toHaveLength(1);
    expect((await plannedOrder(s.first.id))?.lateSince).toBeNull();
  });

  it("marks what changed and keeps what a person set when an order pauses", async () => {
    const s = await scheduleScene();
    await s.run();
    await ok(await s.good(s.owner, s.first.cut, "4"));
    await expect
      .poll(async () => (await plannedOrder(s.first.id))?.staleAt)
      .toBeTruthy();
    expect((await ok(await s.api("GET", "/plan/state"))).staleOrders).toBe(1);
    await ok(
      await s.api("PATCH", `/plan/orders/${s.first.id}`, { deadline: "hard" }),
    );
    await db
      .update(workOrderTable)
      .set({ status: "paused", pausedFrom: "in_progress" })
      .where(eq(workOrderTable.id, s.first.id));
    await s.run();
    expect(await plannedOrder(s.first.id)).toMatchObject({
      projectedEndAt: null,
      staleAt: null,
      deadline: "hard",
    });
    expect(await plannedOperation(s.first.cut)).toMatchObject({
      projectedStartAt: null,
      suggestedRank: null,
    });
    expect(await db.select().from(scheduleReservationTable)).toEqual([]);
    // It is still among the open orders, without dates.
    const plan = await s.read();
    expect(s.orderOf(plan, s.first.id)).toMatchObject({
      status: "paused",
      projectedEnd: null,
    });
  });

  it("makes one plan when two people ask at once", async () => {
    const s = await scheduleScene();
    const answers = await Promise.all([
      s.api("POST", "/plan/run"),
      s.api("POST", "/plan/run"),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    const runs = await db
      .select()
      .from(scheduleRunTable)
      .where(eq(scheduleRunTable.workspaceId, s.workspaceId));
    expect(runs.every(({ outcome }) => outcome === "done")).toBe(true);
    // Whichever came last stands whole: no bar twice, none from the other.
    const bars = await db.select().from(scheduleReservationTable);
    expect(new Set(bars.map(({ runId }) => runId)).size).toBe(1);
    expect(bars).toHaveLength(2);
  });
});

describe("the settings", () => {
  it("change one at a time and ask for a plan", async () => {
    const s = await scheduleScene();
    const events = await recordEvents("schedule.settings_updated");
    expect(await ok(await s.api("GET", "/settings"))).toEqual({
      staffingRequired: false,
      skillsRequired: false,
      waitForMaterial: false,
      autoPlan: true,
    });
    const changed = await ok(
      await s.api("PATCH", "/settings", { waitForMaterial: true }),
    );
    expect(changed.waitForMaterial).toBe(true);
    await ok(await s.api("PATCH", "/settings", { waitForMaterial: true }));
    expect(events).toEqual([
      expect.objectContaining({ changed: ["waitForMaterial"] }),
    ]);
    expect((await plannedOrder(s.first.id))?.staleReason).toBe("settings");
    expect((await s.api("PATCH", "/settings", {})).status).toBe(400);
  });
});

describe("who may", () => {
  const CHANGES: [string, string, Json?][] = [
    ["POST", "/plan/run"],
    ["POST", "/plan/publish", {}],
    ["PATCH", "/plan/operations/{cut}", { needBy: null }],
    ["PATCH", "/plan/orders/{order}", { deadline: "hard" }],
    ["POST", "/plan/orders/{order}/what-if"],
    ["PATCH", "/settings", { autoPlan: false }],
    [
      "POST",
      "/staffing/copy",
      { from: "2026-01-05", to: "2026-01-12", days: 1 },
    ],
  ];
  const days = `from=${dayFromNow(0)}&to=${dayFromNow(3)}`;
  const READS = [
    "/settings",
    "/plan/state",
    `/plan?from=${new Date().toISOString()}&to=${new Date(Date.now() + DAY).toISOString()}`,
    "/plan/operations/{cut}",
    `/capacity?from=${dayFromNow(0)}&weeks=2`,
    `/staffing?${days}`,
  ];

  it("lets a viewer read, a guest nothing and nobody else in", async () => {
    const s = await scheduleScene();
    await s.run();
    const fill = (path: string) =>
      path.replace("{cut}", s.first.cut).replace("{order}", s.first.id);
    const viewer = await s.person("Vic", "viewer");
    const member = await s.person("Mia");
    const guest = await s.person("Gus", "guest");
    const other = await createWorkspaceMember({ role: "owner" });
    for (const path of READS) {
      const status = async (as: typeof viewer) =>
        (await s.api("GET", fill(path), undefined, as)).status;
      expect([path, await status(viewer)]).toEqual([path, 200]);
      expect([path, await status(member)]).toEqual([path, 200]);
      expect([403, 404]).toContain(await status(guest));
      expect([403, 404]).toContain(await status(other.user));
    }
    for (const [method, path, body] of CHANGES) {
      for (const person of [viewer, guest, other.user]) {
        const { status } = await s.api(method, fill(path), body, person);
        expect([403, 404], `${method} ${path}`).toContain(status);
      }
    }
    expect(
      (await s.api("PATCH", "/settings", { autoPlan: false }, member)).status,
    ).toBe(403);
    // Another workspace's path doesn't reach this one's records.
    for (const path of [
      `/plan/operations/${s.first.cut}`,
      `/plan/orders/${s.first.id}/what-if`,
    ]) {
      const response = await s.request(
        other.user,
        path.endsWith("what-if") ? "POST" : "GET",
        `/scheduling/${other.workspace.id}${path}`,
      );
      expect([403, 404]).toContain(response.status);
    }
  });

  it("is closed while the app is off", async () => {
    const s = await scheduleScene();
    await s.run();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "scheduling"),
        ),
      );
    const fill = (path: string) =>
      path.replace("{cut}", s.first.cut).replace("{order}", s.first.id);
    for (const path of READS) {
      expect((await s.api("GET", fill(path))).status).toBe(403);
    }
    for (const [method, path, body] of CHANGES) {
      expect((await s.api(method, fill(path), body)).status).toBe(403);
    }
    // Nothing is written for it either.
    await db.delete(scheduleOrderTable);
    await requestReplan(null, s.workspaceId);
    expect(await db.select().from(scheduleOrderTable)).toEqual([]);
  });

  it("shows the work of a hidden project as busy time only", async () => {
    const s = await scheduleScene();
    await s.run();
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    const mia = await s.person("Mia");
    const plan = await s.read(mia);
    expect(plan.orders).toEqual([]);
    expect(plan.operations).toEqual([]);
    const saw = plan.workCenters.find((row: Json) => row.id === s.saw);
    expect(saw.busy).toHaveLength(1);
    expect(JSON.stringify(plan)).not.toContain(s.first.number);
    for (const [method, path] of [
      ["GET", `/plan/operations/${s.first.cut}`],
      ["POST", `/plan/orders/${s.first.id}/what-if`],
      ["PATCH", `/plan/orders/${s.first.id}`],
    ] as const) {
      const body = method === "PATCH" ? { deadline: "hard" } : undefined;
      expect((await s.api(method, path, body, mia)).status).toBe(404);
    }
    // The hours still count.
    const capacity = await ok(
      await s.api(
        "GET",
        `/capacity?from=${dayFromNow(0)}&weeks=2`,
        undefined,
        mia,
      ),
    );
    const row = capacity.workCenters.find((one: Json) => one.id === s.saw);
    const booked = row.cells.reduce(
      (sum: number, cell: Json) => sum + cell.bookedMinutes,
      0,
    );
    expect(booked).toBe(5);
  });
});
