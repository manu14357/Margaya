import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerTable,
  guardRuleTable,
  inventoryLocationTable,
  inventoryStorageTypeTable,
  registerItemTable,
  salesOrderLineTable,
  salesOrderTable,
  salesOrderWorkTable,
  siteTable,
  workOrderTable,
  workspaceAutomationRuleTable,
  workspaceAutomationRuleVersionTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import { floorScene, orderRow } from "./helpers/production-floor";

// What migration 0081 fills in for an installation that already has data:
// its last statements run here over rows as the release before left them.

const BACKFILLS = readFileSync(
  new URL(
    "../../apps/api/drizzle/0081_manufacturing_wave12.sql",
    import.meta.url,
  ),
  "utf8",
)
  .split("--> statement-breakpoint")
  .filter((statement) => /^\s*(--.*\s+)*(UPDATE|INSERT)\b/.test(statement));

async function backfill() {
  for (const statement of BACKFILLS) await db.execute(sql.raw(statement));
}

beforeEach(async () => {
  await resetTestDatabase();
});

describe("migration 0081 backfills", () => {
  it("has the four backfills", () => {
    expect(BACKFILLS).toHaveLength(4);
  });

  it("lists every storage type once and cleans the rules", async () => {
    const s = await floorScene();
    const { workspaceId } = s;
    const [site] = await db
      .insert(siteTable)
      .values({ workspaceId, code: "WEST", name: "West" })
      .returning();
    const [bin] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: "Fridge", code: "FR-1" })
      .returning();
    await db.insert(inventoryLocationTable).values({
      registerItemId: bin?.id ?? "",
      workspaceId,
      siteId: site?.id ?? "",
      storageTypes: ["cold", "cold room"],
    });
    const [rule] = await db
      .insert(guardRuleTable)
      .values({
        workspaceId,
        kind: "storage",
        name: "Keep cold",
        itemId: s.itemId,
        severity: "warn",
        storageTypes: ["Cold", " COLD ", "Cold  Room", "Rack", " "],
      })
      .returning();

    const state = async () => {
      const [saved] = await db
        .select({ types: guardRuleTable.storageTypes })
        .from(guardRuleTable)
        .where(eq(guardRuleTable.id, rule?.id ?? ""));
      const listed = await db
        .select({ name: inventoryStorageTypeTable.name })
        .from(inventoryStorageTypeTable)
        .where(eq(inventoryStorageTypeTable.workspaceId, workspaceId));
      return {
        rule: saved?.types.toSorted(),
        list: listed.map(({ name }) => name).sort(),
      };
    };
    const expected = {
      rule: ["cold", "cold room", "rack"],
      list: ["cold", "cold room", "rack"],
    };
    await backfill();
    expect(await state()).toEqual(expected);
    await backfill();
    expect(await state()).toEqual(expected);
  });

  it("links a work order to its sales order's customer while the name matches", async () => {
    const s = await floorScene();
    const { workspaceId } = s;
    const second = await s.order();
    const [customer] = await db
      .insert(customerTable)
      .values({
        workspaceId,
        number: "CU-1",
        name: "Northwind",
        currency: "USD",
      })
      .returning();
    const customerId = customer?.id ?? "";
    const [order] = await db
      .insert(salesOrderTable)
      .values({ workspaceId, number: "SO-1", customerId, currency: "USD" })
      .returning();
    for (const [index, work] of [s.first, second].entries()) {
      const [line] = await db
        .insert(salesOrderLineTable)
        .values({
          workspaceId,
          orderId: order?.id ?? "",
          position: index,
          description: "Bracket",
          quantity: "1",
          unitPrice: "1",
        })
        .returning();
      await db.insert(salesOrderWorkTable).values({
        workspaceId,
        lineId: line?.id ?? "",
        taskId: work.taskId,
        workOrderId: work.id,
        quantity: "1",
      });
      await db
        .update(workOrderTable)
        .set({ customerName: index === 0 ? "northwind" : "Walk-in" })
        .where(eq(workOrderTable.id, work.id));
    }

    await backfill();
    expect((await orderRow(s.first.id)).customerId).toBe(customerId);
    expect((await orderRow(second.id)).customerId).toBeNull();
  });

  it("starts every automation rule at version 1, once", async () => {
    const s = await floorScene();
    const [rule] = await db
      .insert(workspaceAutomationRuleTable)
      .values({
        workspaceId: s.workspaceId,
        name: "Tell the team",
        triggerType: "task_created",
        trigger: { type: "task_created" },
        actions: [{ type: "notify" }],
        createdBy: s.owner.id,
      })
      .returning();
    await backfill();
    await backfill();
    const versions = await db
      .select()
      .from(workspaceAutomationRuleVersionTable)
      .where(eq(workspaceAutomationRuleVersionTable.ruleId, rule?.id ?? ""));
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({
      version: 1,
      name: "Tell the team",
      savedBy: s.owner.id,
      actions: [{ type: "notify" }],
    });
  });
});
