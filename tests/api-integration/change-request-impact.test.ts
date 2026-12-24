import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerTable,
  inventoryBalanceTable,
  itemTable,
  projectTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  salesOrderLineTable,
  salesOrderTable,
  supplierTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import { floorScene, type Json, ok } from "./helpers/production-floor";

// The open work a change request lands on: work orders that make or use an
// affected item, purchase and sales order lines still open, and stock on
// hand. Each part only for those with its read right while its app is on;
// purchase orders of hidden projects are counted, never named.

beforeEach(async () => {
  await resetTestDatabase();
});

async function impactScene() {
  const s = await floorScene();
  const { workspaceId } = s;
  await db.insert(workspaceAppTable).values(
    ["inventory", "purchasing", "sales"].map((appKey) => ({
      workspaceId,
      appKey: appKey as "sales",
      enabled: true,
      enabledBy: s.owner.id,
    })),
  );
  // A version change needs something to version: steel becomes made too.
  await db
    .update(itemTable)
    .set({ supply: "make" })
    .where(eq(itemTable.id, s.materialId));
  const [supplier] = await db
    .insert(supplierTable)
    .values({
      workspaceId,
      number: "SU-1",
      name: "Steel Co",
      currency: "USD",
      status: "active",
    })
    .returning();
  const purchase = async (number: string, projectId: string | null) => {
    const [order] = await db
      .insert(purchaseOrderTable)
      .values({
        workspaceId,
        number,
        supplierId: supplier?.id ?? "",
        currency: "USD",
        status: "released",
        shipToSiteId: s.siteId,
        requiredDate: "2030-01-10",
        projectId,
      })
      .returning();
    await db.insert(purchaseOrderLineTable).values({
      workspaceId,
      orderId: order?.id ?? "",
      kind: "item",
      itemId: s.materialId,
      quantity: "10",
      receivedQuantity: "4",
      conversionFactor: "10",
      unitPrice: "3.5",
    });
    return order?.id ?? "";
  };
  const poId = await purchase("PO-OPEN", null);
  const [customer] = await db
    .insert(customerTable)
    .values({ workspaceId, number: "CU-1", name: "Acme", currency: "USD" })
    .returning();
  const [sale] = await db
    .insert(salesOrderTable)
    .values({
      workspaceId,
      number: "SO-1",
      customerId: customer?.id ?? "",
      currency: "USD",
      status: "open",
      siteId: s.siteId,
      promisedDate: "2030-02-01",
    })
    .returning();
  await db.insert(salesOrderLineTable).values({
    workspaceId,
    orderId: sale?.id ?? "",
    itemId: s.itemId,
    description: "Bracket",
    quantity: "5",
    unitPrice: "99",
  });
  await db.insert(inventoryBalanceTable).values({
    workspaceId,
    itemId: s.materialId,
    siteId: s.siteId,
    onHand: "40",
  });

  const change = await ok(
    await s.request(
      s.owner,
      "POST",
      `/change-request/workspace/${workspaceId}`,
      {
        title: "Thicker steel",
        items: [
          { itemId: s.itemId, changeType: "version" },
          { itemId: s.materialId, changeType: "version" },
        ],
      },
    ),
  );
  const impact = async (as = s.owner) => {
    const res = await s.request(
      as,
      "GET",
      `/change-request/${change.id}/impact`,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    const body = (await res.json()) as Json;
    const of = (itemId: string) =>
      (body.items as Json[]).find((entry) => entry.item.id === itemId)
        ?.open as Json;
    return { body, bracket: of(s.itemId), steel: of(s.materialId) };
  };
  return { ...s, change, impact, poId, saleId: sale?.id ?? "", purchase };
}

describe("change request impact: open work", () => {
  it("lists open work orders, order lines and stock per affected item, with no prices", async () => {
    const s = await impactScene();
    const { body, bracket, steel } = await s.impact();

    expect(bracket.workOrders.rows).toEqual([
      expect.objectContaining({
        id: s.first.id,
        number: s.first.number,
        role: "makes",
        status: "released",
        quantity: "10",
      }),
    ]);
    expect(steel.workOrders.rows).toEqual([
      expect.objectContaining({ id: s.first.id, role: "uses" }),
    ]);
    // 6 of 10 boxes still to come, 10 a box: 60 in the item's unit.
    expect(steel.purchaseLines).toEqual({
      rows: [
        expect.objectContaining({
          orderId: s.poId,
          number: "PO-OPEN",
          supplierName: "Steel Co",
          quantity: "60",
          dueDate: "2030-01-10",
        }),
      ],
      more: 0,
    });
    expect(bracket.salesLines.rows).toEqual([
      expect.objectContaining({
        orderId: s.saleId,
        number: "SO-1",
        customerName: "Acme",
        quantity: "5",
        dueDate: "2030-02-01",
      }),
    ]);
    expect(steel.salesLines).toEqual({ rows: [], more: 0 });
    expect(steel.stock).toMatchObject({
      onHand: "40",
      sites: [{ siteId: s.siteId, name: "Main", onHand: "40" }],
    });
    expect(bracket.stock).toMatchObject({ onHand: "0", sites: [] });
    // Whole values only: random ids hold any two digits.
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/"(?:3\.5|99)(?:\.0*)?"|:(?:3\.5|99)[,}\]]/);
  });

  it("leaves out a part without its read right or while its app is off", async () => {
    const s = await impactScene();
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "engineer",
      permission: JSON.stringify({
        workspace: ["read"],
        project: ["read"],
        task: ["read"],
        item: ["read"],
        item_method: ["read"],
        change_request: ["read"],
        sales_order: ["read"],
      }),
    });
    const engineer = await addWorkspaceMember(s.workspaceId, "engineer");
    const asEngineer = await s.impact(engineer as never);
    expect(asEngineer.bracket).toMatchObject({
      workOrders: null,
      purchaseLines: null,
      stock: null,
    });
    expect(asEngineer.bracket.salesLines.rows).toHaveLength(1);

    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "sales"),
        ),
      );
    const off = await s.impact();
    expect(off.bracket.salesLines).toBeNull();
    expect(off.bracket.workOrders.rows).toHaveLength(1);
    expect((await s.impact(engineer as never)).bracket).toMatchObject({
      salesLines: null,
    });
  });

  it("counts a purchase order of a hidden project without naming it", async () => {
    const s = await impactScene();
    const { project: secret } = await createProjectFixture({
      workspaceId: s.workspaceId,
      name: "Secret",
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, secret.id));
    await s.purchase("PO-SECRET", secret.id);
    const member = await addWorkspaceMember(s.workspaceId, "member");

    const asMember = await s.impact(member as never);
    expect(asMember.steel.purchaseLines.rows).toHaveLength(1);
    expect(asMember.steel.purchaseLines.more).toBe(1);
    expect(JSON.stringify(asMember.body)).not.toContain("PO-SECRET");

    const asOwner = await s.impact();
    expect(
      (asOwner.steel.purchaseLines.rows as Json[]).map((row) => row.number),
    ).toEqual(["PO-OPEN", "PO-SECRET"]);
  });
});
