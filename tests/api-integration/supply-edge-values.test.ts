import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryBalanceTable,
  inventoryLocationTable,
  inventoryReasonTable,
  itemTable,
  projectBudgetTable,
  registerItemTable,
  salesOrderLineTable,
  siteTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";
import type { Json } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// Values at the edge of what a person can type into buying, stock, selling
// and planning: refused with a message, never a server error and never half
// a piece of something counted in whole pieces.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const s = await sellingScene({
    apps: [
      "items",
      "sales",
      "service",
      "purchasing",
      "inventory",
      "lots",
      "planning",
      "costing",
    ],
  });
  const { workspaceId, owner } = s;
  const itemId = await s.item("E-BOLT");
  await db
    .update(itemTable)
    .set({ tracking: "quantity" })
    .where(eq(itemTable.id, itemId));
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const [bin] = await db
    .insert(registerItemTable)
    .values({ workspaceId, kind: "location", name: "A-1", code: "A-1" })
    .returning();
  const binId = bin?.id ?? "";
  await db
    .insert(inventoryLocationTable)
    .values({ registerItemId: binId, workspaceId, siteId });
  const [reason] = await db
    .insert(inventoryReasonTable)
    .values({ workspaceId, kind: "adjust", name: "Found" })
    .returning();
  const stock = `/inventory/${workspaceId}`;
  const adjust = (mode: string, quantity: string) =>
    s.request(owner, "POST", `${stock}/adjustments`, {
      itemId,
      siteId,
      binId,
      mode,
      quantity,
      reasonId: reason?.id,
      acknowledgedWarnings: ["item_draft"],
    });
  const onHand = async () => {
    const rows = await db
      .select({ onHand: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.itemId, itemId));
    return rows.reduce((sum, row) => sum + Number(row.onHand), 0);
  };
  return {
    ...s,
    itemId,
    siteId,
    binId,
    reasonId: reason?.id,
    stock,
    adjust,
    onHand,
  };
}

const WHOLE = "A quantity in EA has at most 0 decimal places";

describe("whole pieces", () => {
  it("never ships half a piece of an order", async () => {
    const s = await scene();
    expect((await s.adjust("add", "10")).status).toBe(201);
    const customerId = await s.customer("Acme");
    const order = await s.newOrder(
      customerId,
      [{ itemId: s.itemId, quantity: "5", unitPrice: "2" }],
      { siteId: s.siteId },
    );
    const ship = (quantity: string) =>
      s.request(
        s.owner,
        "POST",
        `/sales/${s.workspaceId}/orders/${order.id}/ship`,
        {
          siteId: s.siteId,
          lines: [{ lineId: order.lineIds[0], quantity, binId: s.binId }],
          acknowledgedWarnings: ["item_draft"],
        },
      );
    const half = await ship("1.5");
    expect([half.status, half.text]).toEqual([400, WHOLE]);
    expect(await s.onHand()).toBe(10);
    expect((await ship("2")).status).toBe(200);
    expect(await s.onHand()).toBe(8);
    const [line] = await db
      .select()
      .from(salesOrderLineTable)
      .where(eq(salesOrderLineTable.orderId, order.id));
    expect(Number(line?.shippedQuantity)).toBe(2);
  });

  it("never packs half a piece", async () => {
    const s = await scene();
    await s.adjust("add", "10");
    const unit = await s.ok(s.owner, "POST", `${s.stock}/units`, {
      kind: "box",
      siteId: s.siteId,
      binId: s.binId,
    });
    const pack = (quantity: string) =>
      s.request(s.owner, "POST", `${s.stock}/units/${unit.id}/contents`, {
        itemId: s.itemId,
        quantity,
      });
    const half = await pack("1.5");
    expect([half.status, half.text]).toEqual([400, WHOLE]);
    expect((await pack("4")).status).toBeLessThan(300);
    const { contents } = await s.ok(
      s.owner,
      "GET",
      `${s.stock}/units/${unit.id}`,
    );
    const out = await s.request(
      s.owner,
      "POST",
      `${s.stock}/units/${unit.id}/contents/${contents[0].id}/unpack`,
      { quantity: "0.5" },
    );
    expect([out.status, out.text]).toEqual([400, WHOLE]);
  });

  it("lets a set quantity put right half a piece on hand", async () => {
    const s = await scene();
    await s.adjust("add", "10");
    // Left over from before the unit counted whole pieces.
    await db
      .update(inventoryBalanceTable)
      .set({ onHand: "9.5" })
      .where(eq(inventoryBalanceTable.itemId, s.itemId));
    const half = await s.adjust("set", "9.5");
    expect([half.status, half.text]).toEqual([400, WHOLE]);
    const whole = await s.adjust("set", "9");
    expect(whole.status, whole.text).toBe(201);
    expect(await s.onHand()).toBe(9);
  });
});

describe("numbers and dates out of range", () => {
  it("names a quantity that is too large", async () => {
    const s = await scene();
    const huge = await s.adjust("add", "1000000000000");
    expect([huge.status, huge.text]).toEqual([400, "quantity: too large"]);
  });

  it.each([
    ["shippingCost", "-1"],
    ["shippingCost", "1e5"],
    ["taxAmount", "1,5"],
  ])("refuses an order's %s of %s", async (field, value) => {
    const s = await scene();
    const supplierId = await s.supplier("Acme");
    const res = await s.request(s.owner, "POST", `${s.p}/orders`, {
      supplierId,
      [field]: value,
      lines: [{ itemId: s.itemId, quantity: "1", unitPrice: "1" }],
    });
    expect([res.status, res.text]).toEqual([
      400,
      `${field}: a number, 0 or more`,
    ]);
  });

  it("refuses a total no document can hold", async () => {
    const s = await scene();
    const huge = { quantity: "1000000000", unitPrice: "1000000000" };
    const customerId = await s.customer("Acme");
    const supplierId = await s.supplier("Bolts");
    const order = await s.request(
      s.owner,
      "POST",
      `/sales/${s.workspaceId}/orders`,
      { customerId, lines: [{ itemId: s.itemId, ...huge }] },
    );
    expect([order.status, order.text]).toEqual([
      400,
      "The order's total is too large",
    ]);
    const quote = await s.request(
      s.owner,
      "POST",
      `/sales/${s.workspaceId}/quotes`,
      { customerId, lines: [{ itemId: s.itemId, breaks: [huge] }] },
    );
    expect([quote.status, quote.text]).toEqual([
      400,
      "The quote's total is too large",
    ]);
    const bill = await s.request(
      s.owner,
      "POST",
      `/finance/workspace/${s.workspaceId}/bills`,
      { supplierId, lines: [{ description: "Bolts", ...huge }] },
    );
    expect([bill.status, bill.text]).toEqual([
      400,
      "The bill's total is too large",
    ]);
  });

  it("refuses currencies and days that don't exist", async () => {
    const s = await scene();
    const supplierId = await s.supplier("Acme");
    const order = (body: Json) =>
      s.request(s.owner, "POST", `${s.p}/orders`, {
        supplierId,
        lines: [{ itemId: s.itemId, quantity: "1", unitPrice: "1" }],
        ...body,
      });
    expect((await order({ currency: "ZZZ" })).text).toBe(
      "currency: not a currency code",
    );
    expect((await order({ currency: "eur" })).status).toBe(200);
    // "26" typed as a year.
    expect((await order({ requiredDate: "0026-05-01" })).text).toBe(
      "requiredDate: Use a date like 2026-12-31",
    );
    const movements = await s.request(
      s.owner,
      "GET",
      `${s.stock}/stock/movements?from=2026-02-30`,
    );
    expect([movements.status, movements.text]).toEqual([
      400,
      "from: Use a date like 2026-12-31",
    ]);
  });

  it("refuses an exchange rate the column can't hold", async () => {
    const s = await scene();
    const add = (rate: string, validFrom = "2026-01-01", currency = "EUR") =>
      s.request(
        s.owner,
        "POST",
        `/costing/workspace/${s.workspaceId}/exchange-rates`,
        { currency, rate, validFrom },
      );
    await s.ok(s.owner, "PUT", `/workspace/${s.workspaceId}/apps/costing`, {
      enabled: true,
    });
    expect((await add("1000000000000000")).text).toBe("rate: too large");
    // Would be stored as 0 and turn every cost into nothing.
    expect((await add("0.00000000001")).text).toBe("rate: a number above 0");
    expect((await add("1.1", "2026-02-30")).status).toBe(422);
    expect((await add("1.1", "2026-01-01", "ZZZ")).status).toBe(422);
    expect((await add("1.1")).status).toBe(200);
  });

  it("wants a smallest order and a multiple above zero", async () => {
    const s = await scene();
    const save = (body: Json) =>
      s.request(
        s.owner,
        "PATCH",
        `/planning/${s.workspaceId}/items/${s.itemId}/sites/${s.siteId}`,
        body,
      );
    for (const field of ["minOrderQuantity", "orderMultiple"]) {
      const res = await save({ [field]: "0" });
      expect([res.status, res.text]).toEqual([
        400,
        `${field}: a number above zero, or leave it out`,
      ]);
      expect((await save({ [field]: "5" })).status).toBe(200);
      expect((await save({ [field]: null })).status).toBe(200);
    }
  });
});

const codes = (res: Json) =>
  (res.json.problems ?? []).map((row: Json) => [row.severity, row.code]);

describe("questions a person can answer", () => {
  it("asks about a receipt dated more than a year back", async () => {
    const s = await scene();
    const supplierId = await s.supplier("Acme");
    const { id } = await s.ok(s.owner, "POST", `${s.p}/orders`, {
      supplierId,
      lines: [{ itemId: s.itemId, quantity: "5", unitPrice: "1" }],
    });
    const orders = `${s.p}/orders/${id}`;
    await s.ok(s.owner, "POST", `${orders}/release`, {
      acknowledgedWarnings: ["item_draft"],
    });
    const { lines } = await s.ok(s.owner, "GET", orders);
    const receive = (postingDate: string, acknowledgedWarnings: string[]) =>
      s.request(s.owner, "POST", `${orders}/receive`, {
        siteId: s.siteId,
        postingDate,
        lines: [{ lineId: lines[0].id, quantity: "1", binId: s.binId }],
        acknowledgedWarnings,
      });
    const asked = await receive("2016-12-24", ["item_draft"]);
    expect([asked.status, codes(asked)]).toEqual([
      409,
      [["warn", "posting_date_old"]],
    ]);
    const lastMonth = new Date(Date.now() - 30 * 86_400_000);
    expect(
      (await receive(lastMonth.toISOString().slice(0, 10), ["item_draft"]))
        .status,
    ).toBe(200);
    const meant = await receive("2016-12-24", [
      "item_draft",
      "posting_date_old",
    ]);
    expect(meant.status, meant.text).toBe(200);
    expect(await s.onHand()).toBe(2);
  });

  it("says when a budget could not be checked for want of a rate", async () => {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const supplierId = await s.supplier("Acme");
    await db.insert(projectBudgetTable).values({
      workspaceId: s.workspaceId,
      projectId: project.id,
      kind: "total",
      amountMinor: 1_000,
    });
    await s.ok(s.owner, "PUT", `/finance/workspace/${s.workspaceId}/settings`, {
      budgetControl: "block",
    });
    const order = async (currency: string) =>
      (
        await s.ok(s.owner, "POST", `${s.p}/orders`, {
          supplierId,
          currency,
          projectId: project.id,
          lines: [{ itemId: s.itemId, quantity: "100", unitPrice: "1" }],
        })
      ).id;
    const release = (id: string, acknowledgedWarnings: string[] = []) =>
      s.request(s.owner, "POST", `${s.p}/orders/${id}/release`, {
        acknowledgedWarnings: ["item_draft", ...acknowledgedWarnings],
      });
    expect(codes(await release(await order("USD")))).toContainEqual([
      "block",
      "budget_total_exceeded",
    ]);
    const pounds = await order("GBP");
    const asked = await release(pounds);
    expect(asked.status, asked.text).toBe(409);
    expect(codes(asked)).toContainEqual(["warn", "budget_not_checked"]);
    const done = await release(pounds, ["budget_not_checked"]);
    expect(done.status, done.text).toBe(200);
  });

  it("asks about a returned batch that was never here", async () => {
    const s = await scene();
    await db
      .update(itemTable)
      .set({ tracking: "batch" })
      .where(eq(itemTable.id, s.itemId));
    await s.ok(s.owner, "POST", `${s.stock}/adjustments`, {
      itemId: s.itemId,
      siteId: s.siteId,
      binId: s.binId,
      mode: "add",
      quantity: "5",
      lots: [{ number: "B-1", quantity: "5" }],
      reasonId: s.reasonId,
      acknowledgedWarnings: ["item_draft"],
    });
    const customerId = await s.customer("Acme");
    const returns = `/service/${s.workspaceId}/returns`;
    const { id } = await s.ok(s.owner, "POST", returns, {
      customerId,
      siteId: s.siteId,
      lines: [{ itemId: s.itemId, quantity: "4" }],
    });
    const { lines } = await s.ok(
      s.owner,
      "POST",
      `${returns}/${id}/authorize`,
      { acknowledgedWarnings: ["item_draft"] },
    );
    const hold = await s.ok(s.owner, "POST", `${s.stock}/locations`, {
      siteId: s.siteId,
      code: "HOLD",
      name: "Hold",
      nettable: false,
    });
    const receive = (number: string, acknowledgedWarnings: string[] = []) =>
      s.request(s.owner, "POST", `${returns}/${id}/receive`, {
        lines: [
          {
            lineId: lines[0].id,
            quantity: "2",
            binId: hold.id,
            lots: [{ number, quantity: "2" }],
          },
        ],
        acknowledgedWarnings: ["item_draft", ...acknowledgedWarnings],
      });
    const typo = await receive("B-9");
    expect([typo.status, codes(typo)], typo.text).toEqual([
      409,
      [["warn", "return_lot_unknown"]],
    ]);
    // A batch that is known comes back without a question.
    expect((await receive("b-1")).status).toBe(200);
    expect((await receive("B-9", ["return_lot_unknown"])).status).toBe(200);
  });
});

describe("two saves at the same instant", () => {
  it("lets one through and tells the other, for every record with a form", async () => {
    const s = await scene();
    const { ok, request, owner, workspaceId } = s;
    const customerId = await s.customer("Acme");
    const supplierId = await s.supplier("Bolts Inc");
    const lines = [{ description: "Rent", quantity: "1", unitPrice: "10" }];
    const made = async (path: string, body: Json) => {
      const { id } = await ok(owner, "POST", path, body);
      return `${path}/${id}`;
    };
    const order = await made(`/sales/${workspaceId}/orders`, {
      customerId,
      lines,
    });
    const quote = await made(`/sales/${workspaceId}/quotes`, { customerId });
    const purchase = await made(`${s.p}/orders`, { supplierId, lines });
    const bill = await made(`/finance/workspace/${workspaceId}/bills`, {
      supplierId,
      lines,
    });
    const item = `/items/item/${s.itemId}`;
    const lineOf = async (record: string) =>
      `${record}/lines/${(await ok(owner, "GET", record)).lines[0].id}`;

    /** The record, what is changed in it, and the two things typed. */
    const cases: [string, string, Json, Json][] = [
      [order, order, { terms: "Mine" }, { customerPo: "Theirs" }],
      [order, await lineOf(order), { note: "Mine" }, { quantity: "2" }],
      [quote, quote, { terms: "Mine" }, { reference: "Theirs" }],
      [purchase, purchase, { carrier: "Mine" }, { internalNotes: "Theirs" }],
      [purchase, await lineOf(purchase), { note: "Mine" }, { quantity: "2" }],
      [bill, bill, { notes: "Mine" }, { supplierReference: "Theirs" }],
      [bill, await lineOf(bill), { quantity: "3" }, { unitPrice: "11" }],
      [item, item, { description: "Mine" }, { name: "Theirs" }],
    ];
    for (const [record, path, mine, theirs] of cases) {
      const { updatedAt: readAt } = await ok(owner, "GET", record);
      const both = await Promise.all(
        [mine, theirs].map((patch) =>
          request(owner, "PATCH", path, { ...patch, readAt }),
        ),
      );
      expect(both.map(({ status }) => status).sort(), path).toEqual([200, 409]);
      const late = both.find(({ status }) => status === 409);
      expect(late?.json).toMatchObject({ code: "CHANGED_SINCE_READ" });
      // Read again, or sent without saying what was read, it is saved.
      const { updatedAt } = await ok(owner, "GET", record);
      await ok(owner, "PATCH", path, { ...mine, readAt: updatedAt });
      await ok(owner, "PATCH", path, theirs);
    }
  });
});
