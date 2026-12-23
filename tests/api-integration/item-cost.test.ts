import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  itemCostTable,
  recordEventTable,
} from "../../apps/api/src/database/schema";
import { recordPurchaseCost } from "../../apps/api/src/item-cost/service";
import { runWrite } from "../../apps/api/src/rfq/run";
import { resetTestDatabase } from "./helpers/database";
import { purchasingScene } from "./helpers/purchasing";

// What an item costs now: who sees it, who sets it, and what buying it does.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const s = await purchasingScene();
  const itemId = await s.item("BOLT");
  const path = `/items/item/${itemId}/cost`;
  const buy = (unitCost: string, currency = "USD") =>
    runWrite("test", (context) =>
      recordPurchaseCost(context, {
        workspaceId: s.workspaceId,
        userId: s.owner.id,
        itemId,
        unitCost,
        currency,
        sourceId: "order-1",
        stocked: null,
      }),
    );
  const cost = async () => (await s.ok(s.owner, "GET", path)).cost;
  return { ...s, itemId, path, buy, cost };
}

describe("item cost", () => {
  it("shows and takes the cost only with cost:read", async () => {
    const s = await scene();
    const body = { unitCost: "12.345678", locked: false };
    await s.ok(s.owner, "PUT", s.path, body);
    expect((await s.cost()).unitCost).toBe("12.345678");
    for (const person of [s.member, s.viewer, s.stranger]) {
      const res = await s.request(person, "GET", s.path);
      expect(res.status).toBe(person === s.stranger ? 404 : 403);
      expect(res.text).not.toContain("12.345678");
      const write = await s.request(person, "PUT", s.path, body);
      expect(write.status).toBe(person === s.stranger ? 404 : 403);
    }
    // The item itself and its history never carry the amount.
    const item = await s.request(s.owner, "GET", `/items/item/${s.itemId}`);
    expect(item.status).toBe(200);
    expect(item.text).not.toContain("12.345678");
    const events = await db
      .select()
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, s.itemId));
    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toContain("12.345678");
  });

  it("follows purchases until someone locks it", async () => {
    const s = await scene();
    await s.buy("4");
    expect(await s.cost()).toMatchObject({ unitCost: "4", source: "purchase" });
    await s.ok(s.owner, "PUT", s.path, { unitCost: "5", locked: true });
    await s.buy("6");
    expect(await s.cost()).toMatchObject({
      unitCost: "5",
      source: "manual",
      locked: true,
    });
    await s.ok(s.owner, "DELETE", s.path);
    expect(await s.cost()).toBeNull();
    // A price in another currency would be a wrong number: left alone.
    await s.buy("7", "EUR");
    expect(await db.select().from(itemCostTable)).toEqual([]);
  });

  it("refuses a cost that is not a number from zero up", async () => {
    const s = await scene();
    for (const unitCost of ["-1", "1e3", "", "1.1234567"]) {
      const res = await s.request(s.owner, "PUT", s.path, {
        unitCost,
        locked: false,
      });
      expect(res.status, unitCost).toBe(400);
    }
  });
});
