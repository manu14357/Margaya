import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  processTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  supplierTable,
  workOrderCostTable,
  workOrderOperationTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import { floorScene, ok } from "./helpers/production-floor";

// Outside work in the order's cost: receiving a supplier's operation charges
// its purchase line's price for the pieces received, and voiding or
// correcting the receipt takes that back.

beforeEach(async () => {
  await resetTestDatabase();
});

async function outsideScene() {
  const s = await floorScene();
  await db
    .insert(workspaceAppTable)
    .values({
      workspaceId: s.workspaceId,
      appKey: "purchasing",
      enabled: true,
      enabledBy: s.owner.id,
    })
    .onConflictDoNothing();
  const [process] = await db
    .insert(processTable)
    .values({ workspaceId: s.workspaceId, name: "Plating", type: "outside" })
    .returning();
  const [supplier] = await db
    .insert(supplierTable)
    .values({
      workspaceId: s.workspaceId,
      number: "SU-C1",
      name: "C Platers",
      currency: "USD",
      status: "active",
    })
    .returning();
  const processId = process?.id ?? "";
  const supplierId = supplier?.id ?? "";
  await db
    .update(workOrderOperationTable)
    .set({ processId })
    .where(eq(workOrderOperationTable.id, s.first.paint));
  await ok(
    await s.request(
      s.owner,
      "PUT",
      `/purchasing/${s.workspaceId}/suppliers/${supplierId}/processes/${processId}`,
      { unitPrice: "2.5", minimumPrice: "40" },
    ),
  );
  const sent = await ok(
    await s.request(
      s.owner,
      "POST",
      `/production/${s.workspaceId}/operations/${s.first.paint}/outside`,
      { supplierId },
    ),
  );
  const orders = `/purchasing/${s.workspaceId}/orders`;
  await ok(
    await s.request(
      s.owner,
      "POST",
      `${orders}/${sent.purchaseOrderId}/release`,
      {
        acknowledgedWarnings: ["item_draft", "price_missing", "no_items"],
      },
    ),
  );
  const [line] = await db
    .select()
    .from(purchaseOrderLineTable)
    .where(eq(purchaseOrderLineTable.orderId, sent.purchaseOrderId));
  const receive = async (quantity: string) =>
    (await ok(
      await s.request(
        s.owner,
        "POST",
        `${orders}/${sent.purchaseOrderId}/receive`,
        { siteId: s.siteId, lines: [{ lineId: line?.id, quantity }] },
      ),
    )) as { documentId: string };
  const outsideRows = () =>
    db
      .select()
      .from(workOrderCostTable)
      .where(
        and(
          eq(workOrderCostTable.workOrderId, s.first.id),
          eq(workOrderCostTable.kind, "outside"),
        ),
      );
  const costPath = `/production/${s.workspaceId}/orders/${s.first.id}/cost`;
  const outsideTotal = async () =>
    Number(
      (await ok(await s.request(s.owner, "GET", costPath))).totals.outside,
    );
  return { s, sent, line, receive, outsideRows, outsideTotal, costPath };
}

describe("outside work in the order's cost", () => {
  it("counts whole pieces, and goes out again once its order is cancelled", async () => {
    const { s, sent, line } = await outsideScene();
    const orders = `/purchasing/${s.workspaceId}/orders`;
    const half = await s.request(
      s.owner,
      "POST",
      `${orders}/${sent.purchaseOrderId}/receive`,
      { siteId: s.siteId, lines: [{ lineId: line?.id, quantity: "1.5" }] },
    );
    expect(half.status).toBe(400);
    const send = () =>
      s.request(
        s.owner,
        "POST",
        `/production/${s.workspaceId}/operations/${s.first.paint}/outside`,
        { supplierId: sentTo },
      );
    const [{ supplierId: sentTo } = { supplierId: "" }] = await db
      .select({ supplierId: purchaseOrderTable.supplierId })
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, sent.purchaseOrderId));
    expect((await send()).status).toBe(409);
    await ok(
      await s.request(
        s.owner,
        "POST",
        `${orders}/${sent.purchaseOrderId}/cancel`,
        { reason: "Plater is closed" },
      ),
    );
    const again = await ok(await send());
    expect(again.purchaseOrderId).not.toBe(sent.purchaseOrderId);
  });

  it("charges each receipt at the line's price and takes a void back", async () => {
    const { s, receive, outsideRows, outsideTotal, costPath } =
      await outsideScene();
    // 10 at 2.50 is 25, topped up to the 40 minimum: 4.00 a piece.
    const first = await receive("4");
    let rows = await outsideRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sourceType: "document_line",
      operationId: s.first.paint,
      currency: "USD",
    });
    expect(Number(rows[0]?.amount)).toBe(16);
    expect(Number(rows[0]?.quantity)).toBe(4);
    const [documentLine] = await db
      .select({ id: inventoryDocumentLineTable.id })
      .from(inventoryDocumentLineTable)
      .where(eq(inventoryDocumentLineTable.documentId, first.documentId));
    expect(rows[0]?.sourceId).toBe(documentLine?.id);

    const second = await receive("6");
    expect(await outsideTotal()).toBe(40);
    const summary = await ok(await s.request(s.owner, "GET", costPath));
    const paint = summary.operations.find(
      (operation: { id: string }) => operation.id === s.first.paint,
    );
    expect(Number(paint.amount)).toBe(40);
    expect(Number(summary.totals.charged)).toBeGreaterThanOrEqual(40);

    // Someone who may not see costs gets no figures.
    const operator = await addPerson(s.workspaceId, "C Olga", "operator");
    expect((await s.request(operator, "GET", costPath)).status).toBe(403);

    // Voiding the second receipt takes its 24 back; the first stands.
    await ok(
      await s.request(
        s.owner,
        "POST",
        `/inventory/${s.workspaceId}/documents/${second.documentId}/void`,
        { reason: "Wrong order" },
      ),
    );
    expect(await outsideTotal()).toBe(16);
    rows = await outsideRows();
    expect(rows.filter((row) => row.reversesId !== null)).toHaveLength(1);
  });

  it("takes back the corrected part of a receipt line", async () => {
    const { s, receive, outsideTotal } = await outsideScene();
    const receipt = await receive("5");
    expect(await outsideTotal()).toBe(20);
    const [documentLine] = await db
      .select({ id: inventoryDocumentLineTable.id })
      .from(inventoryDocumentLineTable)
      .where(eq(inventoryDocumentLineTable.documentId, receipt.documentId));
    await ok(
      await s.request(
        s.owner,
        "POST",
        `/inventory/${s.workspaceId}/documents/${receipt.documentId}/lines/${documentLine?.id}/correct`,
        { quantity: "2", note: "Counted again" },
      ),
    );
    expect(await outsideTotal()).toBe(8);
    const [document] = await db
      .select({ status: inventoryDocumentTable.status })
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.id, receipt.documentId));
    expect(document?.status).not.toBe("voided");
  });

  it("charges nothing for a line without a price", async () => {
    const { receive, outsideRows, line } = await outsideScene();
    await db
      .update(purchaseOrderLineTable)
      .set({ unitPrice: "0", setupPrice: "0" })
      .where(eq(purchaseOrderLineTable.id, line?.id ?? ""));
    await receive("3");
    expect(await outsideRows()).toHaveLength(0);
  });
});
