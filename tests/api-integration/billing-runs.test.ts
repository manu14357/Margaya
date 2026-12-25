import { createId } from "@paralleldrive/cuid2";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  billedCostTable,
  costEntryTable,
  serviceJobTable,
  taskTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import type { Json } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// Billing runs end to end: billable time and expenses of projects become
// draft invoices for a customer, each row once, and come back when the
// invoice is deleted or voided.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const s = await sellingScene({ apps: ["items", "sales", "costing"] });
  const { workspaceId, owner } = s;
  const customerId = await s.customer("Acme", { taxPercent: "0" });
  const pump = await s.project();
  const valve = await s.project();
  const cost = async (
    projectId: string,
    values: Partial<typeof costEntryTable.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(costEntryTable)
      .values({
        workspaceId,
        projectId,
        kind: "labour",
        sourceType: "time_entry",
        sourceId: createId(),
        userId: owner.id,
        entryDate: "2026-03-10",
        seconds: 3600,
        rateMinor: 5000,
        amountMinor: 5000,
        billable: true,
        billRateMinor: 9000,
        billAmountMinor: 9000,
        ...values,
      })
      .returning();
    return row as typeof costEntryTable.$inferSelect;
  };
  const w = `/costing/workspace/${workspaceId}`;
  const range = { from: "2026-03-01", to: "2026-03-31" };
  const preview = (projectIds: string[], as = owner) =>
    s.request(
      as,
      "GET",
      `${w}/billing/preview?customerId=${customerId}&projectIds=${projectIds.join(",")}&from=${range.from}&to=${range.to}`,
    );
  const bill = (
    projectIds: string[],
    split: "customer" | "project",
    as = owner,
    headers: Record<string, string> = {},
  ) =>
    s.request(
      as,
      "POST",
      `${w}/billing/runs`,
      { customerId, projectIds, split, ...range },
      headers,
    );
  return { ...s, customerId, pump, valve, cost, preview, bill };
}

describe("billing runs", () => {
  it("draft each billable row once, and free them when the invoice goes", async () => {
    const s = await scene();
    const labour = await s.cost(s.pump.id, {
      seconds: 5400,
      billAmountMinor: 13500,
    });
    await s.cost(s.pump.id, {
      kind: "expense",
      sourceType: "expense",
      seconds: null,
      rateMinor: null,
      billRateMinor: null,
      amountMinor: 2599,
      billAmountMinor: 2599,
      description: "Gaskets",
    });
    // Not billable, or outside the range: never billed.
    await s.cost(s.pump.id, { billable: false, billAmountMinor: null });
    await s.cost(s.pump.id, { entryDate: "2026-02-27" });
    await s.cost(s.valve.id);

    const seen = await s.preview([s.pump.id, s.valve.id]);
    expect(seen.status, seen.text).toBe(200);
    expect(seen.json).toMatchObject({ currency: "USD", rows: 3 });
    expect(Number(seen.json.total)).toBeCloseTo(250.99, 2);
    const pumpLines = (seen.json.projects as Json[]).find(
      (project) => project.id === s.pump.id,
    )?.lines as Json[];
    expect(pumpLines).toHaveLength(2);
    expect(pumpLines.find((line) => line.kind === "time")).toMatchObject({
      quantity: "1.50",
    });
    expect(
      Number(pumpLines.find((line) => line.kind === "time")?.unitPrice),
    ).toBe(90);

    const run = await s.bill([s.pump.id, s.valve.id], "project", s.owner, {
      "Idempotency-Key": "billing-run-one",
    });
    expect(run.status, run.text).toBe(200);
    const invoices = run.json.invoices as Json[];
    expect(invoices).toHaveLength(2);
    // A retry with the same key makes nothing new.
    const again = await s.bill([s.pump.id, s.valve.id], "project", s.owner, {
      "Idempotency-Key": "billing-run-one",
    });
    expect(again.json.invoices).toEqual(invoices);
    expect(await db.select().from(billedCostTable)).toHaveLength(3);

    const pumpInvoice = invoices.find((invoice) =>
      (invoice.projectIds as string[]).includes(s.pump.id),
    ) as Json;
    const valveInvoice = invoices.find((invoice) =>
      (invoice.projectIds as string[]).includes(s.valve.id),
    ) as Json;
    const draft = await s.get(pumpInvoice.id);
    expect(draft.status).toBe("draft");
    expect(draft.lines).toHaveLength(2);

    // Nothing is left to bill.
    expect((await s.preview([s.pump.id, s.valve.id])).json.rows).toBe(0);
    expect((await s.bill([s.pump.id], "customer")).status).toBe(422);

    // Deleting a draft frees its rows.
    const removed = await s.request(
      s.owner,
      "DELETE",
      `${s.invoices}/${valveInvoice.id}`,
    );
    expect(removed.status, removed.text).toBeLessThan(300);
    expect((await s.preview([s.valve.id])).json.rows).toBe(1);

    // Voiding a sent invoice frees them too.
    expect((await s.act(pumpInvoice.id, "send", {})).status).toBe(200);
    const voided = await s.act(pumpInvoice.id, "void", {
      reason: "Wrong rate",
    });
    expect(voided.status, voided.text).toBe(200);
    expect((await s.preview([s.pump.id])).json.rows).toBe(2);

    // Billed again, then the hour is corrected: the next run bills the
    // difference as a negative line and the new row.
    expect((await s.bill([s.pump.id], "customer")).status).toBe(200);
    await s.cost(s.pump.id, {
      seconds: -5400,
      amountMinor: -7500,
      billAmountMinor: -13500,
      reversesId: labour.id,
    });
    await s.cost(s.pump.id, { seconds: 3600, billAmountMinor: 9000 });
    const corrected = await s.preview([s.pump.id]);
    expect(corrected.json.rows).toBe(2);
    expect(Number(corrected.json.total)).toBeCloseTo(-45, 2);
    // A total below zero can't be an invoice.
    expect((await s.bill([s.pump.id], "customer")).status).toBe(400);
  });

  it("leaves the hours of a service job to the job's own invoice", async () => {
    const s = await scene();
    const [task] = await db
      .insert(taskTable)
      .values({ projectId: s.pump.id, title: "Repair", status: "to-do" })
      .returning();
    const taskId = task?.id ?? "";
    const [job] = await db
      .insert(serviceJobTable)
      .values({
        workspaceId: s.workspaceId,
        number: "SJ-00001",
        taskId,
        customerId: s.customerId,
        currency: "USD",
      })
      .returning();
    await s.cost(s.pump.id, { taskId });
    await s.cost(s.pump.id, {
      taskId,
      kind: "expense",
      sourceType: "expense",
      seconds: null,
      billRateMinor: null,
      billAmountMinor: 1200,
      description: "Parking",
    });
    await s.cost(s.pump.id);
    const seen = await s.preview([s.pump.id]);
    expect(seen.status, seen.text).toBe(200);
    expect(seen.json.rows).toBe(2);
    expect(Number(seen.json.total)).toBe(102);

    // A cancelled job is never invoiced, so its hours can be billed here.
    await db
      .update(serviceJobTable)
      .set({ status: "cancelled" })
      .where(eq(serviceJobTable.id, job?.id ?? ""));
    expect((await s.preview([s.pump.id])).json.rows).toBe(3);
  });

  it("keeps people without the rights, other workspaces and an app that is off out", async () => {
    const s = await scene();
    await s.cost(s.pump.id);
    expect((await s.preview([s.pump.id], s.member)).status).toBe(403);
    // Costs alone are not enough to make invoices.
    const counter = await s.role("counter", { cost: ["read"] });
    expect((await s.preview([s.pump.id], counter)).status).toBe(403);
    const biller = await s.role("biller", {
      cost: ["read"],
      sales_invoice: ["create"],
      sales_price: ["read"],
    });
    expect((await s.preview([s.pump.id], biller)).status).toBe(200);

    const other = await sellingScene({ apps: ["items", "sales", "costing"] });
    const stranger = await other.project();
    expect((await s.preview([stranger.id])).status).toBe(404);
    expect((await s.bill([stranger.id], "customer")).status).toBe(404);

    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    expect((await s.bill([s.pump.id], "customer", viewer)).status).toBe(403);
    await s.appOff("sales");
    expect((await s.preview([s.pump.id])).status).toBe(403);
    const rows = await db
      .select()
      .from(billedCostTable)
      .where(eq(billedCostTable.workspaceId, s.workspaceId));
    expect(rows).toHaveLength(0);
  });
});
