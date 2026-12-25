import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  notificationTable,
  salesInvoiceTable,
} from "../../apps/api/src/database/schema";
import {
  flagOverdueInvoicesOf,
  INVOICE_OVERDUE_TYPE,
  overdueAudience,
  runInvoiceOverdue,
} from "../../apps/api/src/sales-invoice/overdue";
import { shiftDate } from "../../apps/api/src/utils/calendar-date";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import { sellingScene } from "./helpers/sales-invoices";

// A sent invoice past its due day is flagged once and its maker and
// everyone with sales_invoice:update are told, with no amount in the notice.

beforeEach(async () => {
  await resetTestDatabase();
});

const line = { description: "Repair", quantity: "3", unitPrice: "41.37" };

async function scene() {
  const s = await sellingScene();
  const today = await workspaceToday(s.workspaceId);
  const customerId = await s.customer("Acme");
  const pastDue = async (as = s.owner, days = -5) => {
    const id = await s.draft({ customerId, lines: [line] }, as);
    const res = await s.act(id, "send", {});
    expect(res.status, res.text).toBe(200);
    await db
      .update(salesInvoiceTable)
      .set({
        invoiceDate: shiftDate(today, days - 30),
        dueDate: shiftDate(today, days),
      })
      .where(eq(salesInvoiceTable.id, id));
    return id;
  };
  const notices = () =>
    db
      .select()
      .from(notificationTable)
      .where(eq(notificationTable.type, INVOICE_OVERDUE_TYPE));
  return { ...s, today, customerId, pastDue, notices };
}

describe("overdue invoices", () => {
  it("flags each overdue invoice once and tells the maker and updaters", async () => {
    const s = await scene();
    const admin = await addWorkspaceMember(s.workspaceId, "admin");
    const maker = await s.role("biller", {
      customer: ["read"],
      sales_price: ["read"],
      sales_invoice: ["create", "read"],
    });
    const late = await s.pastDue(maker);
    // Not yet due, due today, a draft and a paid one: nobody is told.
    const notYet = await s.pastDue(s.owner, 3);
    await s.pastDue(s.owner, 0);
    await s.draft({ customerId: s.customerId, lines: [line] });
    const paid = await s.pastDue();
    expect((await s.act(paid, "pay", { paidOn: s.today })).status).toBe(200);

    expect(await flagOverdueInvoicesOf(s.workspaceId, s.today)).toBe(1);
    const sent = await s.notices();
    expect(sent.map((notice) => notice.userId).sort()).toEqual(
      [s.owner.id, admin.id, maker.id].sort(),
    );
    // The member and viewer may not update invoices.
    expect(sent.map((notice) => notice.userId)).not.toContain(s.member.id);
    expect(sent.map((notice) => notice.userId)).not.toContain(s.viewer.id);
    expect(withoutIds(JSON.stringify(sent))).not.toMatch(/41\.37|124\.11|134/);
    const [notice] = sent;
    expect(notice?.eventData).toMatchObject({
      salesInvoiceId: late,
      customerName: "Acme",
    });

    // Once only.
    expect(await flagOverdueInvoicesOf(s.workspaceId, s.today)).toBe(0);
    expect(await s.notices()).toHaveLength(3);
    const [row] = await db
      .select()
      .from(salesInvoiceTable)
      .where(eq(salesInvoiceTable.id, late));
    expect(row?.overdueNoticedAt).toBeInstanceOf(Date);
    const [future] = await db
      .select()
      .from(salesInvoiceTable)
      .where(eq(salesInvoiceTable.id, notYet));
    expect(future?.overdueNoticedAt).toBeNull();
  });

  it("counts one flag when two runs meet", async () => {
    const s = await scene();
    await s.pastDue();
    const results = await Promise.all([
      flagOverdueInvoicesOf(s.workspaceId, s.today),
      flagOverdueInvoicesOf(s.workspaceId, s.today),
    ]);
    expect(results.reduce((sum, count) => sum + count, 0)).toBe(1);
    // The owner holds sales_invoice:update and made it: one notice.
    expect(await s.notices()).toHaveLength(1);
  });

  it("runs through the scheduler entry, and not while Sales is off", async () => {
    const s = await scene();
    await s.pastDue();
    await s.appOff("sales");
    expect((await runInvoiceOverdue()).flagged).toBe(0);
    expect(await s.notices()).toHaveLength(0);
  });

  it("tells a maker only while they may read invoices", () => {
    expect(overdueAudience("maker", ["admin"], ["admin", "maker"])).toEqual([
      "admin",
      "maker",
    ]);
    expect(overdueAudience("gone", ["admin"], ["admin"])).toEqual(["admin"]);
    expect(overdueAudience("admin", ["admin"], ["admin"])).toEqual(["admin"]);
    expect(overdueAudience(null, [], [])).toEqual([]);
  });
});
