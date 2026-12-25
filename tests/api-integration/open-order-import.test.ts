import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerTable,
  itemCategoryTable,
  itemTable,
  productionSettingsTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  recordImportSourceTable,
  salesOrderLineTable,
  salesOrderTable,
  supplierTable,
  unitTable,
  workOrderTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { productionScene } from "./helpers/production";
import { type Json, purchasingScene, type User } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// Open orders at go-live, from CSV: sales, purchase and work orders become
// drafts through their own create functions. A check writes nothing but
// tries every order; an order number imported before is skipped.

beforeEach(async () => {
  await resetTestDatabase();
});

const lines = (...rows: string[]) => rows.join("\n");

describe("open sales order import", () => {
  async function scene() {
    const s = await sellingScene({ apps: ["items", "sales"] });
    const customerId = await s.customer("Northwind");
    await s.item("BOLT");
    await s.item("PLATE");
    const send = (as: User, csv: string, dryRun = false) =>
      s.request(as, "POST", `/record-import/${s.workspaceId}/sales-orders`, {
        csv,
        dryRun,
      });
    return { ...s, customerId, send };
  }

  const FILE = lines(
    "order,customer,customer_po,item,description,quantity,unit_price,promised_date",
    "1001,Northwind,PO-77,BOLT,,10,2.5,2027-01-10",
    "1001,,,PLATE,,4,,2027-01-05",
    "1002,northwind,,,Setup visit,1,80,",
  );

  it("checks first, writing nothing, then makes drafts with their lines", async () => {
    const s = await scene();
    const check = await s.send(s.owner, FILE, true);
    expect(check.status, check.text).toBe(200);
    expect(check.json.problems).toEqual([]);
    expect(check.json.orderCounts).toEqual({ create: 2, skip: 0 });
    expect(check.json.orders.map((order: Json) => order.source)).toEqual([
      "1001",
      "1002",
    ]);
    // The numbers the orders would get, from the trial that was rolled back.
    expect(check.json.orders[0].number).toBeTruthy();
    expect(check.json.orders[0].lines).toBe(2);
    expect(await db.select().from(salesOrderTable)).toHaveLength(0);

    const done = await s.send(s.owner, FILE);
    expect(done.status, done.text).toBe(200);
    expect(done.json.committed).toBe(true);
    expect(done.json.created).toBe(2);
    const orders = await db
      .select()
      .from(salesOrderTable)
      .orderBy(asc(salesOrderTable.number));
    expect(orders).toHaveLength(2);
    expect(orders.every((order) => order.status === "draft")).toBe(true);
    const first = orders.find((order) => order.customerPo === "PO-77");
    expect(first?.promisedDate).toBe("2027-01-05");
    expect(first?.number).toBe(check.json.orders[0].number);
    const firstLines = await db
      .select()
      .from(salesOrderLineTable)
      .where(eq(salesOrderLineTable.orderId, first?.id ?? ""));
    expect(firstLines.map((line) => line.quantity).sort()).toEqual([
      "10.000000",
      "4.000000",
    ]);
    expect(await db.select().from(recordImportSourceTable)).toHaveLength(2);

    // The same file again writes nothing and names the orders it made.
    const again = await s.send(s.owner, FILE);
    expect(again.json.orderCounts).toEqual({ create: 0, skip: 2 });
    expect(again.json.created).toBe(0);
    expect(again.json.orders[0].number).toBe(first?.number);
    expect(await db.select().from(salesOrderTable)).toHaveLength(2);
  });

  it("refuses a unit the item is not sold in", async () => {
    const s = await scene();
    await db.insert(unitTable).values({
      workspaceId: s.workspaceId,
      code: "BOX",
      name: "Box",
      dimension: "count",
    });
    const header = "order,customer,item,quantity,unit";
    const box = await s.send(
      s.owner,
      lines(header, "1,Northwind,BOLT,5,BOX", "2,Northwind,BOLT,5,ZZ"),
      true,
    );
    expect(
      box.json.problems.map((row: Json) => [row.row, row.column, row.message]),
    ).toEqual([
      [2, "unit", "BOLT is kept in EA, not in BOX"],
      [3, "unit", '"ZZ" was not found'],
    ]);
    const each = await s.send(s.owner, lines(header, "1,Northwind,BOLT,5,ea"));
    expect(each.json.created, each.text).toBe(1);

    const [boxUnit] = await db
      .select({ id: unitTable.id })
      .from(unitTable)
      .where(eq(unitTable.code, "BOX"));
    const itemId = await s.item("NUT");
    for (const [path, body] of [
      ["orders", { quantity: "5" }],
      ["quotes", { breaks: [{ quantity: "5" }] }],
    ] as const) {
      const res = await s.request(
        s.owner,
        "POST",
        `/sales/${s.workspaceId}/${path}`,
        {
          customerId: s.customerId,
          lines: [{ itemId, unitId: boxUnit?.id, ...body }],
        },
      );
      expect([res.status, res.text]).toEqual([
        400,
        "unitId: NUT is sold in EA",
      ]);
    }
  });

  it("refuses rows that disagree, unknown names, and what the order form refuses", async () => {
    const s = await scene();
    const bad = await s.send(
      s.owner,
      lines(
        "order,customer,item,quantity,promised_date",
        "1,Northwind,BOLT,5,",
        "1,Southwind,PLATE,2,",
        "2,Nobody,BOLT,1,",
        "3,Northwind,NOPE,1,",
        "4,Northwind,BOLT,-1,tomorrow",
      ),
      true,
    );
    expect(bad.status).toBe(200);
    const codes = bad.json.problems.map(
      (p: Json) => `${p.row}:${p.column}:${p.code}`,
    );
    expect(codes).toEqual(
      expect.arrayContaining([
        "3:customer:order_rows_disagree",
        "4:customer:not_found",
        "5:item:item_number_unknown",
        "6:quantity:positive_number",
        "6:promised_date:not_date",
      ]),
    );

    // An inactive customer passes the file check; the trial finds the refusal.
    await db
      .update(customerTable)
      .set({ status: "inactive" })
      .where(eq(customerTable.id, s.customerId));
    const refused = await s.send(s.owner, FILE, true);
    expect(refused.json.problems[0]).toMatchObject({
      row: 2,
      code: "order_refused",
    });
    expect(refused.json.orders[0].number).toBeNull();
    expect(await db.select().from(salesOrderTable)).toHaveLength(0);
  });

  it("needs sales_order:create", async () => {
    const s = await scene();
    const denied = await s.send(s.viewer, FILE, true);
    expect(denied.status).toBe(403);
  });
});

describe("open purchase order import", () => {
  async function scene() {
    const s = await purchasingScene();
    await s.supplier("Acme");
    await s.item("BOLT");
    const send = (as: User, csv: string, dryRun = false) =>
      s.request(as, "POST", `/record-import/${s.workspaceId}/purchase-orders`, {
        csv,
        dryRun,
      });
    return { ...s, send };
  }
  const FILE = lines(
    "order,supplier_number,supplier_reference,item,quantity,unit_price,required_date",
    "P-1,SU-Acme,ACK-9,BOLT,100,0.4,2027-03-01",
    "P-1,,,BOLT,50,0.4,2027-02-01",
    "P-2,SU-Acme,,,,,",
  );

  it("makes drafts, skips them on a second run and makes a deleted one again", async () => {
    const s = await scene();
    const check = await s.send(s.owner, FILE, true);
    // P-2 has neither item nor description nor quantity.
    expect(
      check.json.problems.map((p: Json) => `${p.row}:${p.column}:${p.code}`),
    ).toEqual(
      expect.arrayContaining(["4:description:required", "4:quantity:required"]),
    );
    const good = FILE.split("\n").slice(0, 3).join("\n");
    const done = await s.send(s.owner, good);
    expect(done.json.committed, done.text).toBe(true);
    const [order] = await db.select().from(purchaseOrderTable);
    expect(order).toMatchObject({
      status: "draft",
      supplierReference: "ACK-9",
      requiredDate: "2027-02-01",
    });
    expect(
      await db
        .select()
        .from(purchaseOrderLineTable)
        .where(eq(purchaseOrderLineTable.orderId, order?.id ?? "")),
    ).toHaveLength(2);
    expect((await s.send(s.owner, good)).json.orderCounts).toEqual({
      create: 0,
      skip: 1,
    });
    // A draft deleted after the import no longer counts.
    await db
      .delete(purchaseOrderLineTable)
      .where(eq(purchaseOrderLineTable.orderId, order?.id ?? ""));
    await db
      .delete(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, order?.id ?? ""));
    const redo = await s.send(s.owner, good);
    expect(redo.json.created, redo.text).toBe(1);
    expect(await db.select().from(recordImportSourceTable)).toHaveLength(1);
  });

  it("needs purchase_order:create", async () => {
    const s = await scene();
    expect((await s.send(s.viewer, FILE, true)).status).toBe(403);
  });
});

describe("open work order import", () => {
  async function scene() {
    const s = await productionScene();
    const { app } = createApp();
    const send = async (as: User, csv: string, dryRun = false) => {
      mockAuthenticatedSession(as);
      const res = await app.request(
        `/api/record-import/${s.workspaceId}/work-orders`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ csv, dryRun }),
        },
      );
      const text = await res.text();
      return { status: res.status, text, json: JSON.parse(text || "{}") };
    };
    return { ...s, send };
  }
  const FILE = lines(
    "order,item,quantity,due_date,priority,reference",
    "J-1,BRACKET,5,2027-02-01,high,SO 55",
    "J-2,BRACKET,3,,,",
  );

  it("makes a draft per row with its task, once", async () => {
    const s = await scene();
    const check = await s.send(s.user, FILE, true);
    expect(check.json.problems, check.text).toEqual([]);
    expect(check.json.orderCounts.create).toBe(2);
    expect(await db.select().from(workOrderTable)).toHaveLength(0);
    const done = await s.send(s.user, FILE);
    expect(done.json.created, done.text).toBe(2);
    const orders = await db.select().from(workOrderTable);
    expect(orders).toHaveLength(2);
    const first = orders.find((order) => order.reference === "SO 55");
    expect(first).toMatchObject({
      status: "draft",
      priority: "high",
      dueDate: "2027-02-01",
    });
    expect(first?.taskId).toBeTruthy();
    expect((await s.send(s.user, FILE)).json.orderCounts).toEqual({
      create: 0,
      skip: 2,
    });
  });

  it("refuses repeated rows and a workspace without a project for new orders", async () => {
    const s = await scene();
    const repeated = await s.send(
      s.user,
      lines("order,item,quantity", "J-1,BRACKET,1", "j-1,BRACKET,2"),
      true,
    );
    expect(repeated.json.problems[0]).toMatchObject({
      row: 3,
      code: "row_repeated",
    });
    await db
      .update(productionSettingsTable)
      .set({ defaultProjectId: null })
      .where(eq(productionSettingsTable.workspaceId, s.workspaceId));
    const noProject = await s.send(s.user, FILE, true);
    expect(noProject.json.problems[0]).toMatchObject({
      row: 0,
      code: "project_needed",
    });
  });
});

describe("create missing lookups", () => {
  it("lists a missing customer, and makes it only when asked", async () => {
    const s = await sellingScene({ apps: ["items", "sales"] });
    await s.item("BOLT");
    const csv = lines(
      "order,customer,item,quantity",
      "S-1,Fresh Fields,BOLT,3",
      "S-1,,BOLT,1",
      "S-2,fresh fields,BOLT,2",
    );
    const send = (body: Json) =>
      s.request(
        s.owner,
        "POST",
        `/record-import/${s.workspaceId}/sales-orders`,
        {
          csv,
          ...body,
        },
      );
    const plain = await send({ dryRun: true });
    expect(plain.json.problems.map((p: Json) => `${p.row}:${p.code}`)).toEqual([
      "2:not_found",
      "4:not_found",
    ]);
    expect(plain.json.missing).toEqual([
      { kind: "customer", value: "Fresh Fields", rows: 2, allowed: true },
    ]);
    // The check tries it with the new customer, and makes nothing.
    const check = await send({ dryRun: true, createMissing: true });
    expect(check.json.problems, check.text).toEqual([]);
    expect(check.json.orderCounts.create).toBe(2);
    expect(await db.select().from(customerTable)).toHaveLength(0);
    const done = await send({ createMissing: true });
    expect(done.json.created, done.text).toBe(2);
    const customers = await db.select().from(customerTable);
    expect(customers.map((customer) => customer.name)).toEqual([
      "Fresh Fields",
    ]);
    const orders = await db.select().from(salesOrderTable);
    expect(orders.every((order) => order.customerId === customers[0]?.id)).toBe(
      true,
    );
  });

  it("makes a missing supplier for purchase orders", async () => {
    const s = await purchasingScene();
    await s.item("BOLT");
    const done = await s.request(
      s.owner,
      "POST",
      `/record-import/${s.workspaceId}/purchase-orders`,
      {
        csv: lines("order,supplier,item,quantity", "P-9,New Metals,BOLT,5"),
        createMissing: true,
      },
    );
    expect(done.json.created, done.text).toBe(1);
    const [order] = await db.select().from(purchaseOrderTable);
    const [supplier] = await db
      .select()
      .from(supplierTable)
      .where(eq(supplierTable.id, order?.supplierId ?? ""));
    expect(supplier?.name).toBe("New Metals");
  });

  it("makes missing units and categories on the item import, for people who may", async () => {
    const s = await purchasingScene();
    const csv = lines(
      "number,name,unit,category",
      "R-1,Roll of tape,ROLL,Packing",
      "R-2,Box of tape,BOX OF 10,Packing",
    );
    const send = (as: User, body: Json) =>
      s.request(as, "POST", `/items/workspace/${s.workspaceId}/import`, {
        csv,
        ...body,
      });
    const plain = await send(s.owner, { dryRun: true });
    expect(plain.json.missing).toEqual([
      { kind: "unit", value: "ROLL", rows: 1, allowed: true },
      { kind: "category", value: "Packing", rows: 2, allowed: true },
    ]);
    // A code with spaces can't become a unit.
    expect(
      plain.json.problems.map((p: Json) => `${p.row}:${p.column}:${p.code}`),
    ).toContain("3:unit:not_found");
    const good = lines(
      "number,name,unit,category",
      "R-1,Roll of tape,ROLL,Packing",
      "R-2,Box of tape,ROLL,packing",
    );
    const done = await s.request(
      s.owner,
      "POST",
      `/items/workspace/${s.workspaceId}/import`,
      { csv: good, createMissing: true },
    );
    expect(done.json.committed, done.text).toBe(true);
    const units = await db
      .select()
      .from(unitTable)
      .where(eq(unitTable.code, "ROLL"));
    const categories = await db.select().from(itemCategoryTable);
    expect(units).toHaveLength(1);
    expect(categories.map((category) => category.name)).toEqual(["Packing"]);
    const items = await db
      .select()
      .from(itemTable)
      .where(eq(itemTable.categoryId, categories[0]?.id ?? ""));
    expect(items.map((item) => item.unitId)).toEqual([
      units[0]?.id,
      units[0]?.id,
    ]);

    // A member may import items but not make units or categories.
    const member = await send(s.member, { dryRun: true, createMissing: true });
    if (member.status === 200) {
      expect(
        member.json.missing.every((entry: Json) => entry.allowed === false),
      ).toBe(true);
    }
  });
});
