import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import { inventoryDocumentTable } from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import type { Json } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// A customer's shipping method, delivery terms and carrier: new orders start
// with them, an order may change them, and each shipment starts with the
// order's and may say otherwise.

beforeEach(async () => {
  await resetTestDatabase();
});

const termsOf = (row: Json) => ({
  shippingMethod: row.shippingMethod,
  incoterm: row.incoterm,
  carrier: row.carrier,
});

async function scene() {
  const s = await sellingScene({ apps: ["items", "sales"] });
  const road = await s.customer("Northwind", {
    shippingMethod: "Road freight",
    incoterm: "DAP",
    carrier: "North Haulage",
  });
  const air = await s.customer("Southwind", {
    shippingMethod: "Air",
    incoterm: "FCA",
    carrier: "Sky Cargo",
  });
  const orders = `/sales/${s.workspaceId}/orders`;
  // The new order as the order page reads it.
  const create = async (body: Json) => {
    const { id } = await s.ok(s.owner, "POST", orders, {
      lines: [{ description: "Widget", quantity: "4", unitPrice: "5" }],
      ...body,
    });
    return s.ok(s.owner, "GET", `${orders}/${id}`);
  };
  return { ...s, road, air, orders, create };
}

describe("shipping terms on sales orders", () => {
  it("start with the customer's, follow a new customer and can be changed", async () => {
    const s = await scene();
    const first = await s.create({ customerId: s.road });
    expect(termsOf(first)).toEqual({
      shippingMethod: "Road freight",
      incoterm: "DAP",
      carrier: "North Haulage",
    });
    // What the request gives wins; the rest is the customer's.
    const given = await s.create({
      customerId: s.road,
      shippingMethod: "Courier",
      incoterm: null,
    });
    expect(termsOf(given)).toEqual({
      shippingMethod: "Courier",
      incoterm: null,
      carrier: "North Haulage",
    });

    const url = `${s.orders}/${first.id}`;
    const moved = await s.request(s.owner, "PATCH", url, {
      customerId: s.air,
    });
    expect(moved.status, moved.text).toBe(200);
    expect(termsOf(await s.ok(s.owner, "GET", url))).toEqual({
      shippingMethod: "Air",
      incoterm: "FCA",
      carrier: "Sky Cargo",
    });
    // Back to the first customer, keeping the carrier this edit names.
    await s.ok(s.owner, "PATCH", url, {
      customerId: s.road,
      carrier: "  Own truck ",
    });
    expect(termsOf(await s.ok(s.owner, "GET", url))).toEqual({
      shippingMethod: "Road freight",
      incoterm: "DAP",
      carrier: "Own truck",
    });

    const bad = await s.request(s.owner, "PATCH", url, { incoterm: "XYZ" });
    expect(bad.status).toBe(400);
    const viewer = await s.request(s.viewer, "PATCH", url, {
      incoterm: "FOB",
    });
    expect(viewer.status).toBe(403);
    expect((await s.ok(s.owner, "GET", url)).incoterm).toBe("DAP");
  });

  it("reach each shipment, which may say otherwise, and its packing slip", async () => {
    const s = await scene();
    const order = await s.create({ customerId: s.road });
    const url = `${s.orders}/${order.id}`;
    const confirmed = await s.request(s.owner, "POST", `${url}/confirm`, {
      acknowledgedWarnings: ["price_missing", "promised_date_missing"],
    });
    expect(confirmed.status, confirmed.text).toBe(200);
    // Still open: the terms change until the order is closed.
    await s.ok(s.owner, "PATCH", url, { incoterm: "FOB" });
    const lineId = (await s.ok(s.owner, "GET", url)).lines[0].id as string;

    const ship = async (body: Json) => {
      const res = await s.request(s.owner, "POST", `${url}/ship`, {
        lines: [{ lineId, quantity: "1" }],
        ...body,
      });
      expect(res.status, res.text).toBe(200);
      return res.json.documentId as string;
    };
    const plain = await ship({});
    const own = await ship({
      shippingMethod: "Courier",
      incoterm: null,
      carrier: "",
    });
    const stored = async (documentId: string) => {
      const [row] = await db
        .select()
        .from(inventoryDocumentTable)
        .where(eq(inventoryDocumentTable.id, documentId));
      return row ? termsOf(row as unknown as Json) : null;
    };
    expect(await stored(plain)).toEqual({
      shippingMethod: "Road freight",
      incoterm: "FOB",
      carrier: "North Haulage",
    });
    expect(await stored(own)).toEqual({
      shippingMethod: "Courier",
      incoterm: null,
      carrier: null,
    });
    const shipments = (await s.ok(s.owner, "GET", url)).shipments as Json[];
    expect(
      shipments
        .map((shipment) => termsOf(shipment))
        .sort((a, b) =>
          String(a.shippingMethod).localeCompare(b.shippingMethod),
        ),
    ).toEqual([
      { shippingMethod: "Courier", incoterm: null, carrier: null },
      {
        shippingMethod: "Road freight",
        incoterm: "FOB",
        carrier: "North Haulage",
      },
    ]);

    const slip = await s.request(
      s.owner,
      "GET",
      `${url}/shipments/${plain}/packing-slip`,
    );
    expect(slip.status, slip.text).toBe(200);
  });
});
