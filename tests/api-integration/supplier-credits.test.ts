import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryBalanceTable,
  inventoryLocationTable,
  itemTable,
  projectTable,
  registerItemTable,
  siteTable,
  supplierBillLineTable,
  supplierBillTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import { type Json, purchasingScene, type User } from "./helpers/purchasing";

// Credits from suppliers end to end: filled from a return or a bill, matched
// against what went back and what was billed, taken off what is owed, and
// right in the tie-out, the price variance and stock.

beforeEach(async () => {
  await resetTestDatabase();
});

/** Decimals as a person writes them: the API keeps the column's zeros. */
const plain = (value: unknown): Json =>
  JSON.parse(JSON.stringify(value), (_, one) =>
    typeof one === "string" && /^-?\d+\.\d+$/.test(one)
      ? one.replace(/\.?0+$/, "")
      : one,
  );

async function scene() {
  const base = await purchasingScene({
    apps: ["items", "purchasing", "costing", "inventory"],
  });
  const s = {
    ...base,
    request: async (...args: Parameters<typeof base.request>) => {
      const res = await base.request(...args);
      return { ...res, json: plain(res.json) };
    },
    ok: async (...args: Parameters<typeof base.ok>) =>
      plain(await base.ok(...args)),
  };
  const { workspaceId, owner } = s;
  const admin = await addWorkspaceMember(workspaceId, "admin");
  const supplierId = await s.supplier("Acme");
  const itemId = await s.item("BOLT");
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
    .values({ workspaceId, kind: "location", name: "A1", code: "A1" })
    .returning();
  const binId = bin?.id ?? "";
  await db
    .insert(inventoryLocationTable)
    .values({ registerItemId: binId, workspaceId, siteId });
  const orders = `${s.p}/orders`;
  const returns = `${s.p}/returns`;
  const bills = `/finance/workspace/${workspaceId}/bills`;

  /** An order of 10 at 5.00, `received` of it received. */
  const ordered = async (received: string, body: Json = {}) => {
    const { id } = await s.ok(owner, "POST", orders, {
      ...body,
      supplierId,
      lines: [{ itemId, quantity: "10", unitPrice: "5" }],
    });
    await s.ok(owner, "POST", `${orders}/${id}/release`, {
      acknowledgedWarnings: ["item_draft", "price_missing"],
    });
    const order = await s.ok(owner, "GET", `${orders}/${id}`);
    await s.ok(owner, "POST", `${orders}/${id}/receive`, {
      siteId,
      lines: [{ lineId: order.lines[0].id, quantity: received, binId }],
    });
    return order as Json;
  };
  const step = (
    id: string,
    action: string,
    body: Json = {},
    as: User = owner,
  ) => s.request(as, "POST", `${bills}/${id}/${action}`, body);
  /** A bill of the order at `unitPrice`, approved by the admin. */
  const billed = async (order: Json, quantity: string, unitPrice: string) => {
    const bill = await s.ok(owner, "POST", bills, {
      supplierId,
      lines: [{ orderLineId: order.lines[0].id, quantity, unitPrice }],
    });
    await step(bill.id, "match");
    const approved = await step(
      bill.id,
      "approve",
      { overrideReason: "Pay now" },
      admin,
    );
    expect(approved.status, approved.text).toBe(200);
    return approved.json as Json;
  };
  /** `quantity` of the order's receipt sent back. */
  const sentBack = async (order: Json, quantity: string, fee?: string) => {
    const { lines } = await s.ok(
      owner,
      "GET",
      `${orders}/${order.id}/returnable`,
    );
    const made = await s.ok(owner, "POST", returns, {
      purchaseOrderId: order.id,
      lines: [
        { receiptLineId: lines[0].receiptLineId, quantity, reason: "Bent" },
      ],
      ...(fee ? { restockingFee: fee } : {}),
    });
    await s.ok(owner, "POST", `${returns}/${made.id}/ship`, {});
    return made as Json;
  };
  const credit = (body: Json, as: User = owner) =>
    s.request(as, "POST", bills, { kind: "credit", supplierId, ...body });
  const approve = async (id: string) => {
    const matched = await step(id, "match");
    expect(matched.json.matchResult, matched.text).toBe("ok");
    const approved = await step(id, "approve", {}, admin);
    expect(approved.status, approved.text).toBe(200);
    return approved.json as Json;
  };
  const owed = async () =>
    (await s.ok(owner, "GET", `${bills}?unpaid=true`)).owed;
  return {
    ...s,
    admin,
    supplierId,
    itemId,
    siteId,
    binId,
    bills,
    ordered,
    billed,
    sentBack,
    credit,
    step,
    approve,
    owed,
  };
}

const variance = async (s: Awaited<ReturnType<typeof scene>>) =>
  s.ok(
    s.owner,
    "GET",
    `/finance/workspace/${s.workspaceId}/price-variance`,
  ) as Promise<Json>;

describe("a credit for a return", () => {
  it("fills with what went back, less the fee, and comes off what is owed", async () => {
    const s = await scene();
    const order = await s.ordered("10");
    // Billed at 6, a unit above the receipt price of 5.
    const bill = await s.billed(order, "10", "6");
    const back = await s.sentBack(order, "2", "1.50");
    expect(await s.owed()).toEqual([
      { currency: "USD", bills: "60", credits: "0", total: "60" },
    ]);

    const { status, json, text } = await s.credit({
      supplierReturnId: back.id,
      supplierReference: "CN-77",
    });
    expect(status, text).toBe(200);
    expect(json).toMatchObject({
      kind: "credit",
      number: "SCR-00001",
      status: "draft",
      total: "10.5",
      // Billed once, so that bill is the one credited.
      creditedBill: { id: bill.id, number: bill.number },
      supplierReturn: { id: back.id, number: back.number },
      lines: [
        { creditReason: "returned", quantity: "2", unitPrice: "6" },
        { creditReason: "fee", quantity: "1", amount: "1.5" },
      ],
    });
    // A draft changes nothing yet.
    expect((await s.owed())[0].total).toBe("60");

    // Four eyes, as for a bill.
    await s.step(json.id, "match");
    const own = await s.step(json.id, "approve");
    expect(own.status).toBe(403);
    const approved = await s.approve(json.id);
    expect(approved.status).toBe("approved");
    // The units that went back were a unit too dear: that is over.
    expect(approved.lines[0].priceVariance).toBe("-2");

    expect(await s.owed()).toEqual([
      { currency: "USD", bills: "60", credits: "10.5", total: "49.5" },
    ]);
    const after = await s.ok(s.owner, "GET", `${s.bills}/${bill.id}`);
    expect(after).toMatchObject({
      total: "60",
      toPay: "49.5",
      credits: [{ number: "SCR-00001", status: "approved", total: "10.5" }],
    });
    // Variance: 10 on the bill, 2 of it credited, on units not in stock.
    const report = await variance(s);
    expect(report.total).toBe("8");
    expect(
      report.lines.find((line: Json) => line.billNumber === "SCR-00001"),
    ).toMatchObject({ inStockShare: "0", usedVariance: "-2" });
    // Still ties out: what went back stays received and billed.
    const tie = await s.ok(
      s.owner,
      "GET",
      `/finance/workspace/${s.workspaceId}/bill-tie-out`,
    );
    expect(tie.rows).toEqual([]);
    // The credit moved no stock; the return did.
    const [stock] = await db
      .select({ onHand: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.itemId, s.itemId));
    expect(Number(stock?.onHand)).toBe(8);

    // The supplier's page adds up the same way: 8 units at 5, 8 too dear.
    const { prices } = await s.ok(
      s.owner,
      "GET",
      `${s.p}/suppliers/${s.supplierId}/performance`,
    );
    expect(prices).toMatchObject({
      billedLines: 1,
      varianceLines: 1,
      billedValue: "40",
      variance: "8",
    });

    // The goods can't come back into stock while the credit counts.
    const { document } = await s.ok(
      s.owner,
      "GET",
      `${s.p}/returns/${back.id}`,
    );
    const unship = () =>
      s.request(
        s.owner,
        "POST",
        `/inventory/${s.workspaceId}/documents/${document.id}/void`,
        { reason: "Wrong box" },
      );
    const held = await unship();
    expect(held.status, held.text).toBe(409);
    expect(held.text).toContain("SCR-00001 credits this return");

    // Nothing is left to credit for this return.
    const again = await s.credit({ supplierReturnId: back.id });
    expect(again.json.lines).toEqual([]);

    for (const id of [json.id, again.json.id]) {
      await s.step(id, "void", { reason: "Not sent after all" }, s.admin);
    }
    const free = await unship();
    expect(free.status, free.text).toBeLessThan(300);
  });

  it("refuses more than went back unless a reason is given", async () => {
    const s = await scene();
    const order = await s.ordered("10");
    await s.billed(order, "10", "5");
    const back = await s.sentBack(order, "2");
    const { json } = await s.credit({ supplierReturnId: back.id });
    const line = `${s.bills}/${json.id}/lines/${json.lines[0].id}`;
    await s.ok(s.owner, "PATCH", line, { quantity: "3" });
    const matched = await s.step(json.id, "match");
    expect(matched.json.matchResult).toBe("mismatch");
    expect(matched.json.lines[0].matchProblems).toEqual([
      { code: "credit_over_returned", values: { credited: "3", left: "2" } },
    ]);
    const refused = await s.step(json.id, "approve", {}, s.admin);
    expect(refused.status).toBe(409);
    const anyway = await s.step(
      json.id,
      "approve",
      { overrideReason: "They count three" },
      s.admin,
    );
    expect(anyway.status, anyway.text).toBe(200);
  });

  it("needs a return that was shipped, of the same supplier", async () => {
    const s = await scene();
    const order = await s.ordered("10");
    const back = await s.sentBack(order, "1");
    const other = await s.supplier("Other");
    const wrong = await s.credit({
      supplierReturnId: back.id,
      supplierId: other,
    });
    expect(wrong.status).toBe(400);
    const draft = await s.ok(s.owner, "POST", `${s.p}/returns`, {
      supplierId: s.supplierId,
      purchaseOrderId: order.id,
      lines: [],
    });
    expect((await s.credit({ supplierReturnId: draft.id })).status).toBe(409);
  });
});

describe("a credit for a bill", () => {
  it("fills with what never came and what was billed too high", async () => {
    const s = await scene();
    const order = await s.ordered("8");
    const bill = await s.billed(order, "10", "6");
    const tieOut = async () =>
      (
        await s.ok(
          s.owner,
          "GET",
          `/finance/workspace/${s.workspaceId}/bill-tie-out`,
        )
      ).rows as Json[];
    expect(await tieOut()).toMatchObject([{ billed: "10", billsAhead: "10" }]);

    const { json, text } = await s.credit({ creditedBillId: bill.id });
    expect(json.lines, text).toMatchObject([
      { creditReason: "not_received", quantity: "2", unitPrice: "6" },
      { creditReason: "price", quantity: "8", unitPrice: "1" },
    ]);
    expect(json.total).toBe("20");
    const approved = await s.approve(json.id);
    // Only the lower price is variance: 8 received units billed 1 too dear.
    expect(approved.priceVariance).toBe("-8");
    expect((await variance(s)).total).toBe("0");
    const { prices } = await s.ok(
      s.owner,
      "GET",
      `${s.p}/suppliers/${s.supplierId}/performance`,
    );
    expect(prices).toMatchObject({ billedValue: "40", variance: "0" });
    expect(await tieOut()).toEqual([]);
    expect((await s.owed())[0].total).toBe("40");

    // The two that never came can arrive and be billed after all.
    await s.ok(s.owner, "POST", `${s.p}/orders/${order.id}/receive`, {
      siteId: s.siteId,
      lines: [{ lineId: order.lines[0].id, quantity: "2", binId: s.binId }],
    });
    const next = await s.ok(s.owner, "POST", s.bills, {
      supplierId: s.supplierId,
      orderIds: [order.id],
    });
    expect(next.lines).toMatchObject([{ quantity: "2" }]);
    expect((await s.step(next.id, "match")).json.matchResult).toBe("ok");
  });

  it("never credits more than the bill, and holds the bill", async () => {
    const s = await scene();
    const order = await s.ordered("10");
    const bill = await s.billed(order, "10", "5");
    const { json } = await s.credit({
      creditedBillId: bill.id,
      lines: [{ description: "Goodwill", quantity: "1", unitPrice: "51" }],
    });
    // Left out, a line is a lower price.
    expect(json.lines[0].creditReason).toBe("price");
    const matched = await s.step(json.id, "match");
    expect(matched.json.lines[0].matchProblems).toEqual([
      { code: "credit_over_bill", values: { credited: "51", left: "50" } },
    ]);
    const held = await s.step(bill.id, "void", { reason: "Wrong" }, s.admin);
    expect(held.status).toBe(409);
    expect(held.text).toContain("SCR-00001");
    await s.step(json.id, "void", { reason: "Wrong" }, s.admin);
    expect(
      (await s.step(bill.id, "void", { reason: "Wrong" }, s.admin)).status,
    ).toBe(200);
  });

  it("keeps to one supplier, and to people who may see its bill", async () => {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    const order = await s.ordered("10", { projectId: project.id });
    const bill = await s.billed(order, "10", "5");
    const back = await s.sentBack(order, "1");

    // A return of one supplier never credits another's bill.
    const elsewhere = await s.supplier("Other");
    const [theirs] = await db
      .insert(supplierBillTable)
      .values({
        workspaceId: s.workspaceId,
        supplierId: elsewhere,
        number: "BILL-X",
        status: "approved",
        billDate: "2026-12-01",
        currency: "USD",
        total: "100",
      })
      .returning();
    const crossed = await s.credit({
      supplierReturnId: back.id,
      creditedBillId: theirs?.id,
    });
    expect(crossed.status, crossed.text).toBe(400);
    expect(crossed.text).toContain("another supplier's");

    // Free lines only: what it credits still says which project it is on.
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "bill-reader",
      permission: JSON.stringify({
        workspace: ["read"],
        supplier_bill: ["read"],
      }),
    });
    const reader = await addWorkspaceMember(s.workspaceId, "bill-reader");
    const lines = [{ description: "Goodwill", quantity: "1", unitPrice: "1" }];
    const ofBill = await s.credit({ creditedBillId: bill.id, lines });
    const ofReturn = await s.credit({ supplierReturnId: back.id, lines });
    const free = await s.credit({ lines });
    await db
      .update(supplierBillTable)
      .set({ creditedBillId: null })
      .where(eq(supplierBillTable.id, ofReturn.json.id));
    for (const credit of [ofBill, ofReturn]) {
      const path = `${s.bills}/${credit.json.id}`;
      expect((await s.request(reader, "GET", path)).status).toBe(404);
      expect((await s.request(reader, "GET", `${path}/pdf`)).status).toBe(404);
      const history = await s.request(
        reader,
        "GET",
        `/workspace/${s.workspaceId}/records/supplier_bill/${credit.json.id}/history`,
      );
      expect(history.status).toBe(404);
    }
    const list = await s.ok(reader, "GET", s.bills);
    expect(list.bills.map((row: Json) => row.number).sort()).toEqual([
      "BILL-X",
      free.json.number,
    ]);
    const csv = await s.request(reader, "GET", `${s.bills}/export`);
    expect(csv.text).not.toContain(ofBill.json.number);
    // A credit on a hidden project keeps its number to itself, also on a
    // bill everyone sees; what is left to pay stays right.
    const [open] = await db
      .insert(supplierBillTable)
      .values({
        workspaceId: s.workspaceId,
        supplierId: s.supplierId,
        number: "BILL-Y",
        status: "approved",
        billDate: "2026-12-01",
        currency: "USD",
        total: "100",
      })
      .returning();
    await db
      .update(supplierBillTable)
      .set({ creditedBillId: open?.id, status: "approved" })
      .where(eq(supplierBillTable.id, ofReturn.json.id));
    const seen = await s.ok(reader, "GET", `${s.bills}/${open?.id}`);
    expect(seen).toMatchObject({ credits: [], otherCredits: "1", toPay: "99" });
    expect(JSON.stringify(seen)).not.toContain(ofReturn.json.number);
    const whole = await s.ok(s.owner, "GET", `${s.bills}/${open?.id}`);
    expect(whole).toMatchObject({ otherCredits: "0", toPay: "99" });
    expect(whole.credits).toHaveLength(1);
    // Someone who sees the project sees them all.
    expect((await s.ok(s.owner, "GET", s.bills)).bills).toHaveLength(6);
  });

  it("asks why when a return without an order is credited twice", async () => {
    const s = await scene();
    const order = await s.ordered("10");
    expect(order.id).toBeTruthy();
    const back = await s.ok(s.owner, "POST", `${s.p}/returns`, {
      supplierId: s.supplierId,
      siteId: s.siteId,
      lines: [
        { itemId: s.itemId, quantity: "2", binId: s.binId, reason: "Bent" },
      ],
    });
    await s.ok(s.owner, "POST", `${s.p}/returns/${back.id}/ship`, {});
    const goods = [
      {
        description: "Bolts",
        quantity: "2",
        unitPrice: "5",
        creditReason: "returned",
      },
    ];
    const first = await s.credit({ supplierReturnId: back.id, lines: goods });
    await s.approve(first.json.id);
    const second = await s.credit({ supplierReturnId: back.id, lines: goods });
    const matched = await s.step(second.json.id, "match");
    expect(matched.json.matchResult, matched.text).toBe("mismatch");
    expect(matched.json.lines[0].matchProblems).toEqual([
      { code: "credit_return_again", values: { number: "SCR-00001" } },
    ]);
  });

  it("refuses a draft bill, a credit and a fee on goods", async () => {
    const s = await scene();
    const order = await s.ordered("10");
    const draft = await s.ok(s.owner, "POST", s.bills, {
      supplierId: s.supplierId,
      orderIds: [order.id],
    });
    expect((await s.credit({ creditedBillId: draft.id })).status).toBe(409);
    const plain = await s.credit({});
    expect(plain.json).toMatchObject({ creditedBill: null, lines: [] });
    expect((await s.credit({ creditedBillId: plain.json.id })).status).toBe(
      400,
    );
    const fee = await s.request(
      s.owner,
      "POST",
      `${s.bills}/${plain.json.id}/lines`,
      {
        lines: [
          {
            orderLineId: order.lines[0].id,
            quantity: "1",
            creditReason: "fee",
          },
        ],
      },
    );
    expect(fee.status).toBe(400);
    // A bill's own lines take no credit reason, and a bill no return.
    const reason = await s.request(
      s.owner,
      "POST",
      `${s.bills}/${draft.id}/lines`,
      {
        lines: [
          {
            description: "X",
            quantity: "1",
            unitPrice: "1",
            creditReason: "price",
          },
        ],
      },
    );
    expect(reason.status).toBe(400);
  });
});

describe("files and lists", () => {
  it("prints, exports below zero and filters by kind", async () => {
    const s = await scene();
    const order = await s.ordered("10");
    const bill = await s.billed(order, "10", "5");
    const { json } = await s.credit({
      creditedBillId: bill.id,
      lines: [{ description: "Goodwill", quantity: "1", unitPrice: "5" }],
    });
    await s.approve(json.id);
    const only = await s.ok(s.owner, "GET", `${s.bills}?kind=credit`);
    expect(only.bills.map((row: Json) => row.number)).toEqual(["SCR-00001"]);
    const pdf = await s.request(s.owner, "GET", `${s.bills}/${json.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.text.startsWith("%PDF")).toBe(true);
    const csv = await s.request(s.owner, "GET", `${s.bills}/export`);
    expect(csv.status, csv.text).toBe(200);
    const rows = csv.text.trim().split(/\r?\n/);
    expect(rows).toHaveLength(3);
    const row = rows.find((one) => one.includes("SCR-00001")) ?? "";
    expect(row).toContain('"credit","approved"');
    // A number, not text behind an apostrophe: the column adds up.
    expect(row.endsWith(',"-5"')).toBe(true);
    // Used on a payment: nothing is left of it.
    await s.ok(s.owner, "POST", `${s.bills}/${json.id}/paid`, {
      paidOn: "2026-12-20",
    });
    expect((await s.owed())[0].credits).toBe("0");
    const [line] = await db
      .select()
      .from(supplierBillLineTable)
      .where(and(eq(supplierBillLineTable.billId, json.id)));
    expect(Number(line?.amount)).toBe(5);
  });
});
