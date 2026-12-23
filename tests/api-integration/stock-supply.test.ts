import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  inventoryDocumentTable,
  inventoryLedgerTable,
  itemTable,
  projectMemberTable,
  siteTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { addDays } from "../../apps/api/src/planning/dates";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import { type Json, purchasingScene } from "./helpers/purchasing";

// Supply and demand on the stock list and an item's stock panel: use from
// the ledger (sent-back goods not counted), days of cover, what is on order,
// and the order figures only for people who read those orders.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const s = await purchasingScene({
    apps: ["items", "inventory", "purchasing"],
  });
  const { workspaceId } = s;
  await db.insert(workspaceRoleTable).values({
    workspaceId,
    role: "stock-reader",
    permission: JSON.stringify({ item: ["read"], stock: ["read"] }),
  });
  const stockReader = await addWorkspaceMember(workspaceId, "stock-reader");
  const itemId = await s.item("P-1");
  await db
    .update(itemTable)
    .set({ tracking: "quantity", revisionStatus: "released" })
    .where(eq(itemTable.id, itemId));
  const [main, east] = await db
    .insert(siteTable)
    .values([
      { workspaceId, code: "MAIN", name: "Main" },
      { workspaceId, code: "EAST", name: "East" },
    ])
    .returning();
  const inv = `/inventory/${workspaceId}`;
  const post = async (body: Json) => {
    const draft = await s.ok(s.owner, "POST", `${inv}/documents`, body);
    await s.ok(s.owner, "POST", `${inv}/documents/${draft.id}/post`, {});
    return draft.id as string;
  };
  const move = (kind: string, siteId: string, quantity: string) =>
    post({
      kind,
      siteId,
      lines: [
        kind === "receipt"
          ? { itemId, quantity, toBinId: null }
          : { itemId, quantity, fromBinId: null },
      ],
    });
  const today = await workspaceToday(workspaceId);

  await move("receipt", main?.id ?? "", "200");
  await move("receipt", east?.id ?? "", "50");
  // 30 used today and 60 two months ago: 90 in 90 days, 30 in 30.
  await move("shipment", main?.id ?? "", "30");
  const old = await move("shipment", main?.id ?? "", "60");
  await db
    .update(inventoryLedgerTable)
    .set({ postingDate: addDays(today, -60) })
    .where(eq(inventoryLedgerTable.documentId, old));
  // Ten sent back to the supplier: not use.
  const back = await move("shipment", main?.id ?? "", "10");
  await db
    .update(inventoryDocumentTable)
    .set({ sourceType: "supplier_return", sourceId: "return-1" })
    .where(eq(inventoryDocumentTable.id, back));

  const supplierId = await s.supplier("Acme");
  const order = async (quantity: string, projectId?: string) => {
    const { id } = await s.ok(s.owner, "POST", `${s.p}/orders`, {
      supplierId,
      shipToSiteId: main?.id,
      ...(projectId ? { projectId } : {}),
      lines: [
        { itemId, quantity, unitPrice: "2", requiredDate: addDays(today, -1) },
      ],
    });
    await s.ok(s.owner, "POST", `${s.p}/orders/${id}/release`, {});
    return id as string;
  };
  return {
    ...s,
    stockReader,
    itemId,
    main: main?.id ?? "",
    east: east?.id ?? "",
    today,
    order,
    list: `${inv}/stock/supply?itemIds=${itemId}`,
    item: `${inv}/stock/items/${itemId}/supply`,
  };
}

describe("stock supply", () => {
  it("counts use from the ledger and what is on order", async () => {
    const s = await scene();
    const orderId = await s.order("500");

    const list = await s.ok(s.owner, "GET", s.list);
    expect(list.items).toHaveLength(1);
    const row = list.items[0];
    expect(Number(row.available)).toBe(150);
    expect(Number(row.used30)).toBe(30);
    expect(Number(row.used90)).toBe(90);
    expect(Number(row.perDay30)).toBe(1);
    expect(Number(row.perDay90)).toBe(1);
    // 150 available at one a day.
    expect(row.daysOfCover).toBe(150);
    expect(Number(row.onOrder)).toBe(500);

    const item = await s.ok(s.owner, "GET", s.item);
    expect(item.weeks).toHaveLength(13);
    const weekly = item.weeks.reduce(
      (sum: number, week: Json) => sum + Number(week.used),
      0,
    );
    expect(weekly).toBe(90);
    expect(item.incoming).toEqual([
      expect.objectContaining({
        orderId,
        supplierName: "Acme",
        late: true,
      }),
    ]);
    expect(Number(item.incoming[0].quantity)).toBe(500);
  });

  it("filters by site", async () => {
    const s = await scene();
    await s.order("500");
    const east = await s.ok(s.owner, "GET", `${s.list}&siteId=${s.east}`);
    expect(Number(east.items[0].available)).toBe(50);
    expect(Number(east.items[0].used90)).toBe(0);
    expect(east.items[0].daysOfCover).toBeNull();
    // The order ships to Main.
    expect(Number(east.items[0].onOrder)).toBe(0);
  });

  it("leaves out order figures the reader may not see", async () => {
    const s = await scene();
    await s.order("500");
    const reader = await s.ok(s.stockReader, "GET", s.item);
    expect(Number(reader.used90)).toBe(90);
    expect(reader.onOrder).toBeNull();
    expect(reader.onWorkOrders).toBeNull();
    expect(reader.onSalesOrders).toBeNull();
    expect(reader.forecast).toBeNull();
    expect(reader.incoming).toBeNull();

    expect((await s.request(s.stranger, "GET", s.list)).status).toBe(403);
    const unknown = s.item.replace(s.itemId, "missing");
    expect((await s.request(s.owner, "GET", unknown)).status).toBe(404);
  });

  it("never names an order of a project hidden from the reader", async () => {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db
      .update(schema.projectTable)
      .set({ visibility: "restricted" })
      .where(eq(schema.projectTable.id, project.id));
    await db.insert(projectMemberTable).values({
      projectId: project.id,
      userId: s.owner.id,
      role: "member",
    });
    await s.order("500", project.id);

    const owner = await s.ok(s.owner, "GET", s.item);
    expect(owner.incoming).toHaveLength(1);
    const viewer = await s.ok(s.viewer, "GET", s.item);
    expect(viewer.incoming).toEqual([]);
    expect(
      await db
        .select()
        .from(projectMemberTable)
        .where(
          and(
            eq(projectMemberTable.projectId, project.id),
            eq(projectMemberTable.userId, s.viewer.id),
          ),
        ),
    ).toEqual([]);
  });

  it("rejects too many items in one call", async () => {
    const s = await scene();
    const ids = Array.from({ length: 251 }, (_, index) => `id${index}`);
    const path = s.list.replace(s.itemId, ids.join(","));
    expect((await s.request(s.owner, "GET", path)).status).toBe(400);
  });
});
