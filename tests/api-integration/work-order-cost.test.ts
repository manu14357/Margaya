import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { syncTimeEntryCost } from "../../apps/api/src/costing/time-cost";
import db, { type schema } from "../../apps/api/src/database";
import {
  costEntryTable,
  costingSettingsTable,
  costRateTable,
  itemCostTable,
  productionReasonTable,
  productionSettingsTable,
  projectTable,
  recordEventTable,
  timeEntryCostTable,
  timeEntryTable,
  workCenterTable,
  workOrderCostTable,
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderTable,
  workspaceAppTable,
  workspaceCompanyProfileTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import {
  cancelOrder,
  checkOrder,
  closeOrder,
  releaseOrder,
} from "../../apps/api/src/work-order/lifecycle";
import { createWorkOrder } from "../../apps/api/src/work-order/service";
import {
  postTimeCost,
  reverseCosts,
} from "../../apps/api/src/work-order-cost/ledger";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import { posting, productionScene } from "./helpers/production";

// What a work order costs, its production record and the dashboard, through
// the real routes and the real stock ledger. Rates are 60 an hour for labour,
// 30 for a machine and 12 for overhead; STEEL costs 5.

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

beforeEach(async () => {
  await resetTestDatabase();
});

const DAY = "2026-06-01";
const at = (time: string) => new Date(`${DAY}T${time}:00Z`);

async function scene({ apps = ["inventory", "costing"] } = {}) {
  const base = await productionScene({ apps });
  const { workspaceId, user } = base;
  await db
    .update(workspaceAppTable)
    .set({ enabled: true })
    .where(eq(workspaceAppTable.workspaceId, workspaceId));
  await db.insert(costRateTable).values(
    (
      [
        ["labour", 6000],
        ["machine", 3000],
        ["overhead", 1200],
      ] as const
    ).map(([kind, rateMinor]) => ({
      workspaceId,
      kind,
      subjectType: "default" as const,
      subjectId: "",
      rateMinor,
      validFrom: "2020-01-01",
    })),
  );
  const price = (itemId: string, unitCost: string, locked = false) =>
    db
      .insert(itemCostTable)
      .values({
        workspaceId,
        itemId,
        unitCost,
        currency: "USD",
        source: "manual",
        locked,
      })
      .onConflictDoUpdate({
        target: itemCostTable.itemId,
        set: { unitCost, locked },
      });
  await price(base.materialId, "5");

  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: Json,
  ) => {
    mockAuthenticatedSession(as);
    const response = await app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json: Json = {};
    try {
      json = JSON.parse(text) as Json;
    } catch {
      // A plain message, a CSV or a PDF.
    }
    return { status: response.status, headers: response.headers, text, json };
  };
  const ok = async (...args: Parameters<typeof request>) => {
    const answer = await request(...args);
    expect([200, 201, 204], answer.text).toContain(answer.status);
    return answer.json;
  };
  const documents = `/inventory/${workspaceId}/documents`;
  const stock = async (itemId: string, quantity: string) => {
    const draft = await ok(user, "POST", documents, {
      kind: "receipt",
      siteId: base.siteId,
      lines: [{ itemId, quantity }],
    });
    await ok(user, "POST", `${documents}/${draft.id}/post`, {});
  };
  const call = (orderId: string, as = user) => ({
    workspaceId,
    orderId,
    userId: as.id,
  });
  const order = async (quantity = "10", release = true) => {
    const { id } = await posting(workspaceId, user.id, (context) =>
      createWorkOrder(context, {
        workspaceId,
        userId: user.id,
        itemId: base.itemId,
        quantity,
      }),
    );
    if (release) {
      const { problems } = await checkOrder(call(id), { action: "release" });
      await releaseOrder({
        ...call(id),
        acknowledgedWarnings: problems.map((entry) => entry.code),
      });
    }
    const operations = await db
      .select()
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, id))
      .orderBy(workOrderOperationTable.position);
    const [material] = await db
      .select()
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, id));
    const [cut, weld, paint] = operations;
    if (!cut || !weld || !paint || !material) throw new Error("No method");
    return { id, cut, weld, paint, materialId: material.id };
  };
  const path = (orderId: string, rest: string) =>
    `/production/${workspaceId}/orders/${orderId}/${rest}`;
  const cost = (orderId: string) => ok(user, "GET", path(orderId, "cost"));

  const priceTime = (timeEntryId: string) =>
    posting(workspaceId, user.id, (context) =>
      postTimeCost(context, { workspaceId, timeEntryId, userId: user.id }),
    );
  /** Stopped time on an operation, priced the way stopping a timer does. */
  const work = async (
    operationId: string,
    from: string,
    to: string,
    values: Partial<typeof timeEntryTable.$inferInsert> = {},
  ) => {
    const [entry] = await db
      .insert(timeEntryTable)
      .values({
        taskId: await taskOf(operationId),
        userId: values.workKind === "machine" ? null : user.id,
        operationId,
        workKind: "labour",
        startTime: at(from),
        endTime: at(to),
        duration: (at(to).getTime() - at(from).getTime()) / 1000,
        ...values,
      })
      .returning();
    const id = entry?.id ?? "";
    await priceTime(id);
    return id;
  };
  /** What the floor leaves behind when everything is done. */
  const finish = (orderId: string, quantity: string, completed = true) =>
    db
      .update(workOrderTable)
      .set({
        completedQuantity: quantity,
        startedAt: at("08:00"),
        ...(completed ? { status: "completed", completedAt: new Date() } : {}),
      })
      .where(eq(workOrderTable.id, orderId));
  const close = async (orderId: string) => {
    const { problems } = await checkOrder(call(orderId), { action: "close" });
    await closeOrder({
      ...call(orderId),
      acknowledgedWarnings: problems.map((entry) => entry.code),
    });
  };
  return {
    ...base,
    request,
    ok,
    documents,
    stock,
    price,
    order,
    call,
    path,
    cost,
    work,
    priceTime,
    finish,
    close,
  };
}
type Scene = Awaited<ReturnType<typeof scene>>;

async function taskOf(operationId: string) {
  const [row] = await db
    .select({ taskId: workOrderTable.taskId })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .where(eq(workOrderOperationTable.id, operationId));
  return row?.taskId ?? "";
}

/** The order's rows added up by kind, as numbers; zero sums left out. */
async function ledger(orderId: string) {
  const rows = await db
    .select()
    .from(workOrderCostTable)
    .where(eq(workOrderCostTable.workOrderId, orderId));
  const sums: Record<string, number> = {};
  for (const row of rows) {
    sums[row.kind] = (sums[row.kind] ?? 0) + Number(row.amount);
  }
  return Object.fromEntries(
    Object.entries(sums)
      .map(([kind, sum]) => [kind, Math.round(sum * 1e4) / 1e4] as const)
      .filter(([, sum]) => sum !== 0),
  );
}

const itemCost = async (itemId: string) => {
  const [row] = await db
    .select()
    .from(itemCostTable)
    .where(eq(itemCostTable.itemId, itemId));
  return row && { unitCost: Number(row.unitCost), source: row.source };
};

const issue = (
  s: Scene,
  order: { id: string; materialId: string },
  quantity: string,
  direction: "issue" | "return" = "issue",
) =>
  s.ok(s.user, "POST", s.path(order.id, `materials/${direction}`), {
    lines: [{ materialId: order.materialId, quantity }],
  });

describe("who may see costs", () => {
  it("answers amounts only with cost:read, and hides other workspaces", async () => {
    const s = await scene();
    const order = await s.order();
    await s.work(order.cut.id, "08:00", "09:00");
    const entries = s.path(order.id, "cost/entries");
    const { id: costId } = await s.ok(s.user, "POST", entries, {
      amount: "77.5",
      note: "Plating",
    });
    const admin = await addWorkspaceMember(s.workspaceId, "admin");
    const member = await addWorkspaceMember(s.workspaceId, "member");
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });

    const list = `/production/${s.workspaceId}/dashboard/work-in-progress`;
    const orderRoutes = [
      ["GET", s.path(order.id, "cost"), undefined],
      ["POST", entries, { amount: "1", note: "x" }],
      ["DELETE", `${entries}/${costId}`, undefined],
      ["POST", s.path(order.id, "cost/price"), undefined],
    ] as const;
    const listRoutes = [
      ["GET", list, undefined],
      ["GET", `${list}/export`, undefined],
    ] as const;
    for (const [method, path, body] of [...orderRoutes, ...listRoutes]) {
      for (const person of [member, viewer]) {
        const answer = await s.request(person, method, path, body);
        expect(answer.status, `${method} ${path}`).toBe(403);
        expect(withoutIds(answer.text)).not.toContain("77.5");
      }
      const asGuest = await s.request(guest, method, path, body);
      expect([403, 404]).toContain(asGuest.status);
    }
    for (const [method, path, body] of orderRoutes) {
      const answer = await s.request(stranger, method, path, body);
      expect(answer.status).toBe(404);
    }
    for (const [method, path] of listRoutes) {
      const answer = await s.request(stranger, method, path);
      expect([403, 404]).toContain(answer.status);
    }
    const seen = await s.ok(admin, "GET", s.path(order.id, "cost"));
    expect(seen.totals).toMatchObject({ labour: "60", other: "77.5" });
    // Nothing a member can open carries an amount.
    const board = `/production/${s.workspaceId}/dashboard`;
    expect((await s.ok(member, "GET", board)).costs).toBeNull();
    expect((await s.ok(admin, "GET", board)).costs.inProgress).toEqual([
      { currency: "USD", amount: "149.5", orders: 1 },
    ]);
    const events = await db
      .select()
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, order.id));
    expect(events.map((event) => event.action)).toContain("cost_added");
    expect(withoutIds(JSON.stringify(events))).not.toContain("77.5");
  });

  it("hides orders of projects the caller can't see", async () => {
    const s = await scene();
    const order = await s.order();
    await s.work(order.cut.id, "08:00", "09:00");
    const member = await addWorkspaceMember(s.workspaceId, "member");
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    for (const rest of ["cost", "records", "records/1", "records/1/pdf"]) {
      const answer = await s.request(member, "GET", s.path(order.id, rest));
      expect(answer.status, rest).toBe(404);
    }
    const board = `/production/${s.workspaceId}/dashboard`;
    const seen = await s.ok(member, "GET", board);
    expect(seen.counts.open).toBe(0);
    expect(seen.hoursByWorkCenter).toEqual([]);
    expect((await s.ok(s.user, "GET", board)).counts.open).toBe(1);
  });

  it("is closed while the Production app is off", async () => {
    const s = await scene();
    const order = await s.order();
    await db
      .delete(workspaceAppTable)
      .where(eq(workspaceAppTable.appKey, "production"));
    for (const path of [
      s.path(order.id, "cost"),
      s.path(order.id, "records"),
      `/production/${s.workspaceId}/dashboard`,
      `/production/${s.workspaceId}/dashboard/work-in-progress`,
    ]) {
      expect((await s.request(s.user, "GET", path)).status).toBe(403);
    }
  });
});

describe("time", () => {
  it("prices labour, machine and overhead, the overhead once an hour", async () => {
    const s = await scene();
    const order = await s.order();
    await s.work(order.cut.id, "08:00", "09:00", { workKind: "setup" });
    await s.work(order.cut.id, "08:30", "10:30", { workKind: "machine" });
    // 3 hours of work, 2.5 of them on the clock.
    expect(await ledger(order.id)).toEqual({
      labour: 60,
      machine: 60,
      overhead: 30,
    });
    const { operations, timePricing } = await s.cost(order.id);
    expect(timePricing).toBe("on");
    expect(operations[0]).toMatchObject({
      name: "Cut",
      labourSeconds: 3600,
      machineSeconds: 7200,
      amount: "150",
    });
  });

  it("follows an entry that is edited, moved and deleted", async () => {
    const s = await scene();
    const order = await s.order();
    const first = await s.work(order.cut.id, "08:00", "10:00");
    const second = await s.work(order.cut.id, "09:00", "11:00");
    expect(await ledger(order.id)).toEqual({ labour: 240, overhead: 36 });
    await s.priceTime(first);
    expect(await ledger(order.id)).toEqual({ labour: 240, overhead: 36 });

    // Shorter: the second entry now carries the overhead the first gave up.
    await db
      .update(timeEntryTable)
      .set({ endTime: at("09:00"), duration: 3600 })
      .where(eq(timeEntryTable.id, first));
    await s.priceTime(first);
    expect(await ledger(order.id)).toEqual({ labour: 180, overhead: 36 });

    const other = await s.order();
    await db
      .update(timeEntryTable)
      .set({ operationId: other.weld.id })
      .where(eq(timeEntryTable.id, first));
    await s.priceTime(first);
    expect(await ledger(order.id)).toEqual({ labour: 120, overhead: 24 });
    expect(await ledger(other.id)).toEqual({ labour: 60, overhead: 12 });

    await posting(s.workspaceId, s.user.id, (context) =>
      reverseCosts(context, {
        workspaceId: s.workspaceId,
        userId: s.user.id,
        sourceType: "time_entry",
        sourceIds: [second],
      }),
    );
    expect(await ledger(order.id)).toEqual({});
  });

  it("charges overhead once when people stop at the same moment", async () => {
    const s = await scene();
    const order = await s.order();
    const taskId = await taskOf(order.cut.id);
    const rows = await db
      .insert(timeEntryTable)
      .values(
        [0, 1, 2, 3].map(() => ({
          taskId,
          userId: s.user.id,
          operationId: order.cut.id,
          workKind: "labour" as const,
          startTime: at("08:00"),
          endTime: at("09:00"),
          duration: 3600,
        })),
      )
      .returning();
    await Promise.all(rows.map((row) => s.priceTime(row.id)));
    expect(await ledger(order.id)).toEqual({ labour: 240, overhead: 12 });
  });

  it("prices at the work center's rate of the entry's own day", async () => {
    const s = await scene();
    const order = await s.order();
    const [center] = await db
      .insert(workCenterTable)
      .values({ workspaceId: s.workspaceId, name: "Saw", siteId: s.siteId })
      .returning();
    const subjectId = center?.id ?? "";
    const rate = (rateMinor: number, validFrom: string, validTo?: string) => ({
      workspaceId: s.workspaceId,
      kind: "labour" as const,
      subjectType: "work_center" as const,
      subjectId,
      rateMinor,
      validFrom,
      validTo,
    });
    const [used, unused] = await db
      .insert(costRateTable)
      .values([
        rate(9000, "2026-01-01", "2026-06-30"),
        rate(12000, "2026-07-01"),
      ])
      .returning();
    await s.work(order.cut.id, "08:00", "09:00", { workCenterId: subjectId });
    expect((await ledger(order.id)).labour).toBe(90);

    // A rate that priced an order stays as it was, like one in the project
    // ledger; the one for later can still change.
    const { updateRate, deleteRate } = await import(
      "../../apps/api/src/costing/rates"
    );
    const change = (id = "") => ({
      workspaceId: s.workspaceId,
      userId: s.user.id,
      id,
    });
    await expect(
      updateRate({ ...change(used?.id), rateMinor: 1 }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      updateRate({ ...change(used?.id), validTo: "2026-05-31" }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(deleteRate(change(used?.id))).rejects.toMatchObject({
      status: 409,
    });
    await updateRate({ ...change(unused?.id), rateMinor: 1 });
    await deleteRate(change(unused?.id));
  });

  it("never mixes currencies: time stays without a cost and says so", async () => {
    const s = await scene();
    await db
      .insert(costingSettingsTable)
      .values({ workspaceId: s.workspaceId, currency: "EUR" });
    const order = await s.order();
    await s.work(order.cut.id, "08:00", "09:00");
    await s.stock(s.materialId, "50");
    await issue(s, order, "2");
    expect(await ledger(order.id)).toEqual({ material: 10 });
    expect(await s.cost(order.id)).toMatchObject({
      currency: "USD",
      timePricing: "other_currency",
      ratesCurrency: "EUR",
      unpriced: { seconds: 3600 },
      estimate: { incomplete: true, labour: "0" },
    });
    // The company moves to EUR: this order stays in the currency it has.
    await db
      .insert(workspaceCompanyProfileTable)
      .values({ workspaceId: s.workspaceId, currency: "EUR" });
    expect((await s.cost(order.id)).currency).toBe("USD");
    const later = await s.order();
    await s.work(later.cut.id, "08:00", "09:00");
    expect(await s.cost(later.id)).toMatchObject({
      currency: "EUR",
      timePricing: "on",
      totals: { labour: "60" },
    });
  });

  it("prices time through the exchange rate of its day, keeps that rate, and refuses what it must", async () => {
    const s = await scene();
    const member = await addWorkspaceMember(s.workspaceId, "member");
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    await db
      .insert(costingSettingsTable)
      .values({ workspaceId: s.workspaceId, currency: "EUR" });
    const rates = `/costing/workspace/${s.workspaceId}/exchange-rates`;
    // Only rate managers add; only cost readers read.
    expect(
      (
        await s.request(member, "POST", rates, {
          currency: "EUR",
          rate: "1.1",
          validFrom: "2026-01-01",
        })
      ).status,
    ).toBe(403);
    expect((await s.request(viewer, "GET", rates)).status).toBe(403);
    expect((await s.request(member, "GET", rates)).status).toBe(403);
    // The company currency is always 1; nonsense is refused.
    for (const body of [
      { currency: "USD", rate: "2", validFrom: "2026-01-01" },
      { currency: "EUR", rate: "0", validFrom: "2026-01-01" },
      { currency: "EUR", rate: "-1", validFrom: "2026-01-01" },
      { currency: "EU1", rate: "1", validFrom: "2026-01-01" },
    ]) {
      expect((await s.request(s.user, "POST", rates, body)).status).toBe(422);
    }
    const list = await s.ok(s.user, "POST", rates, {
      currency: "EUR",
      rate: "1.1",
      validFrom: "2026-01-01",
    });
    expect(list).toMatchObject({
      companyCurrency: "USD",
      rates: [{ currency: "EUR", validFrom: "2026-01-01" }],
    });
    expect(
      (
        await s.request(s.user, "POST", rates, {
          currency: "EUR",
          rate: "1.2",
          validFrom: "2026-01-01",
        })
      ).status,
    ).toBe(409);

    const order = await s.order();
    await s.work(order.cut.id, "08:00", "09:00");
    // 60 EUR an hour of labour and 12 of overhead, at 1.1 USD each.
    expect(await ledger(order.id)).toEqual({ labour: 66, overhead: 13.2 });
    const rows = await db
      .select()
      .from(workOrderCostTable)
      .where(eq(workOrderCostTable.workOrderId, order.id));
    expect(rows.every((row) => Number(row.exchangeRate) === 1.1)).toBe(true);
    expect(await s.cost(order.id)).toMatchObject({
      currency: "USD",
      timePricing: "on",
    });

    // A later rate prices later days only; what was written stays.
    await s.ok(s.user, "POST", rates, {
      currency: "EUR",
      rate: "1.5",
      validFrom: "2026-06-02",
    });
    const repriced = await s.ok(s.user, "POST", s.path(order.id, "cost/price"));
    expect(repriced).toBeTruthy();
    expect(await ledger(order.id)).toEqual({ labour: 66, overhead: 13.2 });

    // Costing reads the order's ledger in its own currency: back by
    // the rate each row kept, so 60 + 12 EUR, and no second labour row.
    const summary = await s.ok(
      s.user,
      "GET",
      `/costing/project/${s.project.id}/summary`,
    );
    expect(summary).toMatchObject({
      currency: "EUR",
      productionMinor: 7200,
      totalMinor: 7200,
    });

    // Removing a rate changes nothing written.
    const id = (await s.ok(s.user, "GET", rates)).rates[0].id;
    expect((await s.request(member, "DELETE", `${rates}/${id}`)).status).toBe(
      403,
    );
    await s.ok(s.user, "DELETE", `${rates}/${id}`);
    expect((await s.request(s.user, "DELETE", `${rates}/${id}`)).status).toBe(
      404,
    );
    expect(await ledger(order.id)).toEqual({ labour: 66, overhead: 13.2 });
  });

  it("prices operation time once, in the order's ledger, and Costing reads it", async () => {
    const s = await scene();
    const order = await s.order();
    const entryId = await s.work(order.cut.id, "08:00", "09:00", {
      workKind: "setup",
    });
    // Costing's own pricing, as a stopped timer or an edit runs it.
    await db.transaction((tx) => syncTimeEntryCost(tx, entryId, s.user.id));
    expect(
      await db
        .select()
        .from(costEntryTable)
        .where(eq(costEntryTable.sourceId, entryId)),
    ).toEqual([]);
    expect(await ledger(order.id)).toEqual({ labour: 60, overhead: 12 });
    const summary = await s.ok(
      s.user,
      "GET",
      `/costing/project/${s.project.id}/summary`,
    );
    expect(summary).toMatchObject({
      currency: "USD",
      productionMinor: 7200,
      totalMinor: 7200,
      // Nothing waits for a price: the order's ledger priced it.
      unpricedSeconds: 0,
    });
    const task = await s.ok(
      s.user,
      "GET",
      `/costing/task/${await taskOf(order.cut.id)}/summary`,
    );
    expect(task).toMatchObject({ productionMinor: 7200, totalMinor: 7200 });
    const projects = await s.ok(
      s.user,
      "GET",
      `/costing/workspace/${s.workspaceId}/projects`,
    );
    expect(
      projects.projects.find(
        (row: { projectId: string }) => row.projectId === s.project.id,
      ),
    ).toMatchObject({ actualMinor: 7200 });
    // A member never sees it.
    const member = await addWorkspaceMember(s.workspaceId, "member");
    expect(
      (
        await s.request(
          member,
          "GET",
          `/costing/project/${s.project.id}/summary`,
        )
      ).status,
    ).toBe(403);

    // An existing install may still hold the row Costing posted for this
    // time before the rule: then that row alone counts, never both.
    const [legacy] = await db
      .insert(costEntryTable)
      .values({
        workspaceId: s.workspaceId,
        projectId: s.project.id,
        taskId: await taskOf(order.cut.id),
        kind: "labour",
        sourceType: "time_entry",
        sourceId: entryId,
        entryDate: "2026-03-02",
        seconds: 3600,
        amountMinor: 5000,
      })
      .returning({ id: costEntryTable.id });
    await db.insert(timeEntryCostTable).values({
      timeEntryId: entryId,
      workspaceId: s.workspaceId,
      entryDate: "2026-03-02",
      costEntryId: legacy.id,
    });
    expect(
      await s.ok(s.user, "GET", `/costing/project/${s.project.id}/summary`),
    ).toMatchObject({ productionMinor: 0, totalMinor: 5000 });
    // Touching the entry takes the old row back; the order's ledger counts.
    await db.transaction((tx) => syncTimeEntryCost(tx, entryId, s.user.id));
    expect(
      await s.ok(s.user, "GET", `/costing/project/${s.project.id}/summary`),
    ).toMatchObject({ productionMinor: 7200, totalMinor: 7200 });
  });

  it("prices later what had no rate or cost at the time", async () => {
    const s = await scene({ apps: ["inventory"] });
    await db
      .delete(itemCostTable)
      .where(eq(itemCostTable.itemId, s.materialId));
    await s.stock(s.materialId, "50");
    const order = await s.order();
    await s.work(order.cut.id, "08:00", "09:00");
    await issue(s, order, "4");
    await issue(s, order, "1", "return");
    expect(await s.cost(order.id)).toMatchObject({
      timePricing: "costing_off",
      totals: { charged: "0" },
      unitCost: null,
      unpriced: { seconds: 3600, items: [{ number: "STEEL" }] },
    });
    await db.insert(workspaceAppTable).values({
      workspaceId: s.workspaceId,
      appKey: "costing",
      enabled: true,
      enabledBy: s.user.id,
    });
    await s.price(s.materialId, "5");
    const price = s.path(order.id, "cost/price");
    expect(await s.ok(s.user, "POST", price)).toMatchObject({
      totals: { labour: "60", overhead: "12", material: "15" },
      unpriced: { seconds: 0, items: [] },
    });
    await s.ok(s.user, "POST", price);
    expect((await ledger(order.id)).material).toBe(15);
  });

  it("tells what was used even where it has no cost yet", async () => {
    const s = await scene();
    await db
      .delete(itemCostTable)
      .where(eq(itemCostTable.itemId, s.materialId));
    await s.stock(s.materialId, "50");
    const order = await s.order();
    await issue(s, order, "4");
    await issue(s, order, "1", "return");
    const material = async () => (await s.cost(order.id)).materials;
    expect(await material()).toMatchObject([
      { number: "STEEL", quantity: "3", unpricedQuantity: "3", amount: "0" },
    ]);
    // What is issued from now on has a cost; the first three still don't.
    await s.price(s.materialId, "5");
    await issue(s, order, "2");
    expect(await material()).toMatchObject([
      { quantity: "5", unpricedQuantity: "3", amount: "10" },
    ]);
    // The production record counts the stock papers, not the costs.
    await s.finish(order.id, "10");
    await s.ok(s.user, "POST", s.path(order.id, "records"), {});
    const record = await s.ok(s.user, "GET", s.path(order.id, "records/1"));
    expect(record.facts.materials).toMatchObject([
      { itemId: s.materialId, quantity: "5" },
    ]);
    await s.ok(s.user, "POST", s.path(order.id, "cost/price"));
    expect(await material()).toMatchObject([
      { quantity: "5", unpricedQuantity: "0", amount: "25" },
    ]);
  });
});

describe("estimate, output and what is left", () => {
  it("freezes the estimate at release and compares it with what happened", async () => {
    const s = await scene();
    const order = await s.order();
    // Cut 5 min of setup, Weld 2 min for each of 10.
    const { estimate } = await s.cost(order.id);
    expect(estimate).toMatchObject({
      quantity: "10",
      labour: "25",
      incomplete: false,
    });
    expect(Number(estimate.material)).toBeGreaterThan(100);
    await s.price(s.materialId, "50");
    expect((await s.cost(order.id)).estimate).toEqual(estimate);
    await s.stock(s.materialId, "50");
    await s.price(s.materialId, "6");
    await issue(s, order, "20");
    const summary = await s.cost(order.id);
    expect(summary.materials).toEqual([
      expect.objectContaining({
        number: "STEEL",
        plannedAmount: estimate.material,
        quantity: "20",
        amount: "120",
      }),
    ]);
    expect(summary.operations[1]).toMatchObject({
      name: "Weld",
      plannedMinutes: "20",
    });
  });

  it("moves cost to stock, averages the item and takes a void back", async () => {
    const s = await scene();
    const order = await s.order();
    await s.stock(s.materialId, "50");
    await issue(s, order, "20");
    expect(await ledger(order.id)).toEqual({ material: 100 });
    await s.stock(s.itemId, "4");
    await s.price(s.itemId, "20");

    await s.finish(order.id, "4", false);
    const receive = s.path(order.id, "output/receive");
    await s.ok(s.user, "POST", receive, { quantity: "4" });
    expect(await ledger(order.id)).toEqual({ material: 100, output: -40 });
    // 4 on hand at 20 and 4 more at 10.
    expect(await itemCost(s.itemId)).toEqual({
      unitCost: 15,
      source: "production",
    });
    const item = await s.ok(s.user, "GET", `/items/item/${s.itemId}/cost`);
    expect(item.cost).toMatchObject({
      source: "production",
      order: null,
      workOrder: { id: order.id },
    });

    const output = await s.ok(s.user, "GET", s.path(order.id, "output"));
    const documentId = output.documents[0]?.id;
    await s.ok(s.user, "POST", `${s.documents}/${documentId}/void`, {
      reason: "typed wrong",
    });
    expect(await ledger(order.id)).toEqual({ material: 100 });
    expect((await itemCost(s.itemId))?.unitCost).toBe(20);

    // A cost someone locked stays; the order still gives its share away.
    await s.price(s.itemId, "99", true);
    await s.ok(s.user, "POST", receive, { quantity: "4" });
    expect(await ledger(order.id)).toEqual({ material: 100, output: -40 });
    expect((await itemCost(s.itemId))?.unitCost).toBe(99);
  });

  it("gives a return back at what was charged", async () => {
    const s = await scene();
    const order = await s.order();
    await s.stock(s.materialId, "50");
    await issue(s, order, "10");
    await s.price(s.materialId, "8");
    await issue(s, order, "10");
    expect(await ledger(order.id)).toEqual({ material: 130 });
    await issue(s, order, "5", "return");
    expect(await ledger(order.id)).toEqual({ material: 97.5 });
    await issue(s, order, "15", "return");
    expect(await ledger(order.id)).toEqual({});
  });

  it("writes the rest as variance at close, and settles what comes later", async () => {
    const s = await scene();
    const order = await s.order();
    await s.stock(s.materialId, "50");
    await issue(s, order, "20");
    const entry = await s.work(order.cut.id, "08:00", "09:00");
    await s.finish(order.id, "10");
    await s.ok(s.user, "POST", s.path(order.id, "output/receive"), {
      quantity: "10",
    });
    const held = async () =>
      (await s.ok(s.user, "GET", `/production/${s.workspaceId}/dashboard`))
        .costs.inProgress;
    // All of it went to stock: the open order holds nothing.
    expect(await held()).toEqual([]);
    await s.work(order.weld.id, "09:00", "10:00");
    expect(await held()).toEqual([
      { currency: "USD", amount: "72", orders: 1 },
    ]);
    expect((await s.cost(order.id)).totals.inProgress).toBe("72");
    await s.close(order.id);
    expect((await s.cost(order.id)).totals).toMatchObject({
      charged: "244",
      received: "172",
      variance: "72",
      inProgress: "0",
    });
    // Time corrected after the close moves the variance, never the stock.
    await db
      .update(timeEntryTable)
      .set({ endTime: at("10:00"), duration: 7200 })
      .where(eq(timeEntryTable.id, entry));
    await s.priceTime(entry);
    expect((await s.cost(order.id)).totals).toMatchObject({
      variance: "144",
      inProgress: "0",
    });
    const late = await s.request(
      s.user,
      "POST",
      s.path(order.id, "cost/entries"),
      { amount: "5", note: "late" },
    );
    expect(late.status).toBe(409);
  });

  it("writes cost off on cancel and warns without an amount", async () => {
    const s = await scene();
    const order = await s.order();
    await s.work(order.cut.id, "08:00", "09:00");
    const { problems } = await checkOrder(s.call(order.id), {
      action: "cancel",
    });
    const warning = problems.find((entry) => entry.code === "cost_written_off");
    expect(warning?.severity).toBe("warn");
    expect(warning?.message).not.toMatch(/\d/);
    await cancelOrder({
      ...s.call(order.id),
      reason: "Not needed",
      acknowledgedWarnings: problems.map((entry) => entry.code),
    });
    expect((await s.cost(order.id)).totals).toMatchObject({
      charged: "72",
      writtenOff: "72",
      inProgress: "0",
    });
  });
});

describe("costs added by hand", () => {
  it("adds, takes back, and refuses what can't be", async () => {
    const s = await scene();
    const order = await s.order();
    const entries = s.path(order.id, "cost/entries");
    for (const body of [
      { amount: "0", note: "x" },
      { amount: "abc", note: "x" },
      { amount: "1.23456", note: "x" },
      { amount: "1", note: " " },
      { amount: "1" },
      { amount: "1", note: "x", entryDate: "2026-02-30" },
    ]) {
      const answer = await s.request(s.user, "POST", entries, body);
      expect(answer.status, JSON.stringify(body)).toBe(400);
    }
    await db.insert(costingSettingsTable).values({
      workspaceId: s.workspaceId,
      currency: "USD",
      lockDate: "2026-03-31",
    });
    const locked = await s.request(s.user, "POST", entries, {
      amount: "1",
      note: "x",
      entryDate: "2026-03-31",
    });
    expect(locked.status).toBeGreaterThanOrEqual(400);
    expect(locked.status).toBeLessThan(500);

    const body = {
      amount: "40.5",
      note: "Plating",
      entryDate: "2026-04-01",
      idempotencyKey: "one-submission",
    };
    const [first, again] = await Promise.all([
      s.ok(s.user, "POST", entries, body),
      s.ok(s.user, "POST", entries, body),
    ]);
    expect(again.id).toBe(first.id);
    await s.ok(s.user, "POST", entries, { amount: "-10", note: "Scrap sold" });
    const summary = await s.cost(order.id);
    expect(summary.totals.other).toBe("30.5");
    expect(summary.manual).toHaveLength(2);
    expect(summary.manual[1]).toMatchObject({
      id: first.id,
      amount: "40.5",
      note: "Plating",
      entryDate: "2026-04-01",
    });

    const one = `${entries}/${first.id}`;
    await s.ok(s.user, "DELETE", one);
    expect((await s.cost(order.id)).manual).toHaveLength(1);
    expect((await s.request(s.user, "DELETE", one)).status).toBe(404);
    expect(await ledger(order.id)).toEqual({ other: -10 });
  });
});

describe("the production record", () => {
  async function finished(s: Scene) {
    const order = await s.order();
    await s.stock(s.materialId, "50");
    await issue(s, order, "20");
    await s.work(order.cut.id, "08:00", "09:00");
    await s.finish(order.id, "10");
    return order;
  }

  it("is saved, checked, corrected and compared", async () => {
    const s = await scene();
    const order = await s.order();
    const records = s.path(order.id, "records");
    const early = await s.request(s.user, "POST", records, {});
    expect(early.status).toBe(409);
    await s.finish(order.id, "10");
    const member = await addWorkspaceMember(s.workspaceId, "member");
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");

    expect((await s.request(viewer, "POST", records, {})).status).toBe(403);
    expect(await s.ok(member, "POST", records, {})).toEqual({ version: 1 });
    const same = await s.request(member, "POST", records, {});
    expect(same.status).toBe(409);

    for (const step of ["review", "confirm"]) {
      const asViewer = await s.request(viewer, "POST", `${records}/1/${step}`);
      expect(asViewer.status).toBe(403);
    }
    await s.ok(member, "POST", `${records}/1/review`);
    const again = await s.request(member, "POST", `${records}/1/review`);
    expect(again.status).toBe(409);
    const asMember = await s.request(member, "POST", `${records}/1/confirm`);
    expect(asMember.status).toBe(403);
    await s.ok(s.user, "POST", `${records}/1/confirm`);
    const unknown = await s.request(s.user, "POST", `${records}/7/confirm`);
    expect(unknown.status).toBe(404);

    // Work booked afterwards: the record no longer says what is true.
    await s.work(order.cut.id, "08:00", "09:00");
    const list = await s.ok(viewer, "GET", records);
    expect(list).toMatchObject({ canSave: true, changed: true });
    expect(list.changes).toEqual([
      expect.objectContaining({
        section: "time",
        field: "labourSeconds",
        before: null,
        after: "3600",
      }),
    ]);
    const unexplained = await s.request(s.user, "POST", records, {});
    expect(unexplained.status).toBe(400);
    await s.ok(s.user, "POST", records, { correctionReason: "Time missing" });
    const old = await s.request(s.user, "POST", `${records}/1/confirm`);
    expect(old.status).toBe(409);
    await s.ok(s.user, "POST", `${records}/2/confirm`);
    const { versions } = await s.ok(viewer, "GET", records);
    expect(versions).toMatchObject([
      { version: 2, status: "confirmed", correctionReason: "Time missing" },
      { version: 1, status: "superseded" },
    ]);
    const second = await s.ok(viewer, "GET", `${records}/2`);
    expect(second.changes).toHaveLength(1);
    expect(second.facts.operations[0].time).toHaveLength(1);
    const first = await s.ok(viewer, "GET", `${records}/1`);
    expect(first.facts.operations[0].time).toEqual([]);
    expect(first.changes).toEqual([]);
    expect((await s.request(viewer, "GET", `${records}/9`)).status).toBe(404);

    const history = await db
      .select({ action: recordEventTable.action })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, order.id));
    expect(history.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        "record_saved",
        "record_reviewed",
        "record_confirmed",
      ]),
    );
  });

  it("can't be confirmed once the order says something else", async () => {
    const s = await scene();
    const order = await finished(s);
    const records = s.path(order.id, "records");
    await s.ok(s.user, "POST", records, {});
    await s.work(order.weld.id, "10:00", "11:00");
    for (const step of ["review", "confirm"]) {
      const answer = await s.request(s.user, "POST", `${records}/1/${step}`);
      expect(answer.status).toBe(409);
    }
  });

  it("saves one version when several people save at once", async () => {
    const s = await scene();
    const order = await finished(s);
    const records = s.path(order.id, "records");
    const answers = await Promise.all(
      [1, 2, 3].map(() => s.request(s.user, "POST", records, {})),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([
      201, 409, 409,
    ]);
    expect((await s.ok(s.user, "GET", records)).versions).toHaveLength(1);
  });

  it("holds the order open until it is confirmed, by setting", async () => {
    const s = await scene();
    const order = await finished(s);
    await db
      .update(productionSettingsTable)
      .set({ requireRecordReview: true })
      .where(eq(productionSettingsTable.workspaceId, s.workspaceId));
    const codes = async () =>
      (await checkOrder(s.call(order.id), { action: "close" })).problems
        .map((entry) => entry.code)
        .filter((code) => code.startsWith("record_"));
    const records = s.path(order.id, "records");
    expect(await codes()).toEqual(["record_missing"]);
    await s.ok(s.user, "POST", records, {});
    expect(await codes()).toEqual(["record_not_confirmed"]);
    await s.ok(s.user, "POST", `${records}/1/confirm`);
    expect(await codes()).toEqual([]);
    await s.work(order.weld.id, "10:00", "11:00");
    expect(await codes()).toEqual(["record_out_of_date"]);
  });

  it("names no cost, on screen or on paper", async () => {
    const s = await scene();
    const order = await finished(s);
    await s.price(s.materialId, "1234.5");
    await s.ok(s.user, "POST", s.path(order.id, "cost/entries"), {
      amount: "8765.4321",
      note: "Secret supplier",
    });
    const records = s.path(order.id, "records");
    await s.ok(s.user, "POST", records, {});
    for (const path of [records, `${records}/1`]) {
      const { text } = await s.request(s.user, "GET", path);
      expect(withoutIds(text)).not.toMatch(
        /8765|1234\.5|Secret supplier|[cC]ost/,
      );
    }
    const pdf = await s.request(
      s.user,
      "GET",
      `${records}/1/pdf?locale=de-DE&paper=letter`,
    );
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.text.startsWith("%PDF")).toBe(true);
  });
});

describe("the dashboard", () => {
  it("counts orders, output per unit, scrap by reason and hours", async () => {
    const s = await scene();
    const board = `/production/${s.workspaceId}/dashboard`;
    await s.order("5", false);
    const late = await s.order();
    await db
      .update(workOrderTable)
      .set({ dueDate: "2026-01-05" })
      .where(eq(workOrderTable.id, late.id));
    const done = await s.order();
    await s.finish(done.id, "10");
    const [reason] = await db
      .insert(productionReasonTable)
      .values({ workspaceId: s.workspaceId, kind: "scrap", name: "Cracked" })
      .returning();
    const report = (
      operationId: string,
      kind: "good" | "scrap",
      quantity: string,
      more: Partial<typeof workOrderQuantityTable.$inferInsert> = {},
    ) =>
      db
        .insert(workOrderQuantityTable)
        .values({
          workspaceId: s.workspaceId,
          workOrderId: done.id,
          operationId,
          kind,
          quantity,
          recordedBy: s.user.id,
          ...more,
        })
        .returning();
    // Nothing comes after Paint, so its pieces are output; Cut's are not.
    await report(done.cut.id, "good", "10");
    await report(done.paint.id, "good", "8");
    const [wrong] = await report(done.paint.id, "good", "3");
    await report(done.paint.id, "good", "-3", { reversesId: wrong?.id });
    await report(done.cut.id, "scrap", "2", { reasonId: reason?.id });
    await report(done.cut.id, "scrap", "1");
    const now = new Date();
    await s.work(done.cut.id, "08:00", "09:00", {
      startTime: new Date(now.getTime() - 3_600_000),
      endTime: now,
    });

    const data = await s.ok(s.user, "GET", board);
    expect(data.counts).toMatchObject({
      draft: 1,
      open: 1,
      late: 1,
      toClose: 1,
      running: 0,
    });
    expect(data.lateOrders).toEqual([
      expect.objectContaining({ id: late.id, dueDate: "2026-01-05" }),
    ]);
    expect(data.buckets).toHaveLength(30);
    expect(data.finished).toEqual([{ bucket: data.today, onTime: 1, late: 0 }]);
    expect(data.units).toEqual(["EA"]);
    expect(data.output).toEqual([
      { bucket: data.today, unit: "EA", quantity: "8" },
    ]);
    expect(data.scrapByReason).toEqual([
      expect.objectContaining({ reason: "Cracked", quantity: "2" }),
      expect.objectContaining({ reason: null, quantity: "1" }),
    ]);
    expect(data.hoursByWorkCenter).toEqual([
      expect.objectContaining({ name: null, labourSeconds: 3600 }),
    ]);
    const quarter = await s.ok(s.user, "GET", `${board}?days=90`);
    expect(quarter.bucketUnit).toBe("week");
    expect(quarter.buckets).toContain(quarter.output[0].bucket);
    const wrongDays = await s.request(s.user, "GET", `${board}?days=0`);
    expect(wrongDays.status).toBe(400);
  });

  it("lists and exports what is still in open orders", async () => {
    const s = await scene();
    const small = await s.order();
    const big = await s.order();
    const closed = await s.order();
    await s.work(small.cut.id, "08:00", "09:00");
    await s.work(big.cut.id, "08:00", "11:00");
    await s.work(closed.cut.id, "08:00", "11:00");
    await cancelOrder({
      ...s.call(closed.id),
      reason: "Not needed",
      acknowledgedWarnings: ["cost_written_off"],
    });
    const list = `/production/${s.workspaceId}/dashboard/work-in-progress`;
    const { orders, more } = await s.ok(s.user, "GET", `${list}?limit=1`);
    expect(more).toBe(true);
    expect(orders).toEqual([
      expect.objectContaining({
        id: big.id,
        labour: "180",
        overhead: "36",
        movedToStock: "0",
        inProgress: "216",
      }),
    ]);
    const rest = await s.ok(s.user, "GET", `${list}?limit=1&offset=1`);
    expect(rest).toMatchObject({ more: false, orders: [{ id: small.id }] });

    const csv = await s.request(s.user, "GET", `${list}/export`);
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const lines = csv.text.trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("216");
  });
});
