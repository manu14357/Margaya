import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  costRateTable,
  customerTable,
  itemConfigurationTable,
  itemConfigurationUseTable,
  itemCostTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  priceListItemTable,
  priceListTable,
  processTable,
  recordEventTable,
  salesQuoteBreakTable,
  supplierProcessTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { subscribeToEvent } from "../../apps/api/src/events";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import type { Json, User } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// Pricing rules and the quote cost roll-up end to end through the HTTP API
//: who may see and change rules, what they do to new quote
// and order lines, and the cost of a draft at each quantity.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const s = await sellingScene({ apps: ["items", "sales"] });
  const { workspaceId } = s;
  const admin = await addWorkspaceMember(workspaceId, "admin");
  const member = await addWorkspaceMember(workspaceId, "member");
  const customerId = await s.customer("Northwind", {
    taxPercent: "0",
    type: "Distributor",
  });
  const boltId = await s.item("BOLT");
  const [list] = await db
    .insert(priceListTable)
    .values({ workspaceId, name: "Standard", currency: "USD", isDefault: true })
    .returning();
  await db.insert(priceListItemTable).values({
    workspaceId,
    priceListId: list?.id ?? "",
    itemId: boltId,
    minQuantity: "1",
    unitPrice: "2",
  });
  const rules = `/finance/workspace/${workspaceId}/pricing-rules`;
  const quotes = `/sales/${workspaceId}/quotes`;
  const rule = (body: Json = {}, as: User = admin) =>
    s.request(as, "POST", rules, {
      name: "Distributor rule",
      kind: "discount",
      discountPercent: "8",
      customerType: "distributor",
      ...body,
    });
  const quote = async (breaks: Json[], body: Json = {}) => {
    const { id } = await s.ok(s.owner, "POST", quotes, {
      customerId,
      lines: [{ itemId: boltId, breaks, ...body }],
    });
    return s.ok(s.owner, "GET", `${quotes}/${id}`) as Promise<Json>;
  };
  const read = (id: string, as: User = s.owner) =>
    s.ok(as, "GET", `${quotes}/${id}`) as Promise<Json>;
  const rollUp = (id: string, body: Json = {}, as: User = admin) =>
    s.request(
      as,
      "POST",
      `/finance/workspace/${workspaceId}/quotes/${id}/cost-rollup`,
      body,
    );
  return {
    ...s,
    admin,
    member,
    customerId,
    boltId,
    rules,
    quotes,
    rule,
    quote,
    read,
    rollUp,
  };
}

/**
 * PLATE is made: 2 bolts at 1.20, cutting (60 minutes to set up, 6 a piece,
 * at 30.00 an hour) and plating outside (1.50 a piece, at least 100.00).
 */
async function madePlate(s: Awaited<ReturnType<typeof scene>>) {
  const { workspaceId, owner } = s;
  const plateId = await s.item("PLATE");
  const [bolt] = await db
    .select({ unitId: itemTable.unitId })
    .from(itemTable)
    .where(eq(itemTable.id, s.boltId));
  await db.insert(itemCostTable).values({
    itemId: s.boltId,
    workspaceId,
    unitCost: "1.2",
    currency: "USD",
    source: "manual",
  });
  const [method] = await db
    .insert(itemMethodTable)
    .values({
      workspaceId,
      itemId: plateId,
      version: 1,
      status: "active",
      createdBy: owner.id,
    })
    .returning();
  const methodId = method?.id ?? "";
  await db.insert(itemMethodLineTable).values({
    workspaceId,
    methodId,
    parentItemId: plateId,
    componentItemId: s.boltId,
    quantity: "2",
    lineType: "bought",
    unitId: bolt?.unitId ?? "",
  });
  const [plating] = await db
    .insert(processTable)
    .values({ workspaceId, name: "Plating", type: "outside" })
    .returning();
  await db.insert(supplierProcessTable).values({
    workspaceId,
    supplierId: await s.supplier("Coater"),
    processId: plating?.id ?? "",
    unitPrice: "1.5",
    minimumPrice: "100",
    currency: "USD",
  });
  await db.insert(itemMethodOperationTable).values([
    {
      workspaceId,
      methodId,
      position: 1,
      name: "Cut",
      setupMinutes: "60",
      runMinutes: "6",
    },
    {
      workspaceId,
      methodId,
      position: 2,
      name: "Plate",
      processId: plating?.id ?? "",
    },
  ]);
  await db.insert(costRateTable).values({
    workspaceId,
    kind: "labour",
    subjectType: "default",
    rateMinor: 3000,
    validFrom: "2000-01-01",
  });
  return plateId;
}

describe("managing pricing rules", () => {
  it("admins add, change, turn off and delete; the audit names no price", async () => {
    const s = await scene();
    const events: Json[] = [];
    for (const name of ["created", "updated", "deleted"]) {
      await subscribeToEvent<Json>(`pricing_rule.${name}`, async (data) => {
        if (data.workspaceId === s.workspaceId) events.push(data);
      });
    }
    const made = await s.rule();
    expect(made.status, made.text).toBe(200);
    expect(made.json).toMatchObject({
      name: "Distributor rule",
      active: true,
      customerType: "distributor",
      kind: "discount",
      unitPrice: null,
    });
    const path = `${s.rules}/${made.json.id}`;
    // Another kind drops the old kind's number.
    const priced = await s.request(s.admin, "PATCH", path, {
      kind: "price",
      unitPrice: "1.75",
      currency: "usd",
    });
    expect(priced.status, priced.text).toBe(200);
    expect(priced.json).toMatchObject({
      currency: "USD",
      discountPercent: null,
    });
    expect(Number(priced.json.unitPrice)).toBe(1.75);
    const off = await s.request(s.admin, "PATCH", path, { active: false });
    expect(off.json.active).toBe(false);
    expect(await s.ok(s.admin, "GET", s.rules)).toHaveLength(1);
    expect((await s.request(s.admin, "DELETE", path)).status).toBe(200);
    expect(await s.ok(s.admin, "GET", s.rules)).toEqual([]);
    expect(
      (await s.request(s.admin, "PATCH", path, { name: "X" })).status,
    ).toBe(404);

    await vi.waitFor(async () => {
      const audits = await db
        .select({
          action: auditLogTable.action,
          label: auditLogTable.targetLabel,
          metadata: auditLogTable.metadata,
        })
        .from(auditLogTable)
        .where(eq(auditLogTable.workspaceId, s.workspaceId));
      const ours = audits.filter((row) =>
        row.action.startsWith("pricing_rule."),
      );
      expect(ours.map((row) => row.action).sort()).toEqual([
        "pricing_rule.created",
        "pricing_rule.deleted",
        "pricing_rule.updated",
        "pricing_rule.updated",
      ]);
      expect(ours.every((row) => row.label === "Distributor rule")).toBe(true);
      expect(withoutIds(JSON.stringify([ours, events]))).not.toMatch(
        /1\.75|"8"/,
      );
    });
  });

  it("refuses a rule that says too little, too much or names strangers", async () => {
    const s = await scene();
    const other = await createWorkspaceMember({ role: "owner" });
    const [stranger] = await db
      .insert(customerTable)
      .values({
        workspaceId: other.workspace.id,
        number: "CU-1",
        name: "Elsewhere",
        currency: "USD",
      })
      .returning();
    for (const body of [
      { discountPercent: null },
      { discountPercent: "101" },
      { discountPercent: "-1" },
      { kind: "price", unitPrice: "1" },
      { customerId: s.customerId },
      { customerType: null, customerId: stranger?.id },
      { validFrom: "2027-02-01", validTo: "2027-01-01" },
      { name: " " },
    ]) {
      const res = await s.rule(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("keeps members out, and everyone while Sales is off", async () => {
    const s = await scene();
    const { json } = await s.rule();
    for (const [method, path, body] of [
      ["GET", s.rules, undefined],
      ["POST", s.rules, { name: "X", kind: "discount", discountPercent: "1" }],
      ["PATCH", `${s.rules}/${json.id}`, { active: false }],
      ["DELETE", `${s.rules}/${json.id}`, undefined],
    ] as const) {
      expect(
        (await s.request(s.member, method, path, body)).status,
        method,
      ).toBe(403);
    }
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.appKey, "sales"));
    const off = await s.request(s.admin, "GET", s.rules);
    expect(off.status).toBe(403);
    expect(off.text).toContain("APP_DISABLED");
  });

  it("doesn't reach a rule of another workspace", async () => {
    const s = await scene();
    const { json } = await s.rule();
    const other = await createWorkspaceMember({ role: "owner" });
    await db.insert(workspaceAppTable).values(
      ["items", "customers", "sales"].map((appKey) => ({
        workspaceId: other.workspace.id,
        appKey,
        enabled: true,
      })),
    );
    const theirs = `/finance/workspace/${other.workspace.id}/pricing-rules/${json.id}`;
    expect((await s.request(other.user, "DELETE", theirs)).status).toBe(404);
    expect((await s.request(other.user, "GET", s.rules)).status).toBe(403);
  });
});

describe("rules on sales lines", () => {
  it("price a new quote line, keep the trace, and leave typed prices", async () => {
    const s = await scene();
    const { json: made } = await s.rule();
    const quote = await s.quote([
      { quantity: "10" },
      { quantity: "100", unitPrice: "1.5" },
    ]);
    const [ruled, typed] = quote.lines[0].breaks;
    expect(Number(ruled.unitPrice)).toBe(1.84);
    expect(ruled.priceSource).toBe("Distributor rule");
    expect(JSON.parse(ruled.priceTrace)).toMatchObject({
      kind: "discount",
      rule: "Distributor rule",
      list: "Standard",
    });
    expect(Number(typed.unitPrice)).toBe(1.5);
    expect(typed).toMatchObject({ priceSource: "manual", priceTrace: null });

    // Changed, then deleted: the line keeps its price and its words.
    await s.request(s.admin, "PATCH", `${s.rules}/${made.id}`, {
      discountPercent: "50",
    });
    await s.request(s.admin, "DELETE", `${s.rules}/${made.id}`);
    const kept = (await s.read(quote.id)).lines[0].breaks[0];
    expect(kept).toMatchObject({
      unitPrice: ruled.unitPrice,
      priceTrace: ruled.priceTrace,
    });
  });

  it("price a new order line too", async () => {
    const s = await scene();
    await s.rule({
      kind: "price",
      unitPrice: "1.1",
      currency: "USD",
      minQuantity: "50",
    });
    const orders = `/sales/${s.workspaceId}/orders`;
    const { id } = await s.ok(s.owner, "POST", orders, {
      customerId: s.customerId,
      lines: [
        { itemId: s.boltId, quantity: "50" },
        { itemId: s.boltId, quantity: "49" },
      ],
    });
    const order: Json = await s.ok(s.owner, "GET", `${orders}/${id}`);
    const [big, small] = order.lines;
    expect(Number(big.unitPrice)).toBe(1.1);
    expect(JSON.parse(big.priceTrace)).toEqual({
      kind: "price",
      rule: "Distributor rule",
    });
    expect(Number(small.unitPrice)).toBe(2);
    expect(small.priceTrace).toBeNull();
  });
});

describe("quote cost roll-up", () => {
  it("costs each quantity from the method and prices it with a markup", async () => {
    const s = await scene();
    const plateId = await madePlate(s);
    const quote = await s.quote([{ quantity: "10" }, { quantity: "100" }], {
      itemId: plateId,
    });
    const res = await s.rollUp(quote.id, { markupPercent: "50" });
    expect(res.status, res.text).toBe(200);
    expect(res.json).toEqual({
      updated: 2,
      missingCosts: [],
      missingRates: [],
    });

    const [ten, hundred] = (await s.read(quote.id)).lines[0].breaks;
    const numbers = (entry: Json) => ({
      material: Number(entry.costBreakdown.material),
      operations: Number(entry.costBreakdown.operations),
      outside: Number(entry.costBreakdown.outside),
      unitCost: Number(entry.unitCost),
      unitPrice: Number(entry.unitPrice),
    });
    // 10: one hour of setup is 3.00 a piece, plating's minimum 10.00.
    expect(numbers(ten)).toEqual({
      material: 2.4,
      operations: 6,
      outside: 10,
      unitCost: 18.4,
      unitPrice: 27.6,
    });
    expect(numbers(hundred)).toEqual({
      material: 2.4,
      operations: 3.3,
      outside: 1.5,
      unitCost: 7.2,
      unitPrice: 10.8,
    });
    expect(ten.priceSource).toBe("markup");
    expect(Number(ten.markupPercent)).toBe(50);
    expect(Number(ten.marginPercent)).toBeCloseTo(33.3, 0);

    // A later roll-up without a markup keeps it, at the new cost.
    await db
      .update(itemCostTable)
      .set({ unitCost: "2.2" })
      .where(eq(itemCostTable.itemId, s.boltId));
    await s.rollUp(quote.id, { lineId: quote.lines[0].id });
    const [again] = (await s.read(quote.id)).lines[0].breaks;
    expect(Number(again.unitCost)).toBe(20.4);
    expect(Number(again.unitPrice)).toBe(30.6);

    // Saving the line without a price keeps the price made from the cost.
    const line = `${s.quotes}/${quote.id}/lines/${quote.lines[0].id}`;
    await s.ok(s.owner, "PATCH", line, {
      breaks: [{ id: again.id, quantity: "10", leadTimeDays: 5 }],
    });
    const [saved] = (await s.read(quote.id)).lines[0].breaks;
    expect(Number(saved.unitPrice)).toBe(30.6);
    expect(Number(saved.unitCost)).toBe(20.4);
    // A cost typed on the line replaces the rolled one.
    await s.ok(s.owner, "PATCH", line, { unitCost: "9" });
    const [typed] = (await s.read(quote.id)).lines[0].breaks;
    expect(typed.unitCost).toBeNull();

    const history = await db
      .select({
        action: recordEventTable.action,
        changes: recordEventTable.changes,
      })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, quote.id));
    const rolled = history.filter((row) => row.action === "cost_rolled_up");
    expect(rolled).toHaveLength(2);
    expect(withoutIds(JSON.stringify(rolled))).not.toMatch(/18\.4|27\.6|"50"/);
  });

  it("marks up material, operations and outside work each on its own", async () => {
    const s = await scene();
    const plateId = await madePlate(s);
    const quote = await s.quote([{ quantity: "10" }, { quantity: "100" }], {
      itemId: plateId,
    });
    const markups = { material: "50", operations: "100", outside: "10" };
    const res = await s.rollUp(quote.id, { markups });
    expect(res.status, res.text).toBe(200);
    const [ten, hundred] = (await s.read(quote.id)).lines[0].breaks;
    // 2.40 + 50%, 6.00 + 100%, 10.00 + 10%.
    expect(Number(ten.unitPrice)).toBe(26.6);
    expect(Number(ten.markupPercent)).toBeCloseTo(44.565, 3);
    expect(ten.markups).toEqual({
      material: "50",
      operations: "100",
      outside: "10",
    });
    expect(ten.priceSource).toBe("markup");
    expect(Number(hundred.unitPrice)).toBe(11.85);

    // A new cost follows with the markups each part had.
    await db
      .update(itemCostTable)
      .set({ unitCost: "2.2" })
      .where(eq(itemCostTable.itemId, s.boltId));
    await s.rollUp(quote.id);
    const [again] = (await s.read(quote.id)).lines[0].breaks;
    expect(Number(again.unitPrice)).toBe(29.6);
    expect(again.markups).toEqual(ten.markups);

    // One markup again: the parts share it.
    await s.rollUp(quote.id, { markupPercent: "50" });
    const [one] = (await s.read(quote.id)).lines[0].breaks;
    expect(one.markups).toBeNull();
    expect(Number(one.markupPercent)).toBe(50);

    expect(
      (await s.rollUp(quote.id, { markupPercent: "10", markups })).status,
    ).toBe(400);
    expect(
      (
        await s.rollUp(quote.id, {
          markups: { ...markups, outside: "-5" },
        })
      ).status,
    ).toBe(400);
    expect((await s.rollUp(quote.id, { markups }, s.member)).status).toBe(403);
    const seen = await s.read(quote.id, s.member);
    expect(seen.lines[0].breaks[0].markups).toBeNull();

    const history = await db
      .select({ changes: recordEventTable.changes })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, quote.id));
    expect(withoutIds(JSON.stringify(history))).not.toMatch(/26\.6|44\.56/);
  });

  it("costs a configured line by its own answers", async () => {
    const s = await scene();
    const plateId = await madePlate(s);
    const quote = await s.quote([{ quantity: "100" }], { itemId: plateId });
    const [method] = await db
      .select()
      .from(itemMethodTable)
      .where(eq(itemMethodTable.itemId, plateId));
    const [cut] = await db
      .select()
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.name, "Cut"));
    // Three bolts, cut in half the time and not plated.
    const [configuration] = await db
      .insert(itemConfigurationTable)
      .values({
        workspaceId: s.workspaceId,
        itemId: plateId,
        methodId: method?.id,
        methodVersion: 1,
        familyRevision: 1,
        answersHash: "plain",
        answers: { plated: false },
        summary: "Not plated",
        currency: "USD",
        materials: [
          {
            itemId: s.boltId,
            quantityPer: "3",
            scrapPercent: "0",
            consume: "manual",
            methodOperationId: null,
            note: null,
          },
        ],
        routing: [
          {
            methodOperationId: cut?.id ?? "",
            name: "Cut",
            setupMinutes: "0",
            runMinutes: "3",
          },
        ],
      })
      .returning();
    await db.insert(itemConfigurationUseTable).values({
      workspaceId: s.workspaceId,
      recordType: "sales_quote_line",
      recordId: quote.lines[0].id,
      configurationId: configuration?.id ?? "",
    });
    expect((await s.rollUp(quote.id)).json.updated).toBe(1);
    const [entry] = (await s.read(quote.id)).lines[0].breaks;
    expect(Number(entry.costBreakdown.material)).toBe(3.6);
    expect(Number(entry.costBreakdown.operations)).toBe(1.5);
    expect(Number(entry.costBreakdown.outside)).toBe(0);
    expect(Number(entry.unitCost)).toBe(5.1);

    // Without its method nobody knows the cost: it says so, and the line
    // keeps what it had.
    await db
      .update(itemConfigurationTable)
      .set({ methodId: null })
      .where(eq(itemConfigurationTable.id, configuration?.id ?? ""));
    const without = await s.rollUp(quote.id);
    expect(without.json).toMatchObject({ updated: 0 });
    expect(without.json.missingCosts).toHaveLength(1);
    const [kept] = (await s.read(quote.id)).lines[0].breaks;
    expect(Number(kept.unitCost)).toBe(5.1);
  });

  it("leaves prices alone without a markup and says what has no cost", async () => {
    const s = await scene();
    const quote = await s.quote([{ quantity: "10" }]);
    const res = await s.rollUp(quote.id);
    expect(res.json.updated).toBe(0);
    expect(res.json.missingCosts).toHaveLength(1);
    await db.insert(itemCostTable).values({
      itemId: s.boltId,
      workspaceId: s.workspaceId,
      unitCost: "1.2",
      currency: "USD",
      source: "manual",
    });
    expect((await s.rollUp(quote.id)).json.updated).toBe(1);
    const [entry] = (await s.read(quote.id)).lines[0].breaks;
    expect(Number(entry.unitCost)).toBe(1.2);
    expect(Number(entry.unitPrice)).toBe(2);
    expect(entry.priceSource).toBe("Standard");
  });

  it("forgets rolled costs when the quote's currency changes", async () => {
    const s = await scene();
    await madePlate(s);
    const quote = await s.quote([{ quantity: "10" }]);
    await s.rollUp(quote.id);
    await s.request(s.owner, "PATCH", `${s.quotes}/${quote.id}`, {
      currency: "EUR",
    });
    const rows = await db
      .select({
        unitCost: salesQuoteBreakTable.unitCost,
        costBreakdown: salesQuoteBreakTable.costBreakdown,
      })
      .from(salesQuoteBreakTable)
      .where(inArray(salesQuoteBreakTable.lineId, [quote.lines[0].id]));
    expect(rows).toEqual([{ unitCost: null, costBreakdown: null }]);
    // No exchange rate yet: it says so instead of guessing.
    expect((await s.rollUp(quote.id)).status).toBe(422);
  });

  it("hides costs from members and refuses their roll-up", async () => {
    const s = await scene();
    const plateId = await madePlate(s);
    const quote = await s.quote([{ quantity: "10" }], { itemId: plateId });
    await s.rollUp(quote.id, { markupPercent: "50" });
    expect((await s.rollUp(quote.id, {}, s.member)).status).toBe(403);
    const seen = await s.read(quote.id, s.member);
    expect(seen.costsHidden).toBe(true);
    expect(seen.lines[0].breaks[0]).toMatchObject({
      unitCost: null,
      costBreakdown: null,
      markupPercent: null,
      marginPercent: null,
    });
    expect((await s.rollUp(quote.id, { markupPercent: "-1" })).status).toBe(
      400,
    );
    expect((await s.rollUp(quote.id, { lineId: "nope" })).status).toBe(404);
    await s.ok(s.owner, "POST", `${s.quotes}/${quote.id}/send`, {
      link: false,
      idempotencyKey: "roll-up-sent",
    });
    expect((await s.rollUp(quote.id)).status).toBe(409);
  });
});
