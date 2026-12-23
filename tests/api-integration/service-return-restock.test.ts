import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerTable,
  itemTable,
  priceListItemTable,
  priceListTable,
  salesInvoiceLineTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import type { Json } from "./helpers/purchasing";
import { jobScene } from "./helpers/service-jobs";

// The reasons a return line offers and the restocking fee a return's credit
// note keeps back, through the HTTP API.

beforeEach(async () => {
  await resetTestDatabase();
});

describe("return reasons and restocking fee", () => {
  it("keeps a reasons list and a default fee in the Service settings", async () => {
    const s = await jobScene();
    const settings = `/service/${s.workspaceId}/settings`;
    const saved = await s.ok(s.owner, "PATCH", settings, {
      returnReasons: ["Arrived damaged", "Wrong part"],
      restockFeePercent: "15",
    });
    expect(saved).toMatchObject({
      returnReasons: ["Arrived damaged", "Wrong part"],
      restockFeePercent: "15",
    });
    // Members read the list; changing it is for those who manage settings.
    expect((await s.ok(s.member, "GET", settings)).returnReasons).toEqual([
      "Arrived damaged",
      "Wrong part",
    ]);
    expect(
      (
        await s.request(s.member, "PATCH", settings, {
          restockFeePercent: "5",
        })
      ).status,
    ).toBe(403);
    for (const body of [
      { returnReasons: ["Wrong part", "wrong part"] },
      { restockFeePercent: "101" },
      { restockFeePercent: "-1" },
      { restockFeePercent: "5.555" },
    ]) {
      expect((await s.request(s.owner, "PATCH", settings, body)).status).toBe(
        400,
      );
    }
  });

  it("starts a return with the fee and keeps it back on the credit note", async () => {
    const s = await jobScene();
    await s.ok(s.owner, "PATCH", `/service/${s.workspaceId}/settings`, {
      restockFeePercent: "15",
    });
    const [part] = await db
      .insert(itemTable)
      .values({
        workspaceId: s.workspaceId,
        number: "P-1",
        kind: "part",
        name: "Pump part",
        unitId: s.unitId,
      })
      .returning();
    const [customer] = await db
      .select({ currency: customerTable.currency })
      .from(customerTable)
      .where(eq(customerTable.id, s.acme));
    const [list] = await db
      .insert(priceListTable)
      .values({
        workspaceId: s.workspaceId,
        name: "Default",
        currency: customer?.currency ?? "USD",
        isDefault: true,
      })
      .returning();
    await db.insert(priceListItemTable).values({
      workspaceId: s.workspaceId,
      priceListId: list?.id ?? "",
      itemId: part?.id ?? "",
      unitPrice: "40",
    });

    const draft = await s.newReturn({
      customerId: s.acme,
      lines: [
        {
          itemId: part?.id,
          description: "Pump part",
          quantity: "2",
          reason: "Arrived damaged",
        },
      ],
    });
    expect(draft).toMatchObject({ restockFeePercent: "15" });
    expect(draft.lines[0]).toMatchObject({ reason: "Arrived damaged" });
    const one = `${s.returns}/${draft.id}`;
    expect(
      (await s.request(s.owner, "PATCH", one, { restockFeePercent: "120" }))
        .status,
    ).toBe(400);
    const changed = await s.ok(s.owner, "PATCH", one, {
      restockFeePercent: "10",
    });
    expect(changed.restockFeePercent).toBe("10");

    const authorized = await s.ok(s.owner, "POST", `${one}/authorize`, {});
    const [line] = authorized.lines as Json[];
    await s.ok(s.owner, "POST", `${one}/receive`, {
      lines: [{ lineId: line?.id, quantity: "2" }],
    });
    await s.ok(s.owner, "POST", `${one}/lines/${line?.id}/decide`, {
      disposition: "credit",
    });
    const note = await s.ok(s.owner, "POST", `${one}/credit-note`, {});
    const lines = await db
      .select()
      .from(salesInvoiceLineTable)
      .where(eq(salesInvoiceLineTable.invoiceId, note.id))
      .orderBy(asc(salesInvoiceLineTable.position));
    expect(
      lines.map((row) => [
        row.description,
        Number(row.quantity),
        Number(row.unitPrice),
      ]),
    ).toEqual([
      ["Pump part", 2, -40],
      ["Restocking fee (10%)", 1, 8],
    ]);
    const history = await s.ok(
      s.owner,
      "GET",
      `/workspace/${s.workspaceId}/records/service_return/${draft.id}/history`,
    );
    const events = (history.events ?? history.items) as Json[];
    expect(
      events.find((event) => event.action === "credit_note_made")?.changes,
    ).toMatchObject({ restockFeePercent: "10" });
    expect(
      events.find((event) => event.action === "updated")?.changes,
    ).toMatchObject({ restockFeePercent: { from: "15", to: "10" } });
  });

  it("makes no fee line without a fee", async () => {
    const s = await jobScene();
    const draft = await s.newReturn({
      customerId: s.acme,
      lines: [{ description: "Seal", quantity: "1" }],
    });
    expect(draft.restockFeePercent).toBe("0");
  });
});
