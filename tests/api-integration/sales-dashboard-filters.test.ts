import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import { itemTable, salesOrderTable } from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import type { Json } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// The sales dashboard for one customer, with the newest orders and the
// orders assigned to the reader. No amounts in the lists.

beforeEach(async () => {
  await resetTestDatabase();
});

describe("the sales dashboard", () => {
  it("narrows to one customer and lists the newest and my orders", async () => {
    const s = await sellingScene({ apps: ["items", "sales"] });
    const { workspaceId, owner } = s;
    const north = await s.customer("Northwind");
    const south = await s.customer("Southwind");
    const itemId = await s.item("BOLT");
    await db
      .update(itemTable)
      .set({ revisionStatus: "released" })
      .where(eq(itemTable.id, itemId));
    const orders = `/sales/${workspaceId}/orders`;
    const order = async (customerId: string) =>
      (
        await s.ok(owner, "POST", orders, {
          customerId,
          lines: [{ itemId, quantity: "2", unitPrice: "3" }],
        })
      ).id as string;
    const mine = await order(north);
    const theirs = await order(south);
    const reader = await s.role("seller", {
      workspace: ["read"],
      item: ["read"],
      sales_order: ["read"],
    });
    await db
      .update(salesOrderTable)
      .set({ ownerId: owner.id })
      .where(eq(salesOrderTable.id, mine));
    await db
      .update(salesOrderTable)
      .set({ ownerId: reader.id })
      .where(eq(salesOrderTable.id, theirs));

    const all = await s.ok(owner, "GET", `/sales/${workspaceId}/dashboard`);
    expect(all.counts.draft).toBe(2);
    expect(all.recentOrders.map((row: Json) => row.id).sort()).toEqual(
      [mine, theirs].sort(),
    );
    expect(all.myOrders.map((row: Json) => row.id)).toEqual([mine]);
    expect(all.recentOrders[0]).not.toHaveProperty("total");

    const one = await s.ok(
      owner,
      "GET",
      `/sales/${workspaceId}/dashboard?customerId=${south}`,
    );
    expect(one.counts.draft).toBe(1);
    expect(one.recentOrders.map((row: Json) => row.id)).toEqual([theirs]);
    expect(one.myOrders).toEqual([]);

    const theirView = await s.ok(
      reader,
      "GET",
      `/sales/${workspaceId}/dashboard`,
    );
    expect(theirView.myOrders.map((row: Json) => row.id)).toEqual([theirs]);
  });

  it("stays shut to people without sales_order:read", async () => {
    const s = await sellingScene({ apps: ["items", "sales"] });
    const quoter = await s.role("quoter", {
      workspace: ["read"],
      item: ["read"],
      sales_quote: ["read"],
    });
    const res = await s.request(
      quoter,
      "GET",
      `/sales/${s.workspaceId}/dashboard?customerId=x`,
    );
    expect(res.status).toBe(403);
  });
});
