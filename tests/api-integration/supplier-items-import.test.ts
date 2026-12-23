import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  itemTable,
  recordEventTable,
  supplierItemPriceTable,
  supplierItemTable,
  unitTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { publishEvent } from "../../apps/api/src/events";
import { broadcastToUser } from "../../apps/api/src/ws";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import { type Json, purchasingScene, type User } from "./helpers/purchasing";

// A supplier's items and price breaks from CSV
// (apps/api/src/supplier/supplier-item-csv.ts): its own export comes back
// unchanged, nothing is written over unasked, and no price leaves by the
// side door.

vi.mock("../../apps/api/src/ws", async (original) => ({
  ...(await original<typeof import("../../apps/api/src/ws")>()),
  broadcastToUser: vi.fn(),
}));
vi.mock("../../apps/api/src/events", async (original) => {
  const real = await original<typeof import("../../apps/api/src/events")>();
  return { ...real, publishEvent: vi.fn(real.publishEvent) };
});

beforeEach(async () => {
  await resetTestDatabase();
  vi.mocked(broadcastToUser).mockClear();
  vi.mocked(publishEvent).mockClear();
});

async function scene() {
  const s = await purchasingScene();
  const { workspaceId } = s;
  const [box] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "BOX", name: "Box", dimension: "count" })
    .returning();
  const supplierId = await s.supplier("Acme", { currency: "EUR" });
  const bolt = await s.item("BOLT");
  const nut = await s.item("NUT");
  const items = `${s.p}/suppliers/${supplierId}/items`;
  const run = async (csv: string, body: Json = {}, as: User = s.owner) => {
    const answer = await s.request(as, "POST", `${items}/import`, {
      csv,
      ...body,
    });
    expect(answer.status, answer.text).toBe(200);
    return answer.json;
  };
  const list = async (): Promise<Json[]> =>
    (await s.ok(s.owner, "GET", items)).items;
  const listed = async (number: string) =>
    (await list()).find((row) => row.item.number === number) as Json;
  const pricesOf = (row: Json) =>
    row.prices.map((price: Json) => [
      price.minQuantity,
      price.unitPrice,
      price.currency,
      price.validFrom,
      price.source,
    ]);
  const exported = async () =>
    (await s.request(s.owner, "GET", `${items}/export`)).text;
  const add = async (
    itemId: string,
    fields: Json = {},
    prices: Json[] = [],
  ) => {
    const row = await s.ok(s.owner, "POST", items, { itemId, ...fields });
    if (prices.length > 0) {
      await s.ok(s.owner, "PUT", `${items}/${row.id}/prices`, { prices });
    }
    return row.id as string;
  };
  return {
    ...s,
    boxId: box?.id ?? "",
    supplierId,
    bolt,
    nut,
    items,
    run,
    list,
    listed,
    pricesOf,
    exported,
    add,
  };
}

const eur = (minQuantity: string, unitPrice: string, validFrom?: string) => ({
  minQuantity,
  unitPrice,
  currency: "EUR",
  validFrom: validFrom ?? null,
});
const messages = (report: Json) =>
  report.problems.map((problem: Json) => [
    problem.row,
    problem.column,
    problem.message,
  ]);

describe("a supplier's price list as CSV", () => {
  it("adds items with their price breaks, after a check that writes nothing", async () => {
    const s = await scene();
    const csv = [
      "item_number,supplier_part_number,purchase_unit,units_per_purchase_unit,min_order_quantity,lead_time_days,from_quantity,unit_price,currency,valid_from",
      "BOLT,A-1,BOX,100,2,10,,12.5,,2026-01-01",
      "bolt,,,,,,10,11,eur,",
      "BOLT,A-1,box,100,2,10,10,13,USD,",
      "NUT,A-2,,,,,,,,",
    ].join("\n");
    const check = await s.run(csv, { dryRun: true });
    expect(check).toMatchObject({
      committed: false,
      total: 4,
      create: 4,
      items: { create: 2, update: 0, skip: 0 },
      problems: [],
      ignoredColumns: [],
    });
    expect(await s.list()).toEqual([]);

    const done = await s.run(csv, { checkedAt: check.checkedAt });
    expect(done).toMatchObject({ committed: true, created: 2, updated: 0 });
    const bolt = await s.listed("BOLT");
    expect(bolt).toMatchObject({
      supplierPartNumber: "A-1",
      purchaseUnit: { code: "BOX" },
      conversionFactor: "100",
      minOrderQuantity: "2",
      leadTimeDays: 10,
      preferred: false,
      active: true,
    });
    expect(s.pricesOf(bolt)).toEqual([
      ["1", "12.5", "EUR", "2026-01-01", "manual"],
      ["10", "11", "EUR", null, "manual"],
      ["10", "13", "USD", null, "manual"],
    ]);
    expect((await s.listed("NUT")).prices).toEqual([]);

    // The same file again, in either mode, changes nothing.
    for (const existing of ["skip", "update"]) {
      expect(await s.run(csv, { existing })).toMatchObject({
        committed: true,
        created: 0,
        updated: 0,
        items: { create: 0, update: 0, skip: 2 },
        differences: [],
        keptPrices: 0,
      });
    }
  });

  it("takes the supplier's own export back unchanged, revisions and all", async () => {
    const s = await scene();
    await db
      .update(itemTable)
      .set({ isCurrentRevision: false })
      .where(eq(itemTable.id, s.bolt));
    const [boltB] = await db
      .insert(itemTable)
      .values({
        workspaceId: s.workspaceId,
        number: "BOLT",
        revision: "B",
        kind: "part",
        name: "=Bolt, long",
        unitId: s.unitId,
      })
      .returning();
    await s.add(s.bolt, { supplierPartNumber: "+49" }, [eur("1", "3")]);
    await s.add(
      boltB?.id ?? "",
      {
        purchaseUnitId: s.boxId,
        conversionFactor: "12.5",
        orderMultiple: "3",
        leadTimeDays: 0,
        preferred: true,
        active: false,
      },
      [eur("1", "3.25", "2026-02-01"), eur("100", "0")],
    );
    await s.add(s.nut);
    const before = await s.list();
    const file = await s.exported();
    const report = await s.run(file, { existing: "update" });
    expect(report).toMatchObject({
      problems: [],
      ignoredColumns: [],
      total: 4,
      items: { create: 0, update: 0, skip: 3 },
      differences: [],
    });
    expect(await s.list()).toEqual(before);
    expect(await s.exported()).toBe(file);

    // Into an empty list it makes the same list again.
    await db.delete(supplierItemTable);
    expect(await s.run(file)).toMatchObject({ created: 3, problems: [] });
    expect(await s.exported()).toBe(file);
  });

  it("leaves items on the list alone until asked, then changes only what the file gives", async () => {
    const s = await scene();
    const linkId = await s.add(
      s.bolt,
      { supplierPartNumber: "A-1", leadTimeDays: 5, notes: "Call first" },
      [eur("1", "3", "2026-01-01"), eur("10", "2"), eur("50", "1")],
    );
    // Two of the breaks came from a quote.
    await db
      .update(supplierItemPriceTable)
      .set({ source: "quote", sourceId: "q1" })
      .where(eq(supplierItemPriceTable.supplierItemId, linkId));
    const csv = [
      "item_number,supplier_part_number,lead_time_days,from_quantity,unit_price",
      "BOLT,A-9,,1,3.00",
      "BOLT,,,10,2.5",
      "BOLT,,,200,0.9",
    ].join("\n");
    const skip = await s.run(csv);
    expect(skip).toMatchObject({
      existing: "skip",
      created: 0,
      updated: 0,
      keptPrices: 1,
      differences: [
        {
          number: "BOLT",
          fields: ["supplierPartNumber"],
          newPrices: 1,
          changedPrices: 1,
        },
      ],
    });
    expect((await s.listed("BOLT")).supplierPartNumber).toBe("A-1");

    const done = await s.run(csv, { existing: "update" });
    expect(done).toMatchObject({
      committed: true,
      updated: 1,
      total: 3,
      items: { create: 0, update: 1, skip: 0 },
    });
    const bolt = await s.listed("BOLT");
    // A blank lead time clears nothing, nor does a missing column or date.
    expect(bolt).toMatchObject({
      supplierPartNumber: "A-9",
      leadTimeDays: 5,
      notes: "Call first",
    });
    expect(s.pricesOf(bolt)).toEqual([
      ["1", "3", "EUR", "2026-01-01", "quote"],
      ["10", "2.5", "EUR", null, "manual"],
      ["50", "1", "EUR", null, "quote"],
      ["200", "0.9", "EUR", null, "manual"],
    ]);
  });

  it("finds items by the supplier's part number only while it is unique here", async () => {
    const s = await scene();
    await s.add(s.bolt, { supplierPartNumber: "X 1" });
    const csv = "supplier_part_number,unit_price\nx  1,4\nzz,1";
    expect(
      messages(await s.run(csv, { existing: "update", dryRun: true })),
    ).toEqual([
      [
        3,
        "supplier_part_number",
        "No item of this supplier has the part number zz; give the item_number",
      ],
    ]);
    await s.run("supplier_part_number,unit_price\nx  1,4", {
      existing: "update",
    });
    expect(s.pricesOf(await s.listed("BOLT"))).toEqual([
      ["1", "4", "EUR", null, "manual"],
    ]);
    await s.add(s.nut, { supplierPartNumber: "X 1" });
    const report = await s.run("supplier_part_number,unit_price\nX 1,5", {
      existing: "update",
    });
    expect(messages(report)[0][2]).toContain("2 items of this supplier");
    // Another supplier's part number finds nothing here.
    const other = await s.supplier("Borg");
    const there = await s.request(
      s.owner,
      "POST",
      `${s.p}/suppliers/${other}/items/import`,
      { csv: "supplier_part_number,unit_price\nX 1,5" },
    );
    expect(there.json.problems).toHaveLength(1);
  });

  it("reports every wrong row and writes none of them", async () => {
    const s = await scene();
    await s.add(s.bolt, {}, [eur("1", "3")]);
    const borg = await s.supplier("Borg");
    await s.ok(s.owner, "POST", `${s.p}/suppliers/${borg}/items`, {
      itemId: s.nut,
      preferred: true,
    });
    await s.item("PIN");
    await s.item("CAP");
    const csv = [
      "item_number,item_revision,purchase_unit,units_per_purchase_unit,item_unit,preferred,lead_time_days,from_quantity,unit_price,currency,valid_from",
      ",,,,,,,1,1,,",
      "NOPE,,,,,,,1,1,,",
      "PIN,Z,,,,,,1,1,,",
      "BOLT,,BOX,10,,,,1,3,,",
      "NUT,,,,,yes,,1,1,,",
      "PIN,,BOX,,KG,maybe,x,0,abc,QQQ,2026-02-30",
      "PIN,,EA,,,,,1,-1,,",
      "PIN,,,,,,,5,,,",
      "PIN,,,,,,,7,1,,",
      "PIN,,,,,,,7.0,2,eur,",
      "CAP,,,5,,,,,,,",
    ].join("\n");
    const report = await s.run(csv, { existing: "update" });
    expect(report).toMatchObject({ committed: false, created: 0, updated: 0 });
    const found = report.problems.map((problem: Json) => [
      problem.row,
      problem.column,
    ]);
    expect(found).toEqual([
      [2, "item_number"],
      [3, "item_number"],
      [4, "item_revision"],
      [5, "purchase_unit"],
      [6, "preferred"],
      [7, "item_unit"],
      [7, "units_per_purchase_unit"],
      [7, "lead_time_days"],
      [7, "preferred"],
      [7, "unit_price"],
      [7, "from_quantity"],
      [7, "currency"],
      [7, "valid_from"],
      [8, "purchase_unit"],
      [8, "unit_price"],
      [9, "unit_price"],
      [11, "from_quantity"],
      [12, "units_per_purchase_unit"],
    ]);
    // The column is named once, not again in its message.
    for (const { column, message } of report.problems) {
      expect(message.startsWith(`${column}:`)).toBe(false);
    }
    expect(await s.list()).toHaveLength(1);
    expect(await db.$count(supplierItemPriceTable)).toBe(1);
  });

  it("keeps to the limit of price breaks, counting the saved ones", async () => {
    const s = await scene();
    await s.add(
      s.bolt,
      {},
      Array.from({ length: 49 }, (_, index) => eur(String(index + 1), "1")),
    );
    const csv = "item_number,from_quantity,unit_price\nBOLT,100,1\nBOLT,200,1";
    const report = await s.run(csv, { existing: "update" });
    expect(messages(report)).toEqual([
      [3, "from_quantity", "BOLT would have more than 50 price breaks"],
    ]);
  });

  it("refuses a list that changed after the check", async () => {
    const s = await scene();
    const id = await s.add(s.bolt, {}, [eur("1", "3")]);
    const csv = "item_number,from_quantity,unit_price\nBOLT,1,4\nNUT,1,1";
    const late = async (change: () => Promise<unknown>) => {
      const check = await s.run(csv, { existing: "update", dryRun: true });
      expect(check.problems).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 20));
      await change();
      const answer = await s.run(csv, {
        existing: "update",
        checkedAt: check.checkedAt,
      });
      expect(answer.committed).toBe(false);
      expect(messages(answer)[0][2]).toContain("Check the file again");
    };
    const supplierPath = `${s.p}/suppliers/${s.supplierId}`;
    await late(() => s.ok(s.owner, "PATCH", supplierPath, { currency: "USD" }));
    await s.ok(s.owner, "PATCH", supplierPath, { currency: "EUR" });
    await late(() =>
      s.ok(s.owner, "PATCH", `${s.items}/${id}`, { leadTimeDays: 3 }),
    );
    await late(() =>
      s.ok(s.owner, "PUT", `${s.items}/${id}/prices`, {
        prices: [eur("1", "9")],
      }),
    );
    // A price taken away leaves no row behind to look at.
    await late(() =>
      s.ok(s.owner, "PUT", `${s.items}/${id}/prices`, { prices: [] }),
    );
    let nutId = "";
    await late(async () => {
      nutId = await s.add(s.nut);
    });
    await late(() => s.ok(s.owner, "DELETE", `${s.items}/${nutId}`));

    // Two imports of one check: the second finds the first one's work.
    const check = await s.run(csv, { existing: "update", dryRun: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const both = await Promise.all(
      [0, 1].map(() =>
        s.run(csv, { existing: "update", checkedAt: check.checkedAt }),
      ),
    );
    expect(both.filter((answer) => answer.committed)).toHaveLength(1);
    expect((await s.listed("BOLT")).prices).toHaveLength(1);
  });

  it("needs supplier:update and the right to see prices, in this workspace", async () => {
    const s = await scene();
    const csv = "item_number,unit_price\nBOLT,1";
    const status = async (as: User | null, url = `${s.items}/import`) =>
      (await s.request(as, "POST", url, { csv, dryRun: true })).status;
    await db.insert(workspaceRoleTable).values([
      {
        workspaceId: s.workspaceId,
        role: "clerk",
        permission: JSON.stringify({
          supplier: ["read", "update"],
          item: ["read"],
        }),
      },
      {
        workspaceId: s.workspaceId,
        role: "reader",
        permission: JSON.stringify({
          supplier: ["read"],
          item: ["read"],
          cost: ["read"],
        }),
      },
    ]);
    // May change suppliers, but sees no price: not even a dry run, which
    // would tell whether a guessed price is right.
    expect(await status(await addWorkspaceMember(s.workspaceId, "clerk"))).toBe(
      403,
    );
    expect(
      await status(await addWorkspaceMember(s.workspaceId, "reader")),
    ).toBe(403);
    expect(await status(s.viewer)).toBe(403);
    expect(await status(s.stranger)).toBe(403);
    expect(await status(null)).toBe(401);
    expect(await status(s.member)).toBe(200);
    const other = await purchasingScene();
    expect(
      await status(
        other.owner,
        `${other.p}/suppliers/${s.supplierId}/items/import`,
      ),
    ).toBe(404);
    // Another workspace's item is no item here.
    await other.item("THEIRS");
    const report = await s.run("item_number\nTHEIRS");
    expect(messages(report)[0][2]).toBe("No item has the number THEIRS");
  });

  it("shows prices in the report only, not in the history, events or hints", async () => {
    const s = await scene();
    await s.add(s.bolt, {}, [eur("1", "3")]);
    vi.mocked(publishEvent).mockClear();
    vi.mocked(broadcastToUser).mockClear();
    const csv =
      "item_number,from_quantity,unit_price\nBOLT,1,77.1234\nNUT,1,88.4321";
    const report = await s.run(csv, { existing: "update" });
    expect(report.committed).toBe(true);
    const history = await db
      .select()
      .from(recordEventTable)
      .where(eq(recordEventTable.action, "items_imported"));
    expect(history).toHaveLength(1);
    expect(history[0]?.changes).toEqual({ added: 1, updated: 1, prices: 2 });
    await expect
      .poll(() => vi.mocked(broadcastToUser).mock.calls.length)
      .toBeGreaterThan(0);
    // Only people who may see prices can import, so the report names them.
    expect(report.differences[0].priceChanges).toEqual([
      { minQuantity: "1", currency: "EUR", from: "3", to: "77.1234" },
    ]);
    const told = JSON.stringify([
      history,
      vi.mocked(publishEvent).mock.calls,
      vi.mocked(broadcastToUser).mock.calls,
    ]);
    expect(told).not.toMatch(/77\.1234|88\.4321/);
  });
});
