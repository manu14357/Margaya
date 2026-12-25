import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  customerTable,
  projectTable,
  recordEventTable,
  salesInvoiceTable,
  salesOrderLineTable,
  salesOrderTable,
  workspaceCompanyProfileTable,
} from "../../apps/api/src/database/schema";
import { createDraftInvoice } from "../../apps/api/src/sales-invoice/service";
import { shiftDate } from "../../apps/api/src/utils/calendar-date";
import { withSafePosting } from "../../apps/api/src/utils/posting";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { resetTestDatabase } from "./helpers/database";
import { withoutIds } from "./helpers/leaks";
import type { Json } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";
import {
  sentSupplierOrderEmails,
  setSmtpConfiguredForTests,
  setSupplierOrderEmailFails,
} from "./mocks/email";

// Invoices end to end through the HTTP API: what an order has left to bill,
// sending, paying and voiding, and who sees a price.

beforeEach(async () => {
  await resetTestDatabase();
  sentSupplierOrderEmails.length = 0;
  setSmtpConfiguredForTests(true);
  setSupplierOrderEmailFails(false);
});

async function scene() {
  const s = await sellingScene();
  const customerId = await s.customer("Acme");
  const order = await s.newOrder(customerId, [
    { description: "Bracket", quantity: "10", unitPrice: "2.5", shipped: "4" },
    { description: "Freight", kind: "charge", quantity: "1", unitPrice: "30" },
  ]);
  const today = await workspaceToday(s.workspaceId);
  return { ...s, customerId, order, today };
}

describe("invoicing an order", () => {
  it("bills what left so far, and the charge once", async () => {
    const s = await scene();
    const id = await s.draft({ orderId: s.order.id });
    const invoice = await s.get(id);
    expect(invoice).toMatchObject({
      number: "INV-00001",
      status: "draft",
      customer: { name: "Acme" },
      contact: { name: "Ann Accounts" },
      order: { number: s.order.number },
      customerPo: "PO-77",
      taxPercent: "8.25",
      invoiceDate: s.today,
      dueDate: shiftDate(s.today, 14),
      subtotal: "40",
      tax: "3.3",
      total: "43.3",
    });
    expect(invoice.billTo).toContain("1 Main Road");
    expect(invoice.lines.map((line: Json) => line.quantity)).toEqual([
      "4",
      "1",
    ]);
    // Counted from the draft on, so a second draft bills nothing twice.
    expect(await s.invoiced(s.order.id)).toEqual([4, 1]);
    const again = await s.request(s.owner, "POST", s.invoices, {
      orderId: s.order.id,
    });
    expect(again.status).toBe(422);
    expect(s.codes(again)).toEqual(["nothing_to_invoice"]);
    const left = await s.ok(
      s.owner,
      "GET",
      `${s.invoices}/order-lines/${s.order.id}`,
    );
    expect(left.canInvoice).toBe(true);
    expect(left.lines.map((line: Json) => line.remainingQuantity)).toEqual([
      "6",
      "0",
    ]);
    expect(JSON.stringify(left)).not.toContain("rice");
  });

  it("bills an order in parts until its whole quantity is invoiced", async () => {
    const s = await scene();
    const [line] = s.order.lineIds;
    const part = (quantity: string, extra: Json = {}) =>
      s.request(s.owner, "POST", s.invoices, {
        orderId: s.order.id,
        orderLines: [{ orderLineId: line, quantity }],
        ...extra,
      });
    const first = await part("3");
    expect(first.status, first.text).toBe(200);
    expect((await part("7")).status).toBe(200);
    expect(await s.invoiced(s.order.id)).toEqual([10, 0]);
    // One more is over the order: refused with no tolerance set.
    const over = await part("1");
    expect(over.status).toBe(422);
    expect(s.codes(over)).toEqual(["over_invoice"]);
    expect(await s.invoiced(s.order.id)).toEqual([10, 0]);

    // Changing the first draft sends only the difference.
    const { lines } = await s.get(first.json.id);
    const path = `${s.invoices}/${first.json.id}/lines/${lines[0].id}`;
    expect(
      (await s.request(s.owner, "PATCH", path, { quantity: "4" })).status,
    ).toBe(422);
    const less = await s.ok(s.owner, "PATCH", path, { quantity: "1.5" });
    expect(less.lines[0].orderLine.invoicedQuantity).toBe("8.5");
    // Removing the line gives all of it back.
    await s.ok(s.owner, "DELETE", path);
    expect(await s.invoiced(s.order.id)).toEqual([7, 0]);
  });

  it("lets only one of two people bill the same pieces", async () => {
    const s = await scene();
    const bill = () =>
      s.request(s.owner, "POST", s.invoices, {
        orderId: s.order.id,
        orderLines: [{ orderLineId: s.order.lineIds[0], quantity: "6" }],
      });
    const results = await Promise.all([bill(), bill()]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 422]);
    expect(await s.invoiced(s.order.id)).toEqual([6, 0]);
  });

  it("lists the orders that still have something to bill", async () => {
    const s = await scene();
    const waiting = await s.newOrder(s.customerId, [
      { quantity: "5", unitPrice: "1" },
    ]);
    const short = await s.newOrder(s.customerId, [
      { quantity: "5", unitPrice: "1" },
    ]);
    await db
      .update(salesOrderLineTable)
      .set({ closedShortAt: new Date() })
      .where(eq(salesOrderLineTable.orderId, short.id));
    const toBill = async (query = "") => {
      const res = await s.ok(s.owner, "GET", `${s.invoices}/orders${query}`);
      return res.orders.map((order: Json) => [order.number, order.ready]);
    };
    expect(await toBill()).toEqual([
      [s.order.number, true],
      [waiting.number, false],
    ]);
    expect(await toBill(`?q=${waiting.number}`)).toEqual([
      [waiting.number, false],
    ]);
    await s.draft({ orderId: s.order.id });
    // Six brackets are still to go out, so it stays, but nothing is ready.
    expect(
      (await toBill()).map(([, ready]: [string, boolean]) => ready),
    ).toEqual([false, false]);
    expect(
      (await s.request(s.member, "GET", `${s.invoices}/orders`)).status,
    ).toBe(403);
  });

  it("refuses another order's line, a draft order and a missing one", async () => {
    const s = await scene();
    const other = await s.newOrder(s.customerId, [
      { quantity: "5", unitPrice: "1" },
    ]);
    const foreign = await s.request(s.owner, "POST", s.invoices, {
      orderId: s.order.id,
      orderLines: [{ orderLineId: other.lineIds[0], quantity: "1" }],
    });
    expect(foreign.status).toBe(400);
    await db
      .update(salesOrderTable)
      .set({ status: "draft" })
      .where(eq(salesOrderTable.id, other.id));
    const early = await s.request(s.owner, "POST", s.invoices, {
      orderId: other.id,
    });
    expect(early.status).toBe(409);
    const gone = await s.request(s.owner, "POST", s.invoices, {
      orderId: "nope",
    });
    expect(gone.status).toBe(404);
    const both = await s.request(s.owner, "POST", s.invoices, {
      orderId: s.order.id,
      customerId: s.customerId,
    });
    expect(both.status).toBe(400);
  });

  it("gives back what it billed when deleted or voided", async () => {
    const s = await scene();
    const draft = await s.draft({ orderId: s.order.id });
    const path = `${s.invoices}/${draft}`;
    expect((await s.request(s.owner, "DELETE", path)).status).toBe(204);
    expect(await s.invoiced(s.order.id)).toEqual([0, 0]);

    const id = await s.sent({ orderId: s.order.id });
    expect((await s.request(s.owner, "DELETE", `${s.invoices}/${id}`)).status)
      // A sent invoice is voided, never deleted.
      .toBe(409);
    const noReason = await s.act(id, "void", { reason: " " });
    expect(noReason.status).toBe(400);
    // An order that closed since can still take its invoice back.
    await db
      .update(salesOrderTable)
      .set({ status: "closed" })
      .where(eq(salesOrderTable.id, s.order.id));
    const voided = await s.act(id, "void", { reason: "Wrong price" });
    expect(voided.json).toMatchObject({
      status: "voided",
      voidReason: "Wrong price",
      allowedActions: [],
    });
    expect(await s.invoiced(s.order.id)).toEqual([0, 0]);
    const copy = await s.act(id, "copy", {});
    expect(copy.status).toBe(409);
    await db
      .update(salesOrderTable)
      .set({ status: "shipped" })
      .where(eq(salesOrderTable.id, s.order.id));
    const made = await s.act(id, "copy", {});
    expect(made.status, made.text).toBe(200);
    expect(await s.invoiced(s.order.id)).toEqual([4, 1]);
    // The copy stands, so the same pieces can't be copied once more.
    const [line] = s.order.lineIds;
    await db
      .update(salesOrderLineTable)
      .set({ quantity: "4" })
      .where(eq(salesOrderLineTable.id, line ?? ""));
    expect(s.codes(await s.act(id, "copy", {}))).toEqual([
      "over_invoice",
      "over_invoice",
    ]);
  });
});

describe("a draft", () => {
  it("bills a customer alone, at its prices", async () => {
    const s = await scene();
    const itemId = await s.item("BOLT");
    const res = await s.request(s.owner, "POST", s.invoices, {
      customerId: s.customerId,
      lines: [
        { itemId, quantity: "3" },
        { description: "Setup", quantity: "1", unitPrice: "100" },
        { description: "Deposit paid", quantity: "1", unitPrice: "-20.005" },
      ],
      idempotencyKey: "one-dialog-one-key",
    });
    expect(res.status, res.text).toBe(200);
    const again = await s.request(s.owner, "POST", s.invoices, {
      customerId: s.customerId,
      idempotencyKey: "one-dialog-one-key",
    });
    expect(again.json).toEqual(res.json);
    const invoice = await s.get(res.json.id);
    expect(invoice.lines[0]).toMatchObject({
      description: "BOLT name",
      unitCode: "EA",
      unitPrice: "0",
    });
    // Each line is rounded before the sum.
    expect(invoice.lines[2].amount).toBe("-20.01");
    expect(invoice.subtotal).toBe("79.99");

    const path = `${s.invoices}/${res.json.id}`;
    const patched = await s.ok(s.owner, "PATCH", path, {
      taxPercent: "0",
      invoiceDate: "2026-01-31",
      customerPo: " 4711 ",
      terms: null,
    });
    expect(patched).toMatchObject({
      taxPercent: "0",
      total: "79.99",
      invoiceDate: "2026-01-31",
      // The due day moves along, 14 days after.
      dueDate: "2026-02-14",
      customerPo: "4711",
      terms: null,
    });
    const bad = async (body: Json) =>
      (await s.request(s.owner, "PATCH", path, body)).status;
    expect(await bad({ dueDate: "2026-01-30" })).toBe(400);
    expect(await bad({ taxPercent: "101" })).toBe(400);
    expect(await bad({ invoiceDate: "2026-02-30" })).toBe(400);
    expect(await bad({ contactId: "of-nobody" })).toBe(400);

    const added = await s.ok(s.owner, "POST", `${path}/lines`, {
      description: "Credit",
      quantity: "1",
      unitPrice: "-79",
    });
    expect(added.total).toBe("0.99");
    const below = await s.request(s.owner, "POST", `${path}/lines`, {
      description: "Too much",
      quantity: "1",
      unitPrice: "-1",
    });
    expect(below.status).toBe(400);
    const defaults = await s.ok(
      s.owner,
      "GET",
      `${path}/line-defaults?itemId=${itemId}`,
    );
    expect(defaults).toMatchObject({
      description: "BOLT name",
      unitCode: "EA",
    });
  });

  it("doesn't start for a customer no longer in use", async () => {
    const s = await scene();
    const set = (status: "inactive" | "on_hold") =>
      db
        .update(customerTable)
        .set({ status })
        .where(eq(customerTable.id, s.customerId));
    await set("inactive");
    const refused = await s.request(s.owner, "POST", s.invoices, {
      customerId: s.customerId,
    });
    expect(refused.status).toBe(422);
    expect(s.codes(refused)).toEqual(["customer_inactive"]);
    // What already left is still owed.
    expect(
      (await s.request(s.owner, "POST", s.invoices, { orderId: s.order.id }))
        .status,
    ).toBe(200);
    await set("on_hold");
    expect(
      (
        await s.request(s.owner, "POST", s.invoices, {
          customerId: s.customerId,
        })
      ).status,
    ).toBe(200);
  });
});

describe("sending", () => {
  it("fixes what the invoice says", async () => {
    const s = await scene();
    const id = await s.draft({ customerId: s.customerId });
    const empty = await s.act(id, "send", {});
    expect(empty.status).toBe(422);
    expect(s.codes(empty)).toEqual(["invoice_empty"]);
    await s.ok(s.owner, "POST", `${s.invoices}/${id}/lines`, {
      description: "Free sample",
      quantity: "1",
      unitPrice: "0",
    });
    const zero = await s.act(id, "send", {});
    expect(zero.status).toBe(409);
    expect(s.codes(zero)).toEqual(["invoice_zero"]);
    const sent = await s.act(id, "send", {
      acknowledgedWarnings: ["invoice_zero"],
    });
    expect(sent.json).toMatchObject({ status: "sent", overdue: false });

    await db
      .update(customerTable)
      .set({ name: "Renamed" })
      .where(eq(customerTable.id, s.customerId));
    const [row] = await db
      .select({ snapshot: salesInvoiceTable.snapshot })
      .from(salesInvoiceTable)
      .where(eq(salesInvoiceTable.id, id));
    expect(row?.snapshot).toMatchObject({ customer: { name: "Acme" } });
    const edit = await s.request(s.owner, "PATCH", `${s.invoices}/${id}`, {
      customerPo: "x",
    });
    expect(edit.status).toBe(409);
    expect(edit.json).toMatchObject({ code: "STATUS_CONFLICT" });
  });

  it("emails the PDF once per dialog, and takes a failure back", async () => {
    const s = await scene();
    await db
      .insert(workspaceCompanyProfileTable)
      .values({ workspaceId: s.workspaceId, legalName: "Seller Inc" })
      .onConflictDoNothing();
    const id = await s.draft({ orderId: s.order.id });
    const start = await s.ok(s.owner, "GET", `${s.invoices}/${id}/email`);
    expect(start).toMatchObject({
      available: true,
      to: ["ann@customer.example"],
    });
    expect(start.subject).toContain("INV-00001");
    expect(`${start.subject}${start.message}`).not.toContain("43.3");
    const mail = (body: Json = {}) =>
      s.act(id, "email", {
        to: ["Ann@customer.example"],
        subject: start.subject,
        message: start.message,
        idempotencyKey: "dialog-number-one",
        ...body,
      });

    setSupplierOrderEmailFails(true);
    expect((await mail()).status).toBe(502);
    expect(await s.get(id)).toMatchObject({
      status: "draft",
      emailedAt: null,
      sentAt: null,
    });
    setSupplierOrderEmailFails(false);
    const ok = await mail();
    expect(ok.status, ok.text).toBe(200);
    expect((await mail()).json).toEqual({ sent: true, replayed: true });
    expect(sentSupplierOrderEmails).toHaveLength(1);
    const [letter] = sentSupplierOrderEmails;
    expect(letter?.to).toBe("ann@customer.example");
    expect(letter?.attachments[0]?.filename).toBe("INV-00001.pdf");
    expect(
      Buffer.from(letter?.attachments[0]?.content ?? "")
        .subarray(0, 5)
        .toString(),
    ).toBe("%PDF-");
    expect(await s.get(id)).toMatchObject({
      status: "sent",
      emailedTo: "ann@customer.example",
    });

    // A moment later, to the same people: asked first.
    const again = await mail({ idempotencyKey: "dialog-number-two" });
    expect(again.status).toBe(409);
    expect(s.codes(again)).toEqual(["recently_sent"]);
    setSmtpConfiguredForTests(false);
    const off = await mail({ idempotencyKey: "dialog-number-three" });
    expect(s.codes(off)).toEqual(["email_off"]);
    // Two failures and one success leave one "sent" event for the audit log.
    const audit = await db.select().from(auditLogTable);
    const entries = audit.filter((row) => row.action === "sales_invoice.sent");
    expect(entries).toHaveLength(1);
    expect(withoutIds(JSON.stringify(entries))).not.toContain("43.3");
  });

  it("is paid by hand, taken back, and then voided", async () => {
    const s = await scene();
    const id = await s.draft({ orderId: s.order.id });
    expect((await s.act(id, "pay", {})).status).toBe(409);
    await s.act(id, "send", {});
    const future = shiftDate(s.today, 1);
    expect((await s.act(id, "pay", { paidOn: future })).status).toBe(400);
    const paid = await s.act(id, "pay", { paidOn: s.today, note: "Wire" });
    expect(paid.json).toMatchObject({
      status: "paid",
      paidOn: s.today,
      paidNote: "Wire",
    });
    expect(paid.json.allowedActions).not.toContain("void");
    expect((await s.act(id, "void", { reason: "x" })).status).toBe(409);
    const back = await s.act(id, "unpay");
    expect(back.json).toMatchObject({ status: "sent", paidOn: null });
    // Two people at once: one of them does it.
    const both = await Promise.all([
      s.act(id, "pay", {}),
      s.act(id, "void", { reason: "Twice" }),
    ]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
    const history = await db
      .select()
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, id));
    // The entries' own words, not their times.
    const told = history.map(({ action, changes }) => ({ action, changes }));
    expect(withoutIds(JSON.stringify(told))).not.toMatch(/43\.3|2\.5/);
  });
});

describe("the list", () => {
  it("filters, sums what is owed and exports", async () => {
    const s = await scene();
    const late = await s.sent({ orderId: s.order.id });
    await db
      .update(salesInvoiceTable)
      .set({
        invoiceDate: shiftDate(s.today, -30),
        dueDate: shiftDate(s.today, -1),
      })
      .where(eq(salesInvoiceTable.id, late));
    const euro = await s.customer("Zulu", { currency: "EUR", taxPercent: "0" });
    const lines = [
      { description: "=Hours", quantity: "2", unitPrice: "0.335" },
    ];
    await s.sent({ customerId: euro, lines });
    await s.draft({ customerId: euro, lines });

    const list = async (query: string): Promise<Json> =>
      s.ok(s.owner, "GET", `${s.invoices}?${query}`);
    expect((await list("")).total).toBe(3);
    const overdue = await list("status=overdue");
    expect(overdue.invoices).toEqual([
      expect.objectContaining({ id: late, overdue: true, total: "43.3" }),
    ]);
    expect((await list("status=draft,overdue")).total).toBe(2);
    expect((await list(`orderId=${s.order.id}`)).total).toBe(1);
    expect((await list("q=zul")).total).toBe(2);
    expect((await list("q=bracket")).total).toBe(1);
    expect((await list(`q=${s.order.number}`)).total).toBe(1);
    expect((await list(`to=${shiftDate(s.today, -5)}`)).total).toBe(1);
    // The database adds up exactly as the page does.
    const byTotal = await list("sort=total");
    expect(byTotal.invoices.map((row: Json) => row.total)).toEqual([
      "0.67",
      "0.67",
      "43.3",
    ]);
    for (const row of byTotal.invoices) {
      expect((await s.get(row.id)).total).toBe(row.total);
    }

    expect(await s.ok(s.owner, "GET", `${s.invoices}/summary`)).toEqual({
      pricesHidden: false,
      currencies: [
        {
          currency: "EUR",
          openCount: 1,
          overdueCount: 0,
          open: "0.67",
          overdue: "0",
        },
        {
          currency: "USD",
          openCount: 1,
          overdueCount: 1,
          open: "43.3",
          overdue: "43.3",
        },
      ],
    });
    const one = await s.ok(
      s.owner,
      "GET",
      `${s.invoices}/summary?customerId=${euro}`,
    );
    expect(one.currencies).toHaveLength(1);

    const csv = await s.request(s.owner, "GET", `${s.invoices}/export`);
    expect(csv.headers.get("x-margaya-truncated")).toBe("false");
    const rows = csv.text.trim().split(/\r?\n/);
    expect(rows).toHaveLength(5);
    expect(csv.text).toContain("43.3");
    // A cell that looks like a formula is made harmless.
    expect(csv.text).not.toMatch(/(^|,)"?=Hours/m);
  });

  it("adds up every currency and discount as the page does", async () => {
    const s = await scene();
    const cases = [
      { currency: "JPY", unitPrice: "33.335", discountPercent: "12.5" },
      { currency: "KWD", unitPrice: "1.23456", discountPercent: "3.333" },
      { currency: "USD", unitPrice: "0.005", discountPercent: "0" },
      { currency: "USD", unitPrice: "-0.005", discountPercent: "0" },
    ];
    for (const { currency, ...line } of cases) {
      const id = await s.draft({
        customerId: s.customerId,
        currency,
        lines: [
          { description: "a", quantity: "3", ...line },
          { description: "b", quantity: "7.5", unitPrice: "19.99" },
        ],
      });
      const { invoices } = await s.ok(
        s.owner,
        "GET",
        `${s.invoices}?sort=-created&limit=1`,
      );
      expect(invoices[0].id).toBe(id);
      expect(invoices[0].total, currency).toBe((await s.get(id)).total);
    }
  });
});

describe("who may", () => {
  it("keeps invoices from members, guests and strangers", async () => {
    const s = await scene();
    const id = await s.draft({ orderId: s.order.id });
    for (const person of [s.member, s.viewer, s.stranger]) {
      for (const path of ["", "/summary", "/export", `/${id}`, `/${id}/pdf`]) {
        const res = await s.request(person, "GET", `${s.invoices}${path}`);
        expect([403, 404], path).toContain(res.status);
      }
      const write = await s.request(person, "POST", s.invoices, {
        orderId: s.order.id,
      });
      expect([403, 404]).toContain(write.status);
    }
    // Another workspace's owner can't reach it through their own workspace.
    const other = await sellingScene();
    const foreign = await other.request(
      other.owner,
      "GET",
      `${other.invoices}/${id}`,
    );
    expect(foreign.status).toBe(404);
    const theirs = await other.request(other.owner, "POST", other.invoices, {
      customerId: s.customerId,
    });
    expect(theirs.status).toBe(404);
  });

  it("hides every price from a role without the right", async () => {
    const s = await scene();
    const clerk = await s.role("clerk", {
      sales_invoice: ["create", "read", "update", "send"],
      customer: ["read"],
    });
    const id = await s.draft({ orderId: s.order.id }, clerk);
    const seen = await s.get(id, clerk);
    expect(seen).toMatchObject({
      pricesHidden: true,
      subtotal: null,
      tax: null,
      total: null,
    });
    expect(seen.lines[0]).toMatchObject({
      unitPrice: null,
      amount: null,
      discountPercent: null,
      quantity: "4",
    });
    expect((await s.get(id)).total).toBe("43.3");
    const list = await s.ok(clerk, "GET", `${s.invoices}?sort=total`);
    expect(list.invoices[0].total).toBeNull();
    const csv = await s.request(clerk, "GET", `${s.invoices}/export`);
    expect(withoutIds(csv.text)).not.toMatch(/43\.3|2\.5|8\.25/);

    const line = { description: "x", quantity: "1" };
    const path = `${s.invoices}/${id}/lines`;
    const priced = { ...line, unitPrice: "1" };
    expect((await s.request(clerk, "POST", path, priced)).status).toBe(403);
    expect((await s.request(clerk, "POST", path, line)).status).toBe(200);
    expect(
      (
        await s.request(clerk, "POST", s.invoices, {
          customerId: s.customerId,
          lines: [priced],
        })
      ).status,
    ).toBe(403);
    const mail = await s.act(
      id,
      "email",
      {
        to: ["a@b.example"],
        subject: "x",
        message: "x",
        idempotencyKey: "clerk-dialog",
      },
      clerk,
    );
    expect(mail.status).toBe(403);
    expect(sentSupplierOrderEmails).toHaveLength(0);
    // Sending it by hand shows nothing, so that is fine.
    const sent = await s.act(id, "send", {}, clerk);
    expect(sent.json).toMatchObject({ status: "sent", total: null });
    const summary = await s.ok(clerk, "GET", `${s.invoices}/summary`);
    expect(summary.currencies[0]).toMatchObject({ open: null, openCount: 1 });
  });

  it("bills a service job once, inside its project", async () => {
    const s = await scene();
    const project = await s.project();
    const job = await s.job(s.customerId, project.id);
    const bill = () =>
      withSafePosting(
        {
          workspaceId: s.workspaceId,
          userId: s.owner.id,
          scope: "test.job",
          recordType: "service_job",
          recordId: job.id,
          lock: async () => true,
        },
        (_, context) =>
          createDraftInvoice(context, {
            workspaceId: s.workspaceId,
            userId: s.owner.id,
            customerId: s.customerId,
            serviceJobId: job.id,
            currency: "USD",
            lines: [{ description: "Repair", quantity: "1", unitPrice: "90" }],
          }),
      );
    const { result } = await bill();
    await expect(bill()).rejects.toMatchObject({ status: 409 });
    expect((await s.act(result.id, "copy", {})).status).toBe(409);

    const biller = await s.role("biller", {
      sales_invoice: ["read", "update", "send"],
      sales_price: ["read"],
    });
    expect((await s.get(result.id, biller)).serviceJob.number).toBe(job.number);
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    for (const [method, path, body] of [
      ["GET", "", undefined],
      ["GET", "/pdf", undefined],
      ["PATCH", "", { customerPo: "x" }],
      ["POST", "/send", {}],
      ["DELETE", "", undefined],
    ] as const) {
      const res = await s.request(
        biller,
        method,
        `${s.invoices}/${result.id}${path}`,
        body,
      );
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    const list = await s.ok(biller, "GET", s.invoices);
    expect(list).toMatchObject({ invoices: [], total: 0 });
    await s.act(result.id, "send", {});
    const summary = await s.ok(biller, "GET", `${s.invoices}/summary`);
    expect(summary.currencies).toEqual([]);

    // Service alone is enough to send invoices; with both apps off, none.
    await s.appOff("sales");
    expect((await s.get(result.id)).status).toBe("sent");
    await s.appOff("service");
    const off = await s.request(s.owner, "GET", s.invoices);
    expect(off.status).toBe(403);
    expect(off.json).toMatchObject({ code: "APP_DISABLED" });
  });

  it("prints a PDF", async () => {
    const s = await scene();
    const id = await s.draft({ orderId: s.order.id });
    const pdf = await s.request(s.owner, "GET", `${s.invoices}/${id}/pdf`);
    expect(pdf.status, pdf.text.slice(0, 200)).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.headers.get("content-disposition")).toContain(
      "INV-00001-draft.pdf",
    );
  });
});
