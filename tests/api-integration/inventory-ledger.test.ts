import { eq, sql } from "drizzle-orm";
import type { HTTPException } from "hono/http-exception";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  guardRuleTable,
  inventoryBalanceTable,
  inventoryLedgerTable,
  inventoryLocationTable,
  inventorySiteSettingsTable,
  itemTable,
  registerItemTable,
  siteTable,
  unitConversionTable,
  unitTable,
} from "../../apps/api/src/database/schema";
import {
  repairBalances,
  stockLevels,
} from "../../apps/api/src/inventory/balances";
import {
  loadStockItems,
  toItemQuantity,
} from "../../apps/api/src/inventory/catalog";
import {
  type PostStockInput,
  postStock,
  reverseStock,
} from "../../apps/api/src/inventory/ledger";
import { withSafePosting } from "../../apps/api/src/utils/posting";
import { addDecimal } from "../../packages/apps/src";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";

// The stock core every Inventory and Purchasing document posts through: the
// insert-only ledger, the balances kept with it, the negative-stock and
// storage rules, reversals, and two postings at once.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene() {
  const { user, workspace } = await createWorkspaceMember({ role: "owner" });
  const workspaceId = workspace.id;
  const [unit] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const [box] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "BOX", name: "Box", dimension: "count" })
    .returning();
  await db.insert(unitConversionTable).values({
    workspaceId,
    fromUnitId: box?.id ?? "",
    toUnitId: unit?.id ?? "",
    factor: "12",
  });
  const item = async (
    number: string,
    tracking: "none" | "quantity" | "batch" = "quantity",
  ) => {
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number,
        kind: "part",
        name: number,
        unitId: unit?.id ?? "",
        tracking,
      })
      .returning();
    return row?.id ?? "";
  };
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const bin = async (
    code: string,
    options: Partial<typeof inventoryLocationTable.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: code, code })
      .returning();
    const id = row?.id ?? "";
    await db
      .insert(inventoryLocationTable)
      .values({ registerItemId: id, workspaceId, siteId, ...options });
    return id;
  };
  const post = (
    entries: PostStockInput["entries"],
    options: Partial<PostStockInput> = {},
  ) =>
    withSafePosting(
      {
        workspaceId,
        userId: user.id,
        scope: "test.stock",
        recordType: "test",
        recordId: "t1",
        lock: async () => ({}),
      },
      (_row, context) =>
        postStock(context, {
          workspaceId,
          userId: user.id,
          postingDate: "2026-12-10",
          shortStock: "refuse",
          ...options,
          entries,
        }),
    );
  const reverse = (source: { entryIds: string[] }) =>
    withSafePosting(
      {
        workspaceId,
        userId: user.id,
        scope: "test.reverse",
        recordType: "test",
        recordId: "t1",
        lock: async () => ({}),
      },
      (_row, context) =>
        reverseStock(context, {
          workspaceId,
          userId: user.id,
          postingDate: "2026-12-10",
          source,
        }),
    );
  return {
    user,
    workspaceId,
    siteId,
    item,
    bin,
    post,
    reverse,
    boxId: box?.id ?? "",
  };
}

async function refusal(promise: Promise<unknown>) {
  const error = (await promise.then(
    () => null,
    (caught: unknown) => caught,
  )) as HTTPException | null;
  expect(error).not.toBeNull();
  const body = error?.res ? await error.res.clone().json() : null;
  return {
    status: error?.status,
    codes: (body?.problems ?? []).map(
      (problem: { code: string }) => problem.code,
    ) as string[],
    message: error?.message,
  };
}

async function balance(itemId: string, binId: string | null) {
  const [row] = await db
    .select({ onHand: inventoryBalanceTable.onHand })
    .from(inventoryBalanceTable)
    .where(
      sql`${inventoryBalanceTable.itemId} = ${itemId} and ${inventoryBalanceTable.binKey} = ${binId ?? ""}`,
    );
  return addDecimal(row?.onHand ?? "0", "0");
}

describe("stock ledger", () => {
  it("keeps the balances with the ledger and tells on hand from available", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const shelf = await s.bin("SHELF");
    const inspect = await s.bin("INSPECT", { nettable: false });
    await s.post([
      {
        itemId,
        siteId: s.siteId,
        binId: shelf,
        quantity: "10",
        entryType: "receipt",
      },
      {
        itemId,
        siteId: s.siteId,
        binId: inspect,
        quantity: "4.5",
        entryType: "receipt",
      },
      {
        itemId,
        siteId: s.siteId,
        binId: null,
        quantity: "1",
        entryType: "receipt",
      },
    ]);
    expect(await balance(itemId, shelf)).toBe("10");
    expect(await balance(itemId, null)).toBe("1");
    expect(
      await stockLevels(db, { workspaceId: s.workspaceId, itemIds: [itemId] }),
    ).toEqual([
      {
        itemId,
        siteId: s.siteId,
        onHand: "15.5",
        available: "11",
        expired: "0",
      },
    ]);
    expect(await repairBalances()).toBe(0);
    await db
      .update(inventoryBalanceTable)
      .set({ onHand: "99" })
      .where(eq(inventoryBalanceTable.binId, shelf));
    expect(await repairBalances()).toBe(1);
    expect(await balance(itemId, shelf)).toBe("10");
  });

  it("judges a posting as a whole and refuses stock that is not there", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const a = await s.bin("A");
    const b = await s.bin("B");
    const move = (quantity: string, from: string, to: string) => [
      {
        itemId,
        siteId: s.siteId,
        binId: from,
        quantity: `-${quantity}`,
        entryType: "move_out" as const,
      },
      {
        itemId,
        siteId: s.siteId,
        binId: to,
        quantity,
        entryType: "move_in" as const,
      },
    ];
    expect(await refusal(s.post(move("1", a, b)))).toMatchObject({
      status: 422,
      codes: ["negative_stock"],
    });
    expect(await db.select().from(inventoryLedgerTable)).toHaveLength(0);
    // Out before in, in one posting: fine, the bin ends at zero.
    await s.post([
      ...move("5", a, b),
      {
        itemId,
        siteId: s.siteId,
        binId: a,
        quantity: "5",
        entryType: "receipt",
      },
    ]);
    expect(await balance(itemId, a)).toBe("0");
    expect(await balance(itemId, b)).toBe("5");
  });

  it("follows the site's negative-stock rule for shipments only", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const a = await s.bin("A");
    const ship = [
      {
        itemId,
        siteId: s.siteId,
        binId: a,
        quantity: "-2",
        entryType: "shipment" as const,
      },
    ];
    expect((await refusal(s.post(ship, { shortStock: "site" }))).status).toBe(
      422,
    );
    await db.insert(inventorySiteSettingsTable).values({
      siteId: s.siteId,
      workspaceId: s.workspaceId,
      negativeStock: "warn",
    });
    expect(await refusal(s.post(ship, { shortStock: "site" }))).toMatchObject({
      status: 409,
      codes: ["negative_stock"],
    });
    const done = await s.post(ship, {
      shortStock: "site",
      acknowledgedWarnings: ["negative_stock"],
    });
    expect(done.result.acknowledged).toHaveLength(1);
    expect(await balance(itemId, a)).toBe("-2");
    expect((await refusal(s.post(ship))).status).toBe(422);
  });

  it("refuses items not kept in stock, bins turned off and foreign ids", async () => {
    const s = await scene();
    const other = await scene();
    const plain = await s.item("P-NONE", "none");
    const lot = await s.item("P-LOT", "batch");
    const ok = await s.item("P-OK");
    const off = await s.bin("OFF", { active: false });
    const entry = (itemId: string, binId: string | null) => ({
      itemId,
      siteId: s.siteId,
      binId,
      quantity: "1",
      entryType: "receipt" as const,
    });
    expect(
      (
        await refusal(
          s.post([entry(plain, null), entry(lot, null), entry(ok, off)]),
        )
      ).codes,
    ).toEqual(["bin_inactive", "item_needs_lots", "item_not_stocked"]);
    expect(
      await refusal(s.post([entry(await other.item("X"), null)])),
    ).toMatchObject({ status: 400, message: "Item not found" });
    expect(
      await refusal(s.post([entry(ok, await other.bin("X"))])),
    ).toMatchObject({ status: 400, message: "Stock location not found" });
  });

  it("checks storage rules where stock goes in", async () => {
    const s = await scene();
    const itemId = await s.item("P-COLD");
    const warm = await s.bin("WARM");
    const cold = await s.bin("COLD", { storageTypes: ["cold"] });
    await db.insert(guardRuleTable).values({
      workspaceId: s.workspaceId,
      kind: "storage",
      name: "Keep cold",
      itemId,
      storageTypes: ["cold", "frozen"],
      severity: "warn",
    });
    const receive = (binId: string) => [
      {
        itemId,
        siteId: s.siteId,
        binId,
        quantity: "1",
        entryType: "receipt" as const,
      },
    ];
    await s.post(receive(cold));
    expect(await refusal(s.post(receive(warm)))).toMatchObject({
      status: 409,
      codes: ["storage_rule"],
    });
    await s.post(receive(warm), { acknowledgedWarnings: ["storage_rule"] });
    expect(await balance(itemId, warm)).toBe("1");
  });

  it("reverses a movement once, with a new opposite row", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const a = await s.bin("A");
    const posted = await s.post([
      {
        itemId,
        siteId: s.siteId,
        binId: a,
        quantity: "3",
        entryType: "receipt",
      },
    ]);
    const entryIds = posted.result.entries.map((entry) => entry.id);
    const back = await s.reverse({ entryIds });
    expect(await balance(itemId, a)).toBe("0");
    const rows = await db
      .select()
      .from(inventoryLedgerTable)
      .orderBy(inventoryLedgerTable.entryNumber);
    expect(rows.map((row) => [Number(row.quantity), row.entryType])).toEqual([
      [3, "receipt"],
      [-3, "receipt"],
    ]);
    expect(rows[1]?.reversesId).toBe(rows[0]?.id);
    expect((await refusal(s.reverse({ entryIds }))).status).toBe(409);
    expect(
      (
        await refusal(
          s.reverse({ entryIds: back.result.entries.map((entry) => entry.id) }),
        )
      ).status,
    ).toBe(409);
  });

  it("never lets two postings use the last piece, nor deadlock", async () => {
    const s = await scene();
    const items = [await s.item("P-1"), await s.item("P-2")];
    const a = await s.bin("A");
    const entry = (itemId: string, quantity: string) => ({
      itemId,
      siteId: s.siteId,
      binId: a,
      quantity,
      entryType:
        quantity[0] === "-" ? ("shipment" as const) : ("receipt" as const),
    });
    await s.post(items.map((itemId) => entry(itemId, "5")));
    // Half of them name the items the other way round.
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, index) =>
        s.post(
          (index % 2 ? items : [...items].reverse()).map((itemId) =>
            entry(itemId, "-1"),
          ),
        ),
      ),
    );
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(5);
    for (const itemId of items) expect(await balance(itemId, a)).toBe("0");
    expect(await repairBalances()).toBe(0);
  });

  it("waits for an item edit that is under way, then checks the item as it became", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const bin = await s.bin("A");
    let posting: Promise<unknown> = Promise.resolve();
    let settled = false;
    await db.transaction(async (tx) => {
      await tx
        .select({ id: itemTable.id })
        .from(itemTable)
        .where(eq(itemTable.id, itemId))
        .for("update");
      posting = s.post([
        {
          itemId,
          siteId: s.siteId,
          binId: bin,
          quantity: "5",
          entryType: "receipt",
        },
      ]);
      posting
        .catch(() => {})
        .finally(() => {
          settled = true;
        });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(settled).toBe(false);
      await tx
        .update(itemTable)
        .set({ tracking: "batch" })
        .where(eq(itemTable.id, itemId));
    });
    expect(await refusal(posting)).toMatchObject({
      status: 422,
      codes: ["item_needs_lots"],
    });
    expect(await balance(itemId, bin)).toBe("0");
  });

  it("turns a typed quantity into the item's unit and refuses part pieces", async () => {
    const s = await scene();
    const itemId = await s.item("P-1");
    const item = (await loadStockItems(db, s.workspaceId, [itemId])).get(
      itemId,
    );
    if (!item) throw new Error("item missing");
    const convert = (quantity: string, factor?: string) =>
      toItemQuantity(db, {
        workspaceId: s.workspaceId,
        item,
        quantity,
        unitId: s.boxId,
        factor,
      });
    expect(await convert("2")).toEqual({
      quantity: "24",
      enteredQuantity: "2",
      enteredUnitId: s.boxId,
      conversionFactor: "12",
    });
    expect((await convert("2", "10")).quantity).toBe("20");
    expect((await refusal(convert("1", "2.5"))).status).toBe(400);
  });
});
