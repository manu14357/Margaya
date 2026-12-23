import { and, eq, gt, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  costLayerTable,
  inventoryBalanceTable,
  inventorySiteSettingsTable,
  itemCostTable,
  itemTable,
  siteTable,
  workOrderCostTable,
  workOrderMaterialTable,
  workOrderTable,
} from "../../apps/api/src/database/schema";
import { fifoCostsOfLines } from "../../apps/api/src/finance/fifo";
import {
  getFinanceSettings,
  saveFinanceSettings,
} from "../../apps/api/src/finance/settings";
import { stockValuation } from "../../apps/api/src/finance/valuation";
import {
  type PostStockInput,
  postStock,
  reverseStock,
} from "../../apps/api/src/inventory/ledger";
import { postSourceDocument } from "../../apps/api/src/inventory-document/post-source";
import {
  recordPurchaseCost,
  setItemCost,
} from "../../apps/api/src/item-cost/service";
import { shiftDate } from "../../apps/api/src/utils/calendar-date";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import {
  checkOrder,
  releaseOrder,
} from "../../apps/api/src/work-order/lifecycle";
import { createWorkOrder } from "../../apps/api/src/work-order/service";
import { moveMaterial } from "../../apps/api/src/work-order-material/moves";
import { resetTestDatabase } from "./helpers/database";
import { posting, productionScene } from "./helpers/production";
import { jobScene } from "./helpers/service-jobs";

// First-in-first-out layers on the real stock ledger. After
// every step what is left in the layers is what is on hand, and the stock
// value is those layers at their cost.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene({ fifo = true } = {}) {
  const base = await productionScene({ apps: ["inventory", "costing"] });
  const { workspaceId, siteId, user, materialId: itemId } = base;
  const madeItemId = base.itemId;
  // Shipments may take this site below zero.
  await db
    .insert(inventorySiteSettingsTable)
    .values({ workspaceId, siteId, negativeStock: "allow" });
  const today = await workspaceToday(workspaceId);
  const method = (costingMethod: "fifo" | "average") =>
    saveFinanceSettings({
      workspaceId,
      userId: user.id,
      patch: { costingMethod },
    });
  if (fifo) await method("fifo");

  const move = (
    quantity: string,
    options: Partial<PostStockInput> & { siteId?: string } = {},
  ) =>
    posting(workspaceId, user.id, (context) =>
      postStock(context, {
        workspaceId,
        userId: user.id,
        postingDate: today,
        shortStock: "site",
        ...options,
        entries: [
          {
            itemId,
            siteId: options.siteId ?? siteId,
            binId: null,
            quantity,
            entryType: quantity.startsWith("-") ? "shipment" : "receipt",
          },
        ],
      }),
    );
  /** A purchase of `quantity` at `unitCost`, as a purchase order books it. */
  const buy = (
    quantity: string,
    unitCost: string,
    postingDate = today,
    /** Runs elsewhere once this posting's transaction has begun. */
    meanwhile?: () => Promise<unknown>,
  ) =>
    posting(workspaceId, user.id, async (context) => {
      if (meanwhile) {
        await context.tx.execute(sql`select now()`);
        await meanwhile();
      }
      const receipt = await postSourceDocument(context, {
        workspaceId,
        userId: user.id,
        kind: "receipt",
        siteId,
        postingDate,
        source: { type: "purchase_order", id: "test" },
        lines: [{ itemId, quantity, sourceLineId: "test" }],
        postStock: true,
      });
      await recordPurchaseCost(context, {
        workspaceId,
        userId: user.id,
        itemId,
        unitCost,
        currency: "USD",
        sourceId: "test",
        receiptKey: receipt.documentId,
        stocked: quantity,
      });
      return receipt;
    });
  const undo = (entryId: string) =>
    posting(workspaceId, user.id, (context) =>
      reverseStock(context, {
        workspaceId,
        userId: user.id,
        postingDate: today,
        source: { entryIds: [entryId] },
      }),
    );
  const layers = () =>
    db
      .select({
        remaining: sql<number>`${costLayerTable.remaining}::float`,
        unitCost: sql<number | null>`${costLayerTable.unitCost}::float`,
      })
      .from(costLayerTable)
      .where(
        and(
          eq(costLayerTable.itemId, itemId),
          gt(costLayerTable.remaining, "0"),
        ),
      )
      .orderBy(costLayerTable.receivedOn, costLayerTable.entryNumber);
  const itemCost = async () => {
    const [row] = await db
      .select({ unitCost: itemCostTable.unitCost })
      .from(itemCostTable)
      .where(eq(itemCostTable.itemId, itemId));
    return row ? Number(row.unitCost) : null;
  };
  /** Checks on hand, the layers and the stock value against each other. */
  const expectStock = async (onHand: number, value: number | null = null) => {
    const [balance] = await db
      .select({
        onHand: sql<number>`coalesce(sum(${inventoryBalanceTable.onHand}), 0)::float`,
      })
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.itemId, itemId));
    expect(balance?.onHand).toBe(onHand);
    const open = await layers();
    const fallback = await itemCost();
    expect(open.reduce((sum, layer) => sum + layer.remaining, 0)).toBe(
      Math.max(onHand, 0),
    );
    // Stock below zero has no layers; the report takes it off at the item's
    // cost.
    if (onHand < 0) return;
    const report = await stockValuation({ workspaceId, itemId });
    if (value === null) {
      expect(report.missingCost).toBe(1);
      expect(report.rows[0]?.value).toBeNull();
      return;
    }
    expect(report.missingCost).toBe(0);
    expect(
      open.reduce(
        (sum, layer) =>
          sum + layer.remaining * (layer.unitCost ?? fallback ?? Number.NaN),
        0,
      ),
    ).toBeCloseTo(value, 3);
    expect(Number(report.totalValue)).toBeCloseTo(value, 2);
  };
  return {
    ...base,
    itemId,
    madeItemId,
    today,
    method,
    move,
    buy,
    undo,
    layers,
    itemCost,
    expectStock,
  };
}

describe("stock below zero", () => {
  it("is covered by the next receipt, at that receipt's cost", async () => {
    const s = await scene();
    await s.buy("5", "4");
    await s.expectStock(5, 20);
    const shipped = await s.move("-10");
    await s.expectStock(-5);
    await s.buy("10", "6");
    // Five of the ten were gone already.
    expect(await s.layers()).toEqual([{ remaining: 5, unitCost: 6 }]);
    await s.expectStock(5, 30);
    await s.move("-3");
    await s.expectStock(2, 12);
    // The shipment is taken back: five at 4 return, and the five no layer
    // covered at what the shipment cost.
    await s.undo(shipped.entries[0]?.id ?? "");
    await s.expectStock(12, 52);
    await s.move("-12");
    await s.expectStock(0, 0);
  });

  it("stays below zero when the receipt is smaller", async () => {
    const s = await scene();
    await s.move("-10");
    await s.buy("4", "6");
    await s.expectStock(-6);
    await s.buy("10", "7");
    await s.expectStock(4, 28);
  });
});

describe("an item without a cost", () => {
  it("has no value until somebody enters one, never zero", async () => {
    const s = await scene();
    await s.move("10");
    expect(await s.layers()).toEqual([{ remaining: 10, unitCost: null }]);
    await s.expectStock(10, null);
    await s.move("-2");
    await s.expectStock(8, null);

    await setItemCost({
      workspaceId: s.workspaceId,
      userId: s.user.id,
      itemId: s.itemId,
      unitCost: "3",
      locked: false,
    });
    await s.expectStock(8, 24);
    // Later issues cost what was entered.
    const issue = await posting(s.workspaceId, s.user.id, async (context) => {
      const posted = await postSourceDocument(context, {
        workspaceId: s.workspaceId,
        userId: s.user.id,
        kind: "issue",
        siteId: s.siteId,
        postingDate: s.today,
        source: { type: "maintenance_order", id: "test" },
        lines: [{ itemId: s.itemId, quantity: "3", sourceLineId: "part" }],
        postStock: true,
      });
      const lineId = posted.lines[0]?.id ?? "";
      const costs = await fifoCostsOfLines(
        context.tx,
        s.workspaceId,
        [lineId],
        "USD",
      );
      return Number(costs.get(lineId));
    });
    expect(issue).toBe(3);
    await s.expectStock(5, 15);
    // A purchase moves the item's average, not what the old stock cost.
    await s.buy("5", "7");
    await s.expectStock(10, 50);
  });
});

describe("material that comes back", () => {
  it("returns to stock at what the work order is credited", async () => {
    const s = await scene();
    await s.buy("10", "4");
    await s.buy("20", "8");
    await s.expectStock(30, 200);
    const { id: orderId } = await posting(s.workspaceId, s.user.id, (context) =>
      createWorkOrder(context, {
        workspaceId: s.workspaceId,
        userId: s.user.id,
        itemId: s.madeItemId,
        quantity: "10",
      }),
    );
    const call = { workspaceId: s.workspaceId, orderId, userId: s.user.id };
    const { problems } = await checkOrder(call, { action: "release" });
    await releaseOrder({
      ...call,
      acknowledgedWarnings: problems.map((entry) => entry.code),
    });
    const [material] = await db
      .select({ id: workOrderMaterialTable.id })
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, orderId));
    const moveSteel = (direction: "out" | "in", quantity: string) =>
      posting(s.workspaceId, s.user.id, async (context) => {
        const [order] = await context.tx
          .select()
          .from(workOrderTable)
          .where(eq(workOrderTable.id, orderId))
          .for("update");
        if (!order) throw new Error("No order");
        return moveMaterial(context, {
          order,
          userId: s.user.id,
          direction,
          postingDate: s.today,
          lines: [{ materialId: material?.id ?? "", quantity }],
        });
      });
    const charged = async () => {
      const [row] = await db
        .select({
          amount: sql<number>`coalesce(sum(${workOrderCostTable.amount}), 0)::float`,
        })
        .from(workOrderCostTable)
        .where(
          and(
            eq(workOrderCostTable.workOrderId, orderId),
            eq(workOrderCostTable.kind, "material"),
          ),
        );
      return row?.amount;
    };

    // Ten at 4 and two at 8.
    await moveSteel("out", "12");
    expect(await charged()).toBeCloseTo(56, 3);
    await s.expectStock(18, 144);
    // A quarter comes back: 14 off the order, 14 into stock.
    await moveSteel("in", "3");
    expect(await charged()).toBeCloseTo(42, 3);
    await s.expectStock(21, 158);
    await moveSteel("in", "9");
    expect(await charged()).toBeCloseTo(0, 3);
    await s.expectStock(30, 200);
  });

  it("returns parts of a maintenance order at what they cost", async () => {
    const s = await scene();
    await s.buy("10", "4");
    await s.buy("10", "8");
    const part = (quantity: string, direction: "in" | "out") =>
      posting(s.workspaceId, s.user.id, (context) =>
        postSourceDocument(context, {
          workspaceId: s.workspaceId,
          userId: s.user.id,
          kind: "issue",
          siteId: s.siteId,
          postingDate: s.today,
          source: { type: "maintenance_order", id: "order" },
          lines: [
            { itemId: s.itemId, quantity, sourceLineId: "part", direction },
          ],
          postStock: true,
        }),
      );
    await part("5", "out");
    await s.expectStock(15, 100);
    // The item's average is 6; these five cost 4.
    await part("2", "in");
    await s.expectStock(17, 108);
    await part("3", "in");
    await s.expectStock(20, 120);
  });

  it("charges a service job what its parts cost, and gives that back", async () => {
    const s = await jobScene({ stock: true });
    const seal = await s.item("SEAL");
    const cost = (unitCost: string) =>
      setItemCost({
        workspaceId: s.workspaceId,
        userId: s.owner.id,
        itemId: seal,
        unitCost,
        locked: false,
      });
    await saveFinanceSettings({
      workspaceId: s.workspaceId,
      userId: s.owner.id,
      patch: { costingMethod: "fifo" },
    });
    await cost("4");
    await s.stockUp(seal, "10");
    await cost("8");
    await s.stockUp(seal, "10");
    const value = async () =>
      Number(
        (await stockValuation({ workspaceId: s.workspaceId, itemId: seal }))
          .totalValue,
      );
    expect(await value()).toBe(120);

    const { id } = await s.job();
    const { used } = await s.does(id, "parts", { itemId: seal, quantity: "4" });
    const lineId = used[0].id;
    const line = async () =>
      (await s.does(id, "GET costs")).lines.find(
        (entry: { lineId: string }) => entry.lineId === lineId,
      );
    // Four of the first ten, at 4, though the item costs 8 now.
    expect(Number((await line()).unitCost)).toBe(4);
    expect(await value()).toBe(104);
    await s.does(id, `parts/${lineId}/return`, { quantity: "1" });
    expect(Number((await line()).amount)).toBe(12);
    expect(await value()).toBe(108);
  });
});

describe("several people at once", () => {
  const waitForBlocked = (count: number) =>
    vi.waitFor(
      async () => {
        const { rows } = await db.execute<{ blocked: string }>(
          sql`select count(*) as blocked from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        );
        expect(Number(rows[0]?.blocked)).toBe(count);
      },
      { timeout: 15_000, interval: 50 },
    );

  it("opens earlier stock once when two first movements meet", async () => {
    const s = await scene({ fifo: false });
    const [other] = await db
      .insert(siteTable)
      .values({ workspaceId: s.workspaceId, code: "B", name: "B" })
      .returning();
    const otherId = other?.id ?? "";
    await s.buy("10", "4");
    await s.move("10", { siteId: otherId });
    await s.method("fifo");
    let moves: ReturnType<typeof s.move>[] = [];
    await db.transaction(async (tx) => {
      await tx
        .select({ id: itemTable.id })
        .from(itemTable)
        .where(eq(itemTable.id, s.itemId))
        .for("update");
      moves = [s.move("-1"), s.move("-2", { siteId: otherId })];
      await waitForBlocked(2);
    });
    await Promise.all(moves);
    await s.expectStock(17, 68);
    expect(await s.layers()).toHaveLength(2);
  });

  it("keeps both of two settings saved together", async () => {
    const s = await scene();
    const save = (patch: Parameters<typeof saveFinanceSettings>[0]["patch"]) =>
      saveFinanceSettings({
        workspaceId: s.workspaceId,
        userId: s.user.id,
        patch,
      });
    const before = await getFinanceSettings(s.workspaceId);
    await Promise.all([
      save({ budgetControl: "block" }),
      save({ billPriceTolerancePct: "2.5" }),
      save({ billQuantityTolerancePct: "1" }),
    ]);
    const after = await getFinanceSettings(s.workspaceId);
    expect(after).toMatchObject({
      costingMethod: "fifo",
      budgetControl: "block",
    });
    expect(Number(after.billPriceTolerancePct)).toBe(2.5);
    expect(Number(after.billQuantityTolerancePct)).toBe(1);
    expect(after.costingMethodSince).toEqual(before.costingMethodSince);
  });
});

describe("the average on a past day", () => {
  it("counts a receipt that began before the switch and posted after it", async () => {
    const s = await scene({ fifo: false });
    await s.buy("5", "7", s.today, () => s.method("fifo"));
    await setItemCost({
      workspaceId: s.workspaceId,
      userId: s.user.id,
      itemId: s.itemId,
      unitCost: "3",
      locked: false,
    });
    // Its own cost, not the item's.
    await s.expectStock(5, 35);
    await s.move("-1");
    await s.expectStock(4, 28);
  });

  it("counts a receipt's cost from the day its stock counts", async () => {
    const s = await scene({ fifo: false });
    await s.buy("10", "4", shiftDate(s.today, -10));
    await s.buy("10", "8", shiftDate(s.today, -5));
    const on = async (days: number) => {
      const report = await stockValuation({
        workspaceId: s.workspaceId,
        itemId: s.itemId,
        date: shiftDate(s.today, days),
      });
      expect(report.missingCost).toBe(0);
      return Number(report.totalValue);
    };
    expect(await on(-12)).toBe(0);
    expect(await on(-7)).toBe(40);
    expect(await on(-5)).toBe(120);
    expect(await on(0)).toBe(120);
  });
});
