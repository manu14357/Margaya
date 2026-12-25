import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  siteTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import { type Json, purchasingScene } from "./helpers/purchasing";

// The supplier page's performance: deliveries for order readers, quality
// for Quality readers while the app is on, and the price variance of
// approved bills only for people who read bills and see purchase prices.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const s = await purchasingScene({
    apps: ["items", "purchasing", "quality"],
  });
  const { workspaceId } = s;
  const admin = await addWorkspaceMember(workspaceId, "admin");
  await db.insert(workspaceRoleTable).values([
    {
      workspaceId,
      role: "bill-reader",
      permission: JSON.stringify({
        supplier: ["read"],
        supplier_bill: ["read"],
      }),
    },
    {
      workspaceId,
      role: "bill-buyer",
      permission: JSON.stringify({
        supplier: ["read"],
        purchase_order: ["read", "update"],
        supplier_bill: ["read"],
      }),
    },
  ]);
  const billReader = await addWorkspaceMember(workspaceId, "bill-reader");
  const billBuyer = await addWorkspaceMember(workspaceId, "bill-buyer");
  const supplierId = await s.supplier("Acme");
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const orders = `${s.p}/orders`;
  const bills = `/finance/workspace/${workspaceId}/bills`;

  // Ten bolts at 5.00, due far ahead: received on time.
  const { id } = await s.ok(s.owner, "POST", orders, {
    supplierId,
    lines: [
      {
        description: "Bolts",
        quantity: "10",
        unitPrice: "5",
        requiredDate: "2099-12-31",
      },
    ],
  });
  await s.ok(s.owner, "POST", `${orders}/${id}/release`, {});
  const order: Json = await s.ok(s.owner, "GET", `${orders}/${id}`);
  await s.ok(s.owner, "POST", `${orders}/${id}/receive`, {
    siteId: site?.id,
    lines: [{ lineId: order.lines[0].id, quantity: "10" }],
  });
  // Billed at 4.50: 5.00 less than received.
  const bill: Json = await s.ok(s.owner, "POST", bills, {
    supplierId,
    orderIds: [id],
  });
  await s.ok(
    s.owner,
    "PATCH",
    `${bills}/${bill.id}/lines/${bill.lines[0].id}`,
    { unitPrice: "4.5" },
  );
  await s.ok(admin, "POST", `${bills}/${bill.id}/approve`, {
    overrideReason: "Discount",
  });
  return {
    ...s,
    admin,
    billReader,
    billBuyer,
    supplierId,
    path: `${s.p}/suppliers/${supplierId}/performance`,
    orders,
    siteId: site?.id,
  };
}

describe("supplier performance", () => {
  it("goes by the order's own date and the day the goods came", async () => {
    const s = await scene();
    const day = (ago: number) =>
      new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    // Both are wanted five days ago, on the order and not on its line.
    const arrive = async (postingDate: string) => {
      const { id } = await s.ok(s.owner, "POST", s.orders, {
        supplierId: s.supplierId,
        orderDate: day(20),
        requiredDate: day(5),
        lines: [{ description: "Nuts", quantity: "1", unitPrice: "1" }],
      });
      await s.ok(s.owner, "POST", `${s.orders}/${id}/release`, {});
      const order: Json = await s.ok(s.owner, "GET", `${s.orders}/${id}`);
      await s.ok(s.owner, "POST", `${s.orders}/${id}/receive`, {
        siteId: s.siteId,
        postingDate,
        lines: [{ lineId: order.lines[0].id, quantity: "1" }],
      });
    };
    await arrive(day(2));
    // Came in time, typed in today.
    await arrive(day(6));
    const { delivery } = await s.ok(s.owner, "GET", s.path);
    expect(delivery).toMatchObject({ dueLines: 3, onTimeLines: 2 });
  });

  it("adds up deliveries, quality and the price variance", async () => {
    const s = await scene();
    const card = await s.ok(s.owner, "GET", s.path);
    expect(card.months).toBe(12);
    expect(card.delivery).toMatchObject({
      receiptLines: 1,
      dueLines: 1,
      onTimeLines: 1,
      onTimeRate: 1,
    });
    expect(card.quality).toMatchObject({ ncrs: 0, scarsSent: 0 });
    expect(card.quality.score).toBe(100);
    expect(card.prices).toMatchObject({
      currency: "USD",
      billedLines: 1,
      varianceLines: 1,
      unconverted: 0,
    });
    expect(Number(card.prices.billedValue)).toBe(50);
    expect(Number(card.prices.variance)).toBe(-5);
    expect(card.prices.varianceRate).toBe(-0.1);

    const three = await s.ok(s.owner, "GET", `${s.path}?months=3`);
    expect(three.months).toBe(3);
    expect((await s.request(s.owner, "GET", `${s.path}?months=5`)).status).toBe(
      400,
    );
  });

  it("shows each part only to people who may see it", async () => {
    const s = await scene();
    // Members write orders, so they see prices, but read no bills.
    const member = await s.ok(s.member, "GET", s.path);
    expect(member.delivery).not.toBeNull();
    expect(member.prices).toBeNull();
    // Reading bills without seeing purchase prices: no variance, and no
    // deliveries without purchase_order:read.
    const reader = await s.ok(s.billReader, "GET", s.path);
    expect(reader.delivery).toBeNull();
    expect(reader.prices).toBeNull();
    expect(reader.quality).toBeNull();
    // Bills and prices: the variance.
    const buyer = await s.ok(s.billBuyer, "GET", s.path);
    expect(Number(buyer.prices.variance)).toBe(-5);
    expect(buyer.quality).toBeNull();
    // Another workspace's owner: refused; an unknown supplier: 404.
    expect((await s.request(s.stranger, "GET", s.path)).status).toBe(403);
    expect(
      (await s.request(s.owner, "GET", `${s.p}/suppliers/nope/performance`))
        .status,
    ).toBe(404);
  });

  it("leaves quality out while the Quality app is off", async () => {
    const s = await scene();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "quality"),
        ),
      );
    const card = await s.ok(s.owner, "GET", s.path);
    expect(card.quality).toBeNull();
    expect(card.delivery.onTimeLines).toBe(1);
  });
});
