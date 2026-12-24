import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db from "../../apps/api/src/database";
import {
  accountTable,
  auditLogTable,
  financeSettingsTable,
  projectTable,
  purchaseOrderTable,
  purchaseReceiptPriceTable,
  recordEventTable,
  recordSignatureTable,
  siteTable,
  supplierBillLineTable,
  supplierBillTable,
  taxCodeTable,
  workspaceAppTable,
  workspaceRoleTable,
  workspaceSignatureSettingsTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { billSignatureContent } from "../../apps/api/src/finance/bills/service";
import { voidDocument } from "../../apps/api/src/inventory-document/post";
import { contentHash } from "../../apps/api/src/signature/service";
import { hashPassword } from "../../apps/api/src/utils/password-hash";
import { createApiKey } from "./helpers/api-keys";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import { type Json, purchasingScene, type User } from "./helpers/purchasing";

// Supplier bills end to end through the HTTP API: the
// receipt price snapshot, the three-way match, approval over a mismatch,
// the paid date, void, the tie-out, the price variance and who may see what.

beforeEach(async () => {
  await resetTestDatabase();
});

/** Waits until `count` queries of this database wait for a lock. */
const waitForBlocked = (count: number) =>
  vi.waitFor(
    async () => {
      const { rows } = await db.execute<{ blocked: string }>(
        sql`select count(*) as blocked from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      expect(Number(rows[0]?.blocked)).toBe(count);
    },
    { timeout: 15_000, interval: 50 },
  );

async function scene() {
  const s = await purchasingScene({ apps: ["items", "purchasing", "costing"] });
  const { workspaceId } = s;
  const admin = await addWorkspaceMember(workspaceId, "admin");
  // Reads bills, changes nothing.
  await db.insert(workspaceRoleTable).values({
    workspaceId,
    role: "bill-reader",
    permission: JSON.stringify({ supplier_bill: ["read"] }),
  });
  const reader = await addWorkspaceMember(workspaceId, "bill-reader");
  const supplierId = await s.supplier("Acme");
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const orders = `${s.p}/orders`;
  const bills = `/finance/workspace/${workspaceId}/bills`;

  /** A released order of 10 bolts at 5.00, optionally on a project. */
  const released = async (body: Json = {}) => {
    const { id } = await s.ok(s.owner, "POST", orders, {
      supplierId,
      lines: [{ description: "Bolts", quantity: "10", unitPrice: "5" }],
      ...body,
    });
    await s.ok(s.owner, "POST", `${orders}/${id}/release`, {});
    return s.ok(s.owner, "GET", `${orders}/${id}`) as Promise<Json>;
  };
  const receive = async (order: Json, quantity: string) =>
    s.ok(s.owner, "POST", `${orders}/${order.id}/receive`, {
      siteId,
      lines: [{ lineId: order.lines[0].id, quantity }],
    }) as Promise<Json>;
  const createBill = (body: Json, as: User = s.owner) =>
    s.request(as, "POST", bills, { supplierId, ...body });
  const step = (
    billId: string,
    action: string,
    body: Json = {},
    as: User = s.owner,
  ) => s.request(as, "POST", `${bills}/${billId}/${action}`, body);
  /** A bill with one line on an order line, received or not. */
  const billOf = async (orderLineId: string, quantity: string) => {
    const bill = await s.ok(s.owner, "POST", bills, { supplierId });
    return s.ok(s.owner, "POST", `${bills}/${bill.id}/lines`, {
      lines: [{ orderLineId, quantity }],
    }) as Promise<Json>;
  };
  const tolerances = (price: string, quantity: string) =>
    db
      .insert(financeSettingsTable)
      .values({
        workspaceId,
        billPriceTolerancePct: price,
        billQuantityTolerancePct: quantity,
      })
      .onConflictDoUpdate({
        target: financeSettingsTable.workspaceId,
        set: {
          billPriceTolerancePct: price,
          billQuantityTolerancePct: quantity,
        },
      });
  return {
    ...s,
    admin,
    reader,
    supplierId,
    siteId,
    bills,
    released,
    receive,
    createBill,
    billOf,
    step,
    tolerances,
  };
}

describe("receipt price snapshot", () => {
  it("keeps the order price of each receipt line when it posts", async () => {
    const s = await scene();
    const order = await s.released();
    const receipt = await s.receive(order, "6");
    const rows = await db
      .select()
      .from(purchaseReceiptPriceTable)
      .where(eq(purchaseReceiptPriceTable.documentId, receipt.documentId));
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]?.unitPrice)).toBe(5);
    expect(rows[0]?.orderLineId).toBe(order.lines[0].id);
    expect(rows[0]?.currency).toBe("USD");
  });
});

describe("bill lifecycle", () => {
  it("takes a supplier's bill number once, until that bill is void", async () => {
    const s = await scene();
    const lines = [{ description: "Rent", quantity: "1", unitPrice: "10" }];
    const enter = (supplierReference: string) =>
      s.createBill({ supplierReference, lines });
    const both = await Promise.all([enter("R-1"), enter("r-1 ")]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
    const first = both.find((res) => res.status === 200)?.json;
    const other = (await enter("R-2")).json;
    const renamed = await s.request(
      s.owner,
      "PATCH",
      `${s.bills}/${other.id}`,
      { supplierReference: "R-1" },
    );
    expect(renamed.status).toBe(409);
    expect(renamed.text).toContain("was entered already");
    // Saving a bill with its own reference is no clash.
    await s.ok(s.owner, "PATCH", `${s.bills}/${other.id}`, {
      supplierReference: "R-2",
      notes: "Checked",
    });
    await s.step(first?.id, "void", { reason: "Wrong month" });
    expect((await enter("R-1")).status).toBe(200);
  });

  it("asks for a new bill number only of the same supplier and kind", async () => {
    const s = await scene();
    const lines = [{ description: "Rent", quantity: "1", unitPrice: "10" }];
    const enter = (body: Json) => s.createBill({ lines, ...body });
    const first = await enter({ supplierReference: "INV 100" });
    expect(first.status, first.text).toBe(200);
    for (const supplierReference of ["inv 100", " INV 100 ", "Inv100"]) {
      expect((await enter({ supplierReference })).status).toBe(409);
    }
    // Another supplier, a credit and bills without a number are no clash.
    const other = await s.supplier("Other");
    for (const body of [
      { supplierId: other, supplierReference: "INV 100" },
      { kind: "credit", supplierReference: "INV 100" },
      {},
      {},
    ]) {
      const res = await enter(body);
      expect(res.status, res.text).toBe(200);
    }

    // Entered twice before this rule: both can still be corrected.
    const twice = (await enter({ supplierReference: "INV 200" })).json;
    await db
      .update(supplierBillTable)
      .set({ supplierReference: "INV 100" })
      .where(eq(supplierBillTable.id, twice.id));
    const path = `${s.bills}/${twice.id}`;
    // The form sends every field, the number too.
    await s.ok(s.owner, "PATCH", path, {
      supplierReference: "INV 100",
      notes: "Entered twice",
    });
    await s.ok(s.owner, "POST", `${path}/lines`, { lines });
    await s.ok(s.owner, "PATCH", path, { supplierReference: "INV 200" });
    const back = await s.request(s.owner, "PATCH", path, {
      supplierReference: "INV 100",
    });
    expect(back.status).toBe(409);
  });

  it("fills from receipts, matches, approves, is paid, cleared and voided", async () => {
    const s = await scene();
    const order = await s.released();
    await s.receive(order, "6");
    const created = await s.createBill({
      orderIds: [order.id],
      supplierReference: "INV-1",
    });
    expect(created.status, created.text).toBe(200);
    const bill = created.json;
    expect(bill.number).toMatch(/^BILL-/);
    expect(bill.status).toBe("draft");
    expect(bill.lines).toHaveLength(1);
    expect(Number(bill.lines[0].quantity)).toBe(6);
    expect(Number(bill.total)).toBe(30);

    const matched = await s.step(bill.id, "match");
    expect(matched.status, matched.text).toBe(200);
    expect(matched.json.status).toBe("matched");
    expect(matched.json.matchResult).toBe("ok");
    expect(matched.json.lines[0].matchProblems).toEqual([]);

    const approved = await s.step(bill.id, "approve", {}, s.admin);
    expect(approved.status, approved.text).toBe(200);
    expect(approved.json.status).toBe("approved");
    expect(approved.json.approvedByName).toBeTruthy();

    // Approved bills don't change.
    const edit = await s.request(s.owner, "PATCH", `${s.bills}/${bill.id}`, {
      notes: "late",
    });
    expect(edit.status).toBe(409);

    const later = await s.step(bill.id, "paid", { paidOn: "2999-01-01" });
    expect([later.status, later.text]).toEqual([
      400,
      "paidOn: not a day still to come",
    ]);
    const paid = await s.step(bill.id, "paid", { paidOn: "2026-12-01" });
    expect(paid.json.paidOn).toBe("2026-12-01");
    // A paid bill can't be voided until the date is cleared.
    expect((await s.step(bill.id, "void", { reason: "dup" })).status).toBe(409);
    const cleared = await s.step(bill.id, "paid", { paidOn: null });
    expect(cleared.json.paidOn).toBeNull();

    const voided = await s.step(bill.id, "void", { reason: "Entered twice" });
    expect(voided.status, voided.text).toBe(200);
    expect(voided.json.status).toBe("void");
    expect(voided.json.voidReason).toBe("Entered twice");
    expect((await s.step(bill.id, "approve", {})).status).toBe(409);
    expect((await s.step(bill.id, "void", { reason: "again" })).status).toBe(
      409,
    );

    // Audit rows say what happened, never how much (written after commit).
    await vi.waitFor(async () => {
      const audits = await db
        .select({
          action: auditLogTable.action,
          metadata: auditLogTable.metadata,
        })
        .from(auditLogTable)
        .where(eq(auditLogTable.workspaceId, s.workspaceId));
      expect(audits.map((row) => row.action)).toEqual(
        expect.arrayContaining([
          "supplier_bill.approved",
          "supplier_bill.paid",
          "supplier_bill.voided",
        ]),
      );
      expect(JSON.stringify(audits)).not.toMatch(
        /"(total|subtotal|unitPrice|amount)"/,
      );
    });
  });

  it("takes an order's setup charge and shipping on its first bill only", async () => {
    const s = await scene();
    const order = await s.released({
      shippingCost: "22.5",
      lines: [
        {
          description: "Plate",
          quantity: "10",
          unitPrice: "12.345",
          setupPrice: "35",
        },
      ],
    });
    // Nothing arrived: nothing to bill yet, so no charges either.
    const early = await s.createBill({ orderIds: [order.id] });
    expect(early.json.lines).toEqual([]);

    await s.receive(order, "6");
    const first = (await s.createBill({ orderIds: [order.id] })).json;
    expect(
      first.lines.map((line: Json) => [line.description, Number(line.amount)]),
    ).toEqual([
      ["Plate", 74.07],
      ["Setup: Plate", 35],
      [`Shipping, ${order.number}`, 22.5],
    ]);
    expect(Number(first.total)).toBe(131.57);
    expect((await s.step(first.id, "match")).json.matchResult).toBe("ok");

    await s.receive(order, "4");
    const second = (await s.createBill({ orderIds: [order.id] })).json;
    expect(second.lines).toHaveLength(1);
    expect(Number(second.total)).toBe(49.38);
  });

  it("keeps a tax code that was turned off, with the rate it had", async () => {
    const s = await scene();
    const [code] = await db
      .insert(taxCodeTable)
      .values({
        workspaceId: s.workspaceId,
        code: "VAT",
        name: "Standard",
        ratePercent: "20",
        appliesTo: "both",
      })
      .returning();
    const taxCodeId = code?.id ?? "";
    const order = await s.released({
      lines: [
        { description: "Bolts", quantity: "10", unitPrice: "5", taxCodeId },
      ],
    });
    await s.receive(order, "10");
    await db
      .update(taxCodeTable)
      .set({ active: false, ratePercent: "25" })
      .where(eq(taxCodeTable.id, taxCodeId));

    // What was ordered with the code can still be billed, and corrected.
    const created = await s.createBill({ orderIds: [order.id] });
    expect(created.status, created.text).toBeLessThan(300);
    const [line] = created.json.lines;
    expect(line.taxCodeId).toBe(taxCodeId);
    expect(Number(line.taxRate)).toBe(20);
    const at = `${s.bills}/${created.json.id}/lines/${line.id}`;
    const changed = await s.ok(s.owner, "PATCH", at, {
      quantity: "8",
      taxCodeId,
    });
    expect(Number(changed.lines[0].taxRate)).toBe(20);
    expect(Number(changed.total)).toBe(48);
    // Once taken off, it can't be picked again.
    await s.ok(s.owner, "PATCH", at, { taxCodeId: null });
    expect((await s.request(s.owner, "PATCH", at, { taxCodeId })).status).toBe(
      400,
    );
  });

  it("only marks approved bills paid", async () => {
    const s = await scene();
    const order = await s.released();
    await s.receive(order, "10");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });
    expect(
      (await s.step(bill.id, "paid", { paidOn: "2026-12-01" })).status,
    ).toBe(409);
  });
});

describe("picking what to bill", () => {
  it("lists a supplier's orders with what is left to bill", async () => {
    const s = await scene();
    const path = `/finance/workspace/${s.workspaceId}/billable-orders`;
    const list = async (as: User = s.owner) =>
      (await s.ok(as, "GET", `${path}?supplierId=${s.supplierId}`)).orders;
    const figures = async () =>
      (await list()).map((order: Json) => [
        order.id,
        ...["quantity", "received", "billed", "toBill"].map((key) =>
          Number(order.lines[0][key]),
        ),
      ]);

    const order = await s.released();
    await s.released({ supplierId: await s.supplier("Other") });
    // Nothing came in yet: listed, with nothing to bill.
    expect(await figures()).toEqual([[order.id, 10, 0, 0, 0]]);
    await s.receive(order, "6");
    const { id: billId } = await s.billOf(order.lines[0].id, "4");
    expect(await figures()).toEqual([[order.id, 10, 6, 4, 2]]);
    // A void bill gives its quantity back; a fully billed order drops out.
    const voided = await s.step(billId, "void", { reason: "Wrong" });
    expect(voided.status, voided.text).toBe(200);
    expect(await figures()).toEqual([[order.id, 10, 6, 0, 6]]);
    await s.billOf(order.lines[0].id, "6");
    expect(await list()).toEqual([]);

    // Needs the right to enter bills, not just to read them.
    const query = `?supplierId=${s.supplierId}`;
    for (const as of [s.reader, s.member, s.stranger]) {
      expect((await s.request(as, "GET", `${path}${query}`)).status).toBe(403);
    }
    expect((await s.request(s.owner, "GET", path)).status).toBe(400);
  });

  it("leaves out orders of projects the caller can't see", async () => {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "bill-clerk",
      permission: JSON.stringify({ supplier_bill: ["read", "create"] }),
    });
    const clerk = await addWorkspaceMember(s.workspaceId, "bill-clerk");
    const hidden = await s.released({ projectId: project.id });
    const open = await s.released();
    const seen = async (as: User) =>
      (
        await s.ok(
          as,
          "GET",
          `/finance/workspace/${s.workspaceId}/billable-orders?supplierId=${s.supplierId}`,
        )
      ).orders.map((order: Json) => order.id);
    expect(await seen(clerk)).toEqual([open.id]);
    expect((await seen(s.owner)).sort()).toEqual([hidden.id, open.id].sort());
  });

  it("lists the receipts of the orders on a bill", async () => {
    const s = await scene();
    const order = await s.released();
    const other = await s.released();
    const first = await s.receive(order, "2");
    const second = await s.receive(order, "3");
    await s.receive(other, "5");
    const empty = await s.ok(s.owner, "POST", s.bills, {
      supplierId: s.supplierId,
    });
    expect(
      await s.ok(s.reader, "GET", `${s.bills}/${empty.id}/receipts`),
    ).toEqual({ receipts: [] });

    const bill = await s.billOf(order.lines[0].id, "5");
    const path = `${s.bills}/${bill.id}/receipts`;
    const { receipts } = await s.ok(s.reader, "GET", path);
    expect(receipts.map((row: Json) => row.id).sort()).toEqual(
      [first.documentId, second.documentId].sort(),
    );
    for (const row of receipts) {
      expect(row).toMatchObject({ orderId: order.id, status: "posted" });
    }

    for (const as of [s.member, s.stranger]) {
      expect((await s.request(as, "GET", path)).status).toBe(403);
    }
    const elsewhere = await scene();
    expect(
      (
        await elsewhere.request(
          elsewhere.owner,
          "GET",
          `${elsewhere.bills}/${bill.id}/receipts`,
        )
      ).status,
    ).toBe(404);
  });
});

describe("three-way match", () => {
  it("blocks approval on a price mismatch unless a reason is given", async () => {
    const s = await scene();
    await s.tolerances("1", "0");
    const order = await s.released();
    await s.receive(order, "6");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });
    await s.request(
      s.owner,
      "PATCH",
      `${s.bills}/${bill.id}/lines/${bill.lines[0].id}`,
      { unitPrice: "5.5" },
    );
    const matched = await s.step(bill.id, "match");
    expect(matched.json.matchResult).toBe("mismatch");
    expect(matched.json.lines[0].matchProblems).toEqual([
      {
        code: "price_above_receipt",
        values: {
          billPrice: expect.any(String),
          receiptPrice: expect.any(String),
        },
      },
    ]);
    // 6 received units, 0.50 above the receipt price.
    expect(Number(matched.json.lines[0].priceVariance)).toBe(3);
    expect(Number(matched.json.priceVariance)).toBe(3);

    expect((await s.step(bill.id, "approve", {}, s.admin)).status).toBe(409);
    const anyway = await s.step(
      bill.id,
      "approve",
      { overrideReason: "Agreed surcharge" },
      s.admin,
    );
    expect(anyway.status, anyway.text).toBe(200);
    expect(anyway.json.status).toBe("approved");
    expect(anyway.json.overrideReason).toBe("Agreed surcharge");
    await vi.waitFor(async () => {
      const [audit] = await db
        .select({ action: auditLogTable.action })
        .from(auditLogTable)
        .where(
          and(
            eq(auditLogTable.workspaceId, s.workspaceId),
            eq(auditLogTable.action, "supplier_bill.override_approved"),
          ),
        );
      expect(audit).toBeTruthy();
    });
  });

  it("flags billing more than was received, within the quantity tolerance", async () => {
    const s = await scene();
    await s.tolerances("0", "10");
    const order = await s.released();
    await s.receive(order, "6");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });
    const line = `${s.bills}/${bill.id}/lines/${bill.lines[0].id}`;
    await s.request(s.owner, "PATCH", line, { quantity: "6.5" });
    expect((await s.step(bill.id, "match")).json.matchResult).toBe("ok");
    await s.request(s.owner, "PATCH", line, { quantity: "8" });
    const matched = await s.step(bill.id, "match");
    expect(matched.json.matchResult).toBe("mismatch");
    expect(matched.json.lines[0].matchProblems[0].code).toBe(
      "quantity_over_received",
    );
  });

  it("flags a line on a voided receipt", async () => {
    const s = await scene();
    const order = await s.released();
    const receipt = await s.receive(order, "6");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });
    await s.request(
      s.owner,
      "PATCH",
      `${s.bills}/${bill.id}/lines/${bill.lines[0].id}`,
      { receiptId: receipt.documentId },
    );
    await voidDocument({
      workspaceId: s.workspaceId,
      userId: s.owner.id,
      documentId: receipt.documentId,
      reason: "Wrong order",
    });
    const matched = await s.step(bill.id, "match");
    const codes = matched.json.lines[0].matchProblems.map(
      (problem: Json) => problem.code,
    );
    expect(codes).toContain("receipt_voided");
  });
});

describe("who approves", () => {
  it("never lets someone approve a bill they entered or changed", async () => {
    const s = await scene();
    const order = await s.released();
    await s.receive(order, "6");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });
    const path = `${s.bills}/${bill.id}`;
    await s.step(bill.id, "match");

    // Entered it: refused, also with a reason.
    expect((await s.ok(s.owner, "GET", path)).ownBill).toBe(true);
    for (const body of [{}, { overrideReason: "It is fine" }]) {
      const own = await s.step(bill.id, "approve", body);
      expect(own.status).toBe(403);
      expect(own.text).toContain("Ask someone else");
    }

    // Changed it, and someone else changed it later: still refused.
    const editor = await addWorkspaceMember(s.workspaceId, "admin");
    const line = `${path}/lines/${bill.lines[0].id}`;
    await s.ok(editor, "PATCH", line, { quantity: "5" });
    await s.ok(s.owner, "PATCH", line, { quantity: "6" });
    expect((await s.ok(editor, "GET", path)).ownBill).toBe(true);
    expect((await s.step(bill.id, "approve", {}, editor)).status).toBe(403);
    expect((await s.ok(s.owner, "GET", path)).status).toBe("draft");

    // Matching is not changing: the admin may match and approve.
    expect((await s.step(bill.id, "match", {}, s.admin)).status).toBe(200);
    expect((await s.ok(s.admin, "GET", path)).ownBill).toBe(false);
    const approved = await s.step(bill.id, "approve", {}, s.admin);
    expect(approved.status, approved.text).toBe(200);
  });

  it("lets the only person who may approve do it, on record", async () => {
    const s = await scene();
    const order = await s.released();
    await s.receive(order, "6");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });
    const path = `${s.bills}/${bill.id}`;
    await s.step(bill.id, "match");
    const seat = and(
      eq(workspaceUserTable.workspaceId, s.workspaceId),
      eq(workspaceUserTable.userId, s.admin.id),
    );
    const setAdminRole = (role: string) =>
      db.update(workspaceUserTable).set({ role }).where(seat);
    expect((await s.ok(s.owner, "GET", path)).selfApproval).toBe(
      "someone_else",
    );

    // Nobody else left, but a signature is asked: a second person is needed.
    await setAdminRole("member");
    await db.insert(workspaceSignatureSettingsTable).values({
      workspaceId: s.workspaceId,
      kinds: ["supplier_bill"],
    });
    expect((await s.ok(s.owner, "GET", path)).selfApproval).toBe("signature");
    await db.delete(workspaceSignatureSettingsTable);
    expect((await s.ok(s.owner, "GET", path)).selfApproval).toBe("only_you");

    // A second person has the right again: refused on the server.
    await setAdminRole("admin");
    expect((await s.step(bill.id, "approve")).status).toBe(403);

    await setAdminRole("member");
    const approved = await s.step(bill.id, "approve");
    expect(approved.status, approved.text).toBe(200);
    const history = await db
      .select({ action: recordEventTable.action })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, bill.id));
    expect(history.map((row) => row.action)).toEqual(
      expect.arrayContaining(["self_approved", "approved"]),
    );
    await settleAuditWrites();
    const audit = await db
      .select({ action: auditLogTable.action })
      .from(auditLogTable)
      .where(eq(auditLogTable.targetId, bill.id));
    expect(audit.map((row) => row.action).sort()).toEqual([
      "approval_policy.self_approved",
      "supplier_bill.approved",
    ]);
  });

  it("refuses an API key", async () => {
    const s = await scene();
    const order = await s.released();
    await s.receive(order, "6");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });
    const key = await createApiKey(s.admin);
    const path = `${s.bills}/${bill.id}`;
    // The key reads and matches for its owner, and can't approve.
    expect(
      (await s.request(null, "POST", `${path}/match`, {}, key.headers)).status,
    ).toBe(200);
    const refused = await s.request(
      null,
      "POST",
      `${path}/approve`,
      {},
      key.headers,
    );
    expect(refused.status).toBe(403);
    expect((await s.ok(s.owner, "GET", path)).status).toBe("matched");
  });

  it("signs what was approved, also when the bill changes meanwhile", async () => {
    const s = await scene();
    const password = "A-long-signing-pass-1";
    await db.insert(accountTable).values({
      id: randomUUID(),
      accountId: s.admin.id,
      providerId: "credential",
      userId: s.admin.id,
      password: await hashPassword(password),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db
      .insert(workspaceSignatureSettingsTable)
      .values({ workspaceId: s.workspaceId, kinds: ["supplier_bill"] });
    const order = await s.released();
    await s.receive(order, "6");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });
    const content = async () => {
      const [row] = await db
        .select()
        .from(supplierBillTable)
        .where(eq(supplierBillTable.id, bill.id));
      const lines = await db
        .select()
        .from(supplierBillLineTable)
        .where(eq(supplierBillLineTable.billId, bill.id))
        .orderBy(asc(supplierBillLineTable.position));
      if (!row) throw new Error("no bill");
      return billSignatureContent(row, lines);
    };

    const unsigned = await s.step(bill.id, "approve", {}, s.admin);
    expect(unsigned.status).toBe(400);
    expect(unsigned.json.code).toBe("SIGNATURE_REQUIRED");

    // The approval has checked the password and waits for the bill; only
    // then does the line change.
    await s.step(bill.id, "match", {}, s.admin);
    const before = contentHash(await content());
    let approving: ReturnType<typeof s.step> | undefined;
    await db.transaction(async (tx) => {
      await tx
        .select({ id: supplierBillTable.id })
        .from(supplierBillTable)
        .where(eq(supplierBillTable.id, bill.id))
        .for("update");
      approving = s.step(
        bill.id,
        "approve",
        { signature: { password, meaning: "approved" } },
        s.admin,
      );
      await waitForBlocked(1);
      await tx
        .update(supplierBillLineTable)
        .set({ quantity: "4", amount: "20" })
        .where(eq(supplierBillLineTable.billId, bill.id));
    });
    const approved = await approving;
    expect(approved?.status, approved?.text).toBe(200);
    expect(Number(approved?.json.lines[0].quantity)).toBe(4);

    const signatures = await db
      .select()
      .from(recordSignatureTable)
      .where(eq(recordSignatureTable.recordId, bill.id));
    expect(signatures).toHaveLength(1);
    expect(signatures[0]?.contentHash).toBe(contentHash(await content()));
    expect(signatures[0]?.contentHash).not.toBe(before);
  });

  it("matches two bills on one order line one after the other", async () => {
    const s = await scene();
    const order = await s.released();
    await s.receive(order, "6");
    const bills = [
      await s.billOf(order.lines[0].id, "6"),
      await s.billOf(order.lines[0].id, "6"),
    ];
    // Both approvals wait for the order before they look at what is billed.
    let approving: ReturnType<typeof s.step>[] = [];
    await db.transaction(async (tx) => {
      await tx
        .select({ id: purchaseOrderTable.id })
        .from(purchaseOrderTable)
        .where(eq(purchaseOrderTable.id, order.id))
        .for("update");
      approving = bills.map((bill) => s.step(bill.id, "approve", {}, s.admin));
      await waitForBlocked(2);
    });
    const results = await Promise.all(approving);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  });

  it("doesn't match a line that was taken off its order", async () => {
    const s = await scene();
    const order = await s.released();
    const bill = await s.billOf(order.lines[0].id, "6");
    // What removing an order line does to the bill's line.
    await db
      .update(supplierBillLineTable)
      .set({ orderLineId: null })
      .where(eq(supplierBillLineTable.billId, bill.id));
    const matched = await s.step(bill.id, "match");
    expect(matched.json.matchResult).toBe("mismatch");
    expect(matched.json.lines[0].matchProblems).toEqual([
      { code: "not_received" },
    ]);
  });
});

describe("tie-out and price variance", () => {
  it("adds up open receipts and bills ahead", async () => {
    const s = await scene();
    const first = await s.released();
    await s.receive(first, "6");
    const second = await s.released();
    await s.receive(second, "2");
    // Bill 4 of the first order's 6, and 3 of the second's 2.
    const { json: one } = await s.createBill({ orderIds: [first.id] });
    await s.request(
      s.owner,
      "PATCH",
      `${s.bills}/${one.id}/lines/${one.lines[0].id}`,
      { quantity: "4" },
    );
    await s.step(one.id, "match");
    const { json: two } = await s.createBill({ orderIds: [second.id] });
    await s.request(
      s.owner,
      "PATCH",
      `${s.bills}/${two.id}/lines/${two.lines[0].id}`,
      { quantity: "3" },
    );
    await s.step(two.id, "match");

    const tie = await s.ok(
      s.owner,
      "GET",
      `/finance/workspace/${s.workspaceId}/bill-tie-out`,
    );
    const byOrder = new Map(
      tie.rows.map((row: Json) => [row.orderId, row] as const),
    );
    expect(Number((byOrder.get(first.id) as Json).openReceipts)).toBe(10);
    expect(Number((byOrder.get(second.id) as Json).billsAhead)).toBe(5);
    const [total] = tie.totals;
    expect(total.currency).toBe("USD");
    expect(Number(total.receivedValue) - Number(total.billedValue)).toBeCloseTo(
      Number(total.openReceipts) - Number(total.billsAhead),
      6,
    );
    expect(Number(total.receivedValue)).toBe(40);
    expect(Number(total.billedValue)).toBe(35);
  });

  it("reports the variance of approved bills to cost readers in Costing", async () => {
    const s = await scene();
    const order = await s.released();
    await s.receive(order, "10");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });
    await s.request(
      s.owner,
      "PATCH",
      `${s.bills}/${bill.id}/lines/${bill.lines[0].id}`,
      { unitPrice: "4.5" },
    );
    const approved = await s.step(
      bill.id,
      "approve",
      { overrideReason: "Discount" },
      s.admin,
    );
    expect(approved.status, approved.text).toBe(200);
    const path = `/finance/workspace/${s.workspaceId}/price-variance`;
    const report = await s.ok(s.owner, "GET", path);
    expect(report.lines).toHaveLength(1);
    expect(Number(report.total)).toBe(-5);
    // A line without an item keeps no stock: its whole variance is used.
    expect(Number(report.lines[0].inStockShare)).toBe(0);
    expect(Number(report.lines[0].usedVariance)).toBe(-5);
    expect(Number(report.totalInStock)).toBe(0);
    expect(Number(report.totalUsed)).toBe(-5);
    // No cost:read: no variance.
    expect((await s.request(s.reader, "GET", path)).status).toBe(403);
    // Costing off: no variance either.
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "costing"),
        ),
      );
    expect((await s.request(s.owner, "GET", path)).status).toBe(403);
  });
});

describe("who may see and change bills", () => {
  it("follows supplier_bill permissions per role", async () => {
    const s = await scene();
    const order = await s.released();
    await s.receive(order, "6");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });

    // Admins hold every bill right by default.
    expect((await s.request(s.admin, "GET", s.bills)).status).toBe(200);
    expect((await s.step(bill.id, "match", {}, s.admin)).status).toBe(200);
    // Members and viewers hold none.
    for (const as of [s.member, s.viewer]) {
      expect((await s.request(as, "GET", s.bills)).status).toBe(403);
      expect((await s.createBill({ orderIds: [order.id] }, as)).status).toBe(
        403,
      );
    }
    // Readers read, and change nothing.
    expect(
      (await s.request(s.reader, "GET", `${s.bills}/${bill.id}`)).status,
    ).toBe(200);
    expect(
      (await s.createBill({ orderIds: [order.id] }, s.reader)).status,
    ).toBe(403);
    expect((await s.step(bill.id, "approve", {}, s.reader)).status).toBe(403);
    expect(
      (await s.step(bill.id, "void", { reason: "x" }, s.reader)).status,
    ).toBe(403);
    expect(
      (
        await s.request(
          s.reader,
          "GET",
          `/finance/workspace/${s.workspaceId}/bill-tie-out`,
        )
      ).status,
    ).toBe(200);
    // Another workspace's owner sees nothing.
    expect(
      (await s.request(s.stranger, "GET", `${s.bills}/${bill.id}`)).status,
    ).toBe(403);
  });

  it("closes bills while Purchasing is off", async () => {
    const s = await scene();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "purchasing"),
        ),
      );
    expect((await s.request(s.owner, "GET", s.bills)).status).toBe(403);
  });

  it("hides a bill on an order of a project the reader can't see", async () => {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    const order = await s.released({ projectId: project.id });
    await s.receive(order, "6");
    const { json: bill } = await s.createBill({ orderIds: [order.id] });
    expect(
      (await s.request(s.reader, "GET", `${s.bills}/${bill.id}`)).status,
    ).toBe(404);
    const list = await s.ok(s.reader, "GET", s.bills);
    expect(list.bills.map((row: Json) => row.id)).not.toContain(bill.id);
  });
});
