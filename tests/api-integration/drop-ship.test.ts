import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryBalanceTable,
  inventoryDocumentTable,
  projectTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  salesOrderLineTable,
} from "../../apps/api/src/database/schema";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import type { Json, User } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// Drop shipments: a sales line shipped by a supplier straight to the
// customer. "Ship from supplier" drafts the purchase order; recording the
// drop shipment books the receipt and the shipment together, with no stock
// moving; voiding either one voids both.

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
});

async function dropScene({ inventory = false } = {}) {
  const s = await sellingScene({
    apps: ["items", "sales", "purchasing", ...(inventory ? ["inventory"] : [])],
  });
  const { workspaceId, owner } = s;
  const acme = await s.customer("LAcme");
  const supplierId = await s.supplier("LSupply");
  const pump = await s.item("L-PUMP");
  const sales = `/sales/${workspaceId}/orders`;
  const purchasing = `/purchasing/${workspaceId}/orders`;
  const order = () =>
    s.newOrder(acme, [{ itemId: pump, quantity: "5", unitPrice: "40" }]);
  const shipFromSupplier = (orderId: string, lines: Json[], as: User = owner) =>
    s.request(as, "POST", `${sales}/${orderId}/drop-ship`, {
      supplierId,
      lines,
    });
  const release = async (purchaseOrderId: string) => {
    const res = await s.request(
      owner,
      "POST",
      `${purchasing}/${purchaseOrderId}/release`,
      { acknowledgedWarnings: ["item_draft", "price_missing"] },
    );
    expect(res.json, res.text).toEqual({ outcome: "released" });
  };
  /** A sales order of 5 pumps with all 5 on a released drop-ship order. */
  const shipped = async () => {
    const so = await order();
    const made = await shipFromSupplier(so.id, [{ lineId: so.lineIds[0] }]);
    expect(made.status, made.text).toBe(200);
    await release(made.json.purchaseOrderId);
    const po = await s.ok(
      owner,
      "GET",
      `${purchasing}/${made.json.purchaseOrderId}`,
    );
    return {
      so,
      poId: made.json.purchaseOrderId as string,
      poLineId: po.lines[0].id as string,
    };
  };
  const receive = (poId: string, lines: Json[], as: User = owner, extra = {}) =>
    s.request(as, "POST", `${purchasing}/${poId}/drop-ship/receive`, {
      lines,
      reference: "L-DN-1",
      ...extra,
    });
  const salesLine = async (id: string) =>
    (
      await db
        .select()
        .from(salesOrderLineTable)
        .where(eq(salesOrderLineTable.id, id))
    )[0];
  const purchaseLine = async (id: string) =>
    (
      await db
        .select()
        .from(purchaseOrderLineTable)
        .where(eq(purchaseOrderLineTable.id, id))
    )[0];
  const document = async (id: string) =>
    (
      await db
        .select()
        .from(inventoryDocumentTable)
        .where(eq(inventoryDocumentTable.id, id))
    )[0];
  const voidDocument = (id: string, as: User = owner) =>
    s.request(as, "POST", `/inventory/${workspaceId}/documents/${id}/void`, {
      reason: "L wrong delivery",
    });
  return {
    ...s,
    acme,
    supplierId,
    pump,
    sales,
    purchasing,
    order,
    shipFromSupplier,
    release,
    shipped,
    receive,
    salesLine,
    purchaseLine,
    document,
    voidDocument,
  };
}

describe("ship from supplier", () => {
  it("drafts a linked purchase order to the customer's address", async () => {
    const s = await dropScene();
    const so = await s.order();
    const made = await s.shipFromSupplier(so.id, [
      { lineId: so.lineIds[0], quantity: "3" },
    ]);
    expect(made.status, made.text).toBe(200);
    const [po] = await db
      .select()
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, made.json.purchaseOrderId));
    expect(po).toMatchObject({
      supplierId: s.supplierId,
      status: "draft",
      shipToSiteId: null,
    });
    expect(po?.shipToText).toContain("LAcme");
    const [line] = await db
      .select()
      .from(purchaseOrderLineTable)
      .where(eq(purchaseOrderLineTable.orderId, po?.id ?? ""));
    expect(line?.dropShipSalesOrderLineId).toBe(so.lineIds[0]);
    expect(Number(line?.quantity)).toBe(3);

    // Both orders show the link.
    const onSales = await s.ok(
      s.viewer,
      "GET",
      `${s.sales}/${so.id}/drop-ships`,
    );
    expect(onSales.lines).toEqual([
      expect.objectContaining({
        salesLineId: so.lineIds[0],
        orderId: po?.id,
        orderNumber: po?.number,
        outstanding: "3",
      }),
    ]);
    expect(onSales.canCreate).toBe(false);
    const onPurchase = await s.ok(
      s.owner,
      "GET",
      `${s.purchasing}/${po?.id}/drop-ships`,
    );
    expect(onPurchase.lines).toEqual([
      expect.objectContaining({
        lineId: line?.id,
        salesOrderId: so.id,
        salesOrderNumber: so.number,
      }),
    ]);

    // Only 2 are left: 3 more is too many.
    expect(
      (
        await s.shipFromSupplier(so.id, [
          { lineId: so.lineIds[0], quantity: "3" },
        ])
      ).status,
    ).toBe(422);
  });

  it("checks rights, apps and batch items", async () => {
    const s = await dropScene();
    const so = await s.order();
    const lines = [{ lineId: so.lineIds[0], quantity: "1" }];
    expect((await s.shipFromSupplier(so.id, lines, s.viewer)).status).toBe(403);
    const seller = await s.role("l_seller", {
      sales_order: ["create", "read", "update"],
      purchase_order: ["read"],
    });
    expect((await s.shipFromSupplier(so.id, lines, seller)).status).toBe(403);
    expect((await s.shipFromSupplier(so.id, lines, s.member)).status).toBe(200);

    const stranger = await addWorkspaceMember(s.workspaceId, "viewer");
    expect(
      (await s.request(stranger, "GET", `${s.sales}/${so.id}/drop-ships`))
        .status,
    ).toBe(200);
    expect(
      (await s.request(s.stranger, "GET", `${s.sales}/${so.id}/drop-ships`))
        .status,
    ).toBe(403);

    await s.appOff("purchasing");
    const off = await s.shipFromSupplier(so.id, lines);
    expect(off.status).toBe(403);
    expect(off.json.code).toBe("APP_DISABLED");
  });
});

describe("recording a drop shipment", () => {
  it("books the receipt and the shipment together, without stock", async () => {
    const s = await dropScene({ inventory: true });
    const { so, poId, poLineId } = await s.shipped();

    // The usual receipt is refused for a drop-ship line.
    const usual = await s.request(
      s.owner,
      "POST",
      `${s.purchasing}/${poId}/receive`,
      {
        lines: [{ lineId: poLineId, quantity: "1" }],
      },
    );
    expect(usual.status).toBeGreaterThanOrEqual(400);
    expect(usual.status).toBeLessThan(500);

    expect(
      (await s.receive(poId, [{ lineId: poLineId, quantity: "2" }], s.viewer))
        .status,
    ).toBe(403);
    const done = await s.receive(
      poId,
      [{ lineId: poLineId, quantity: "2" }],
      s.member,
    );
    expect(done.status, done.text).toBe(200);
    expect(done.json.shipments).toHaveLength(1);
    expect(Number((await s.salesLine(so.lineIds[0]))?.shippedQuantity)).toBe(2);
    expect(Number((await s.purchaseLine(poLineId))?.receivedQuantity)).toBe(2);

    const receipt = await s.document(done.json.receipt.documentId);
    const shipment = await s.document(done.json.shipments[0].documentId);
    expect(receipt).toMatchObject({
      kind: "receipt",
      sourceType: "purchase_order",
      sourceId: poId,
      status: "posted",
      linkedDocumentId: shipment?.id,
    });
    expect(shipment).toMatchObject({
      kind: "shipment",
      sourceType: "sales_order",
      sourceId: so.id,
      status: "posted",
      linkedDocumentId: receipt?.id,
    });
    // Nothing went through a bin.
    expect(
      await db
        .select()
        .from(inventoryBalanceTable)
        .where(eq(inventoryBalanceTable.itemId, s.pump)),
    ).toEqual([]);
    // The order lists it, and nothing of it can go back from our stock.
    const order = await s.ok(s.owner, "GET", `${s.purchasing}/${poId}`);
    expect(order.receipts).toEqual([
      expect.objectContaining({ id: receipt?.id, siteName: null }),
    ]);
    const { lines: returnable } = await s.ok(
      s.owner,
      "GET",
      `${s.purchasing}/${poId}/returnable`,
    );
    expect(returnable).toEqual([]);
    // Correcting one half alone is refused.
    const lines = await s.ok(
      s.owner,
      "GET",
      `/inventory/${s.workspaceId}/documents/${receipt?.id}`,
    );
    const correction = await s.request(
      s.owner,
      "POST",
      `/inventory/${s.workspaceId}/documents/${receipt?.id}/lines/${lines.lines[0].id}/correct`,
      { quantity: "1", reason: "L miscount" },
    );
    expect(correction.status).toBeGreaterThanOrEqual(400);
    expect(correction.status).toBeLessThan(500);
  });

  it("refuses an over-receipt and leaves both orders as they were", async () => {
    const s = await dropScene();
    const { so, poId, poLineId } = await s.shipped();
    const over = await s.receive(poId, [{ lineId: poLineId, quantity: "9" }]);
    expect(over.status).toBe(422);
    expect(Number((await s.salesLine(so.lineIds[0]))?.shippedQuantity)).toBe(0);
    expect(Number((await s.purchaseLine(poLineId))?.receivedQuantity)).toBe(0);
    expect(
      await db
        .select()
        .from(inventoryDocumentTable)
        .where(eq(inventoryDocumentTable.workspaceId, s.workspaceId)),
    ).toEqual([]);
  });

  it("voiding either document voids both and puts the quantities back", async () => {
    const s = await dropScene();
    const { so, poId, poLineId } = await s.shipped();
    const first = await s.receive(poId, [{ lineId: poLineId, quantity: "5" }]);
    expect(first.status, first.text).toBe(200);
    // Inventory is off: the order's documents can still be taken back.
    const voided = await s.voidDocument(first.json.shipments[0].documentId);
    expect(voided.status, voided.text).toBeLessThan(300);
    expect((await s.document(first.json.receipt.documentId))?.status).toBe(
      "voided",
    );
    expect((await s.document(first.json.shipments[0].documentId))?.status).toBe(
      "voided",
    );
    expect(Number((await s.salesLine(so.lineIds[0]))?.shippedQuantity)).toBe(0);
    expect(Number((await s.purchaseLine(poLineId))?.receivedQuantity)).toBe(0);

    // Again, voiding the receipt this time.
    const second = await s.receive(poId, [{ lineId: poLineId, quantity: "4" }]);
    expect(second.status, second.text).toBe(200);
    expect(
      (await s.voidDocument(second.json.receipt.documentId)).status,
    ).toBeLessThan(300);
    expect(
      (await s.document(second.json.shipments[0].documentId))?.status,
    ).toBe("voided");
    expect(Number((await s.salesLine(so.lineIds[0]))?.shippedQuantity)).toBe(0);
  });

  it("reads a purchase order of a hidden project as missing", async () => {
    const s = await dropScene();
    const { poId, poLineId } = await s.shipped();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    await db
      .update(purchaseOrderTable)
      .set({ projectId: project.id })
      .where(eq(purchaseOrderTable.id, poId));
    const outsider = await addWorkspaceMember(s.workspaceId, "member");
    expect(
      (await s.request(outsider, "GET", `${s.purchasing}/${poId}/drop-ships`))
        .status,
    ).toBe(404);
    expect(
      (await s.receive(poId, [{ lineId: poLineId, quantity: "1" }], outsider))
        .status,
    ).toBe(404);
  });

  it("keeps the purchase order from a seller who may not see it", async () => {
    const s = await dropScene();
    const { so, poId } = await s.shipped();
    const path = `${s.sales}/${so.id}/drop-ships`;
    const withheld = {
      salesLineId: so.lineIds[0],
      orderId: null,
      orderNumber: null,
      orderStatus: null,
      outstanding: "5",
    };
    const noPurchasing = await s.role("l_sales_only", {
      sales_order: ["read"],
    });
    const blind = await s.request(noPurchasing, "GET", path);
    expect(blind.status, blind.text).toBe(200);
    expect(blind.json).toMatchObject({
      lines: [withheld],
      canReadPurchaseOrders: false,
    });
    expect(blind.text).not.toContain(poId);

    // Read rights, but the order's project is hidden from them.
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    await db
      .update(purchaseOrderTable)
      .set({ projectId: project.id })
      .where(eq(purchaseOrderTable.id, poId));
    const outsider = await addWorkspaceMember(s.workspaceId, "member");
    const hidden = await s.request(outsider, "GET", path);
    expect(hidden.status, hidden.text).toBe(200);
    expect(hidden.json.lines).toEqual([withheld]);
    expect(hidden.text).not.toContain(poId);
    expect((await s.ok(s.owner, "GET", path)).lines[0].orderId).toBe(poId);
  });

  it("answers 403 while Sales is off", async () => {
    const s = await dropScene();
    const { poId, poLineId } = await s.shipped();
    await s.appOff("sales");
    const off = await s.receive(poId, [{ lineId: poLineId, quantity: "1" }]);
    expect(off.status).toBe(403);
    expect(off.json.code).toBe("APP_DISABLED");
  });
});
