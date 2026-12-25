import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerTable,
  itemTable,
  priceListItemTable,
  priceListTable,
  salesInvoiceLineTable,
  salesOrderLineTable,
  taxCodeTable,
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

  it("gives back the tax the order charged, less the fee's", async () => {
    const s = await jobScene();
    const [part] = await db
      .insert(itemTable)
      .values({
        workspaceId: s.workspaceId,
        number: "P-2",
        kind: "part",
        name: "Taxed part",
        unitId: s.unitId,
      })
      .returning();
    const [code] = await db
      .insert(taxCodeTable)
      .values({
        workspaceId: s.workspaceId,
        code: "STD",
        name: "Standard",
        ratePercent: "20",
      })
      .returning();
    // The customer's own percent is another one than the order's.
    await db
      .update(customerTable)
      .set({ taxPercent: "0" })
      .where(eq(customerTable.id, s.acme));
    const order = await s.newOrder(
      s.acme,
      [
        {
          itemId: part?.id,
          quantity: "10",
          unitPrice: "40",
          discountPercent: "5",
          shipped: "10",
        },
        { description: "Hose", quantity: "1", unitPrice: "10", shipped: "1" },
      ],
      { taxPercent: "7.5" },
    );
    await db
      .update(salesOrderLineTable)
      .set({ taxCodeId: code?.id, taxRate: "20" })
      .where(eq(salesOrderLineTable.id, order.lineIds[0] ?? ""));

    const draft = await s.newReturn({
      customerId: s.acme,
      orderId: order.id,
      restockFeePercent: "10",
      lines: [{ itemId: part?.id, quantity: "2" }],
    });
    const one = `${s.returns}/${draft.id}`;
    const authorized = await s.ok(s.owner, "POST", `${one}/authorize`, {
      acknowledgedWarnings: ["item_draft"],
    });
    const lineId = authorized.lines[0].id;
    await s.ok(s.owner, "POST", `${one}/receive`, {
      lines: [{ lineId, quantity: "2" }],
    });
    await s.ok(s.owner, "POST", `${one}/lines/${lineId}/decide`, {
      disposition: "credit",
    });
    const note = await s.ok(s.owner, "POST", `${one}/credit-note`, {});
    const credit = await s.ok(
      s.owner,
      "GET",
      `/sales/${s.workspaceId}/invoices/${note.id}`,
    );
    // 2 at 38.00 back, 10% of 76.00 kept, 20% tax on the 68.40 between them.
    expect(credit).toMatchObject({
      kind: "credit_note",
      taxPercent: "7.5",
      subtotal: "-68.4",
      tax: "-13.68",
      total: "-82.08",
    });
  });

  it("credits an order in parts at what each of its lines was sold for", async () => {
    const s = await jobScene();
    const [taxed, small] = await db
      .insert(itemTable)
      .values(
        ["P-3", "P-4"].map((number) => ({
          workspaceId: s.workspaceId,
          number,
          kind: "part" as const,
          name: number,
          unitId: s.unitId,
        })),
      )
      .returning();
    const codes = await db
      .insert(taxCodeTable)
      .values(
        [
          ["STD", "20"],
          ["FREE", "0"],
        ].map(([code = "", ratePercent = ""]) => ({
          workspaceId: s.workspaceId,
          code,
          name: code,
          ratePercent,
        })),
      )
      .returning();
    const codeOf = (code: string) =>
      codes.find((row) => row.code === code)?.id ?? "";
    // The same item twice, taxed and tax-free, and one of odd cents at the
    // order's own 7.5%.
    const order = await s.newOrder(
      s.acme,
      [
        { itemId: taxed?.id, quantity: "3", unitPrice: "40", shipped: "3" },
        { itemId: taxed?.id, quantity: "5", unitPrice: "30", shipped: "5" },
        { itemId: small?.id, quantity: "5", unitPrice: "0.333", shipped: "5" },
      ],
      { taxPercent: "7.5" },
    );
    for (const [index, code, taxRate] of [
      [0, "STD", "20"],
      [1, "FREE", "0"],
    ] as const) {
      await db
        .update(salesOrderLineTable)
        .set({ taxCodeId: codeOf(code), taxRate })
        .where(eq(salesOrderLineTable.id, order.lineIds[index] ?? ""));
    }
    const credit = async (lines: Json[], restockFeePercent = "0") => {
      const draft = await s.newReturn({
        customerId: s.acme,
        orderId: order.id,
        restockFeePercent,
        lines,
      });
      const one = `${s.returns}/${draft.id}`;
      const back = await s.ok(s.owner, "POST", `${one}/authorize`, {
        acknowledgedWarnings: ["item_draft"],
      });
      const rows = back.lines as Json[];
      await s.ok(s.owner, "POST", `${one}/receive`, {
        lines: rows.map(({ id, quantity }) => ({ lineId: id, quantity })),
      });
      for (const { id } of rows) {
        await s.ok(s.owner, "POST", `${one}/lines/${id}/decide`, {
          disposition: "credit",
        });
      }
      const note = await s.ok(s.owner, "POST", `${one}/credit-note`, {});
      return s.ok(
        s.owner,
        "GET",
        `/sales/${s.workspaceId}/invoices/${note.id}`,
      );
    };
    const linesOf = (note: Json) =>
      (note.lines as Json[]).map((line) => [
        Number(line.quantity),
        Number(line.unitPrice),
        line.taxRate === null ? null : Number(line.taxRate),
      ]);

    // 2 of the 3 sold at 40: 80, and 20% tax.
    const first = await credit([{ itemId: taxed?.id, quantity: "2" }]);
    expect(first).toMatchObject({ subtotal: "-80", tax: "-16", total: "-96" });

    // Then 4 more: the last one at 40 and 3 of the tax-free ones at 30, with
    // 10% kept of each. 5 × 0.333 is 1.665, billed as 1.67 and so given back
    // as 1.67, less a fee of 0.17: 7.5% of 1.50 is 0.11.
    const second = await credit(
      [
        { itemId: taxed?.id, quantity: "4" },
        { itemId: small?.id, quantity: "5" },
      ],
      "10",
    );
    expect(linesOf(second)).toEqual([
      [1, -40, 20],
      [3, -30, 0],
      [5, -0.333, null],
      [1, 4, 20],
      [1, 9, 0],
      [1, 0.1665, null],
    ]);
    // 40 - 4 at 20% is 7.20, nothing on 90 - 9, 0.11 on 1.50.
    expect(second).toMatchObject({
      subtotal: "-118.5",
      tax: "-7.31",
      total: "-125.81",
    });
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
