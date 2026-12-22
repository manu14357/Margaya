import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  recordEventTable,
  salesInvoiceTable,
} from "../../apps/api/src/database/schema";
import { runContractBilling } from "../../apps/api/src/service-contract/billing";
import { resetTestDatabase } from "./helpers/database";
import type { Json } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// A service contract's recurring fee: planned periods, "invoice now", the
// hourly watch that drafts what is due, and what was invoiced so far.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const s = await sellingScene();
  const customerId = await s.customer("Acme", { taxPercent: "0" });
  const contracts = `/service/${s.workspaceId}/contracts`;
  const contract = async (body: Json, as = s.owner) =>
    s.request(as, "POST", contracts, {
      customerId,
      name: "Care plan",
      startsOn: "2026-01-01",
      ...body,
    });
  const read = (id: string, as = s.owner) =>
    s.request(as, "GET", `${contracts}/${id}`);
  const invoiceNow = (id: string, as = s.owner) =>
    s.request(as, "POST", `${contracts}/${id}/invoice`, {});
  return { ...s, customerId, contracts, contract, read, invoiceNow };
}

const fee = (nextBillingOn: string) => ({
  amount: "100",
  frequency: "monthly",
  nextBillingOn,
});

describe("contract fees", () => {
  it("plan the periods, invoice them now and count what was invoiced", async () => {
    const s = await scene();
    const made = await s.contract({
      endsOn: "2026-03-31",
      fee: fee("2026-01-01"),
    });
    expect(made.status, made.text).toBe(201);
    const id = made.json.id as string;
    expect(made.json).toMatchObject({
      fee: { amount: "100", currency: "USD", frequency: "monthly" },
      contractValue: "300",
      invoicedToDate: "0",
    });
    expect(made.json.plannedInvoices).toHaveLength(3);
    expect(made.json.allowedActions).toContain("invoice");

    const first = await s.invoiceNow(id);
    expect(first.status, first.text).toBe(200);
    const invoice = await s.get(first.json.invoiceId as string);
    expect(invoice.status).toBe("draft");
    expect(invoice.lines).toHaveLength(1);
    expect(Number((invoice.lines as Json[])[0]?.unitPrice)).toBe(100);

    let detail = (await s.read(id)).json;
    expect(detail.fee.nextBillingOn).toBe("2026-02-01");
    expect(detail.invoicedToDate).toBe("100");
    expect(detail.plannedInvoices).toHaveLength(2);
    expect(detail.invoices).toEqual([
      expect.objectContaining({
        number: first.json.number,
        periodStart: "2026-01-01",
        periodEnd: "2026-01-31",
      }),
    ]);

    expect((await s.invoiceNow(id)).status).toBe(200);
    const third = await s.invoiceNow(id);
    expect(third.status).toBe(200);
    detail = (await s.read(id)).json;
    expect(detail.plannedInvoices).toEqual([]);
    expect(detail.allowedActions).not.toContain("invoice");
    expect((await s.invoiceNow(id)).status).toBe(422);
    expect(detail.invoicedToDate).toBe("300");

    // A deleted draft and a voided invoice no longer count.
    await s.request(s.owner, "DELETE", `${s.invoices}/${third.json.invoiceId}`);
    expect(
      (await s.act(first.json.invoiceId as string, "send", {})).status,
    ).toBe(200);
    expect(
      (
        await s.act(first.json.invoiceId as string, "void", {
          reason: "Sent twice",
        })
      ).status,
    ).toBe(200);
    detail = (await s.read(id)).json;
    expect(detail.invoicedToDate).toBe("100");
    expect(detail.invoices).toHaveLength(2);

    // History says a period was invoiced, never for how much.
    const history = await db
      .select({
        action: recordEventTable.action,
        changes: recordEventTable.changes,
      })
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, id));
    const invoiced = history.filter((row) => row.action === "fee_invoiced");
    expect(invoiced).toHaveLength(3);
    expect(JSON.stringify(history)).not.toMatch(/"100"/);
  });

  it("are drafted by the hourly watch when their day comes", async () => {
    const s = await scene();
    const due = await s.contract({
      endsOn: "2026-02-28",
      fee: fee("2026-01-01"),
    });
    const later = await s.contract({ fee: fee("2999-01-01") });
    expect(due.status).toBe(201);
    const outcome = await runContractBilling(new Date());
    expect(outcome).toMatchObject({ degraded: false, invoices: 2 });
    expect((await s.read(due.json.id as string)).json.invoices).toHaveLength(2);
    expect((await s.read(later.json.id as string)).json.invoices).toHaveLength(
      0,
    );
    const drafts = await db
      .select({ createdBy: salesInvoiceTable.createdBy })
      .from(salesInvoiceTable)
      .where(eq(salesInvoiceTable.workspaceId, s.workspaceId));
    expect(drafts).toEqual([
      { createdBy: s.owner.id },
      { createdBy: s.owner.id },
    ]);
  });

  it("show and change only for people who see prices", async () => {
    const s = await scene();
    const reader = await s.role("contract reader", {
      service_contract: ["read", "create", "update"],
    });
    expect((await s.contract({ fee: fee("2026-01-01") }, reader)).status).toBe(
      403,
    );
    const made = await s.contract({ fee: fee("2026-01-01") });
    const id = made.json.id as string;
    const seen = (await s.read(id, reader)).json;
    expect(seen).toMatchObject({
      fee: null,
      contractValue: null,
      invoicedToDate: null,
      plannedInvoices: [],
      invoices: [],
    });
    expect(seen.allowedActions).not.toContain("invoice");
    const list = await s.request(reader, "GET", s.contracts);
    expect(list.json.contracts[0]).toMatchObject({ fee: null });
    // Invoicing also needs the right to make invoices.
    const pricer = await s.role("pricer", {
      service_contract: ["read", "update"],
      sales_price: ["read"],
    });
    expect((await s.invoiceNow(id, pricer)).status).toBe(403);
    expect((await s.invoiceNow(id, reader)).status).toBe(403);
    await s.appOff("sales");
    expect((await s.invoiceNow(id)).status).toBe(403);
    // Clearing the fee clears all of it.
    const cleared = await s.request(s.owner, "PATCH", `${s.contracts}/${id}`, {
      fee: null,
    });
    expect(cleared.status, cleared.text).toBe(200);
    expect(cleared.json.fee).toBeNull();
  });
});
