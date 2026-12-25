import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerTable,
  priceListTable,
  projectTable,
  recordEventTable,
  salesOpportunityTable,
  salesReasonTable,
  taskTable,
} from "../../apps/api/src/database/schema";
import { submitIntakeItem } from "../../apps/api/src/intake/service";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import type { Json, User } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// Customers, price lists, sales settings, rules and the pipeline through the
// HTTP API: who may do what, what a person without sales_price:read sees,
// the apps being off, and two people at once.

beforeEach(async () => {
  await resetTestDatabase();
});

async function scene(apps = ["items", "sales", "service"]) {
  const s = await sellingScene({ apps });
  const { workspaceId } = s;
  const base = `/customers/${workspaceId}`;
  const sales = `/sales/${workspaceId}`;
  const create = (body: Json, as: User = s.owner) =>
    s.request(as, "POST", `${base}/customers`, body);
  const made = async (name: string, body: Json = {}) => {
    const res = await create({ name, ...body });
    expect(res.status, res.text).toBe(200);
    return res.json as Json;
  };
  const price = (customerId: string, itemId: string, quantity = "1") =>
    s.ok(
      s.owner,
      "GET",
      `${base}/customers/${customerId}/price?itemId=${itemId}&quantity=${quantity}`,
    );
  return { ...s, base, sales, create, made, price };
}

describe("customers", () => {
  it("adds, finds, changes and deletes a customer, with its rights", async () => {
    const s = await scene();
    const northwind = await s.made("Northwind", {
      type: "Distributor",
      email: "buy@northwind.example",
    });
    expect(northwind.number).toMatch(/^CU-\d+/);
    // Added by hand it is active; only a request makes a prospect.
    expect(northwind.status).toBe("active");

    // A member adds and changes; a viewer only reads.
    expect((await s.create({ name: "Contoso" }, s.member)).status).toBe(200);
    expect((await s.create({ name: "Fabrikam" }, s.viewer)).status).toBe(403);
    const read = await s.request(
      s.viewer,
      "GET",
      `${s.base}/customers/${northwind.id}`,
    );
    expect(read.status).toBe(200);
    expect(
      (
        await s.request(
          s.viewer,
          "PATCH",
          `${s.base}/customers/${northwind.id}`,
          { name: "Changed" },
        )
      ).status,
    ).toBe(403);

    // Someone from another workspace sees nothing of it.
    expect(
      (
        await s.request(
          s.stranger,
          "GET",
          `${s.base}/customers/${northwind.id}`,
        )
      ).status,
    ).toBe(403);

    const list = await s.ok(s.viewer, "GET", `${s.base}/customers?q=north`);
    expect(list.customers.map((row: Json) => row.name)).toEqual(["Northwind"]);
    const types = await s.ok(s.owner, "GET", `${s.base}/customers/types`);
    expect(types.types.map((row: Json) => row.type)).toContain("Distributor");

    // The same name twice is refused; a look-alike asks first.
    const taken = await s.create({ name: "northwind" });
    expect(taken.status).toBe(422);
    const similar = await s.create({ name: "Northwind Ltd" });
    expect(similar.status).toBe(409);
    expect(
      (similar.json.problems as Json[]).map((problem) => problem.code),
    ).toContain("customer_similar");
    expect(
      (
        await s.create({
          name: "Northwind Ltd",
          acknowledgedWarnings: ["customer_similar"],
        })
      ).status,
    ).toBe(200);

    // On hold with a reason, in the history.
    const held = await s.request(
      s.member,
      "POST",
      `${s.base}/customers/${northwind.id}/status`,
      { status: "on_hold", note: "Unpaid invoices" },
    );
    expect(held.status, held.text).toBe(200);
    const events = await db
      .select()
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, northwind.id));
    expect(events.some((event) => event.action === "status_changed")).toBe(
      true,
    );

    // Only someone with customer:delete deletes.
    const url = `${s.base}/customers/${northwind.id}`;
    expect((await s.request(s.member, "DELETE", url)).status).toBe(403);
    expect((await s.request(s.owner, "DELETE", url)).status).toBe(200);
    expect((await s.request(s.owner, "GET", url)).status).toBe(404);
  });

  it("keeps a customer that a document names", async () => {
    const s = await scene();
    const customerId = await s.customer("Used");
    const itemId = await s.item("BOLT");
    await s.newOrder(customerId, [{ itemId, quantity: "1", unitPrice: "2" }]);
    const res = await s.request(
      s.owner,
      "DELETE",
      `${s.base}/customers/${customerId}`,
    );
    expect(res.status).toBe(409);
    const detail = await s.ok(
      s.owner,
      "GET",
      `${s.base}/customers/${customerId}`,
    );
    expect(detail.canDelete).toBe(false);
  });

  it("imports customers, checks first, and writes all or nothing", async () => {
    const s = await scene();
    await s.made("Existing", { email: "old@existing.example" });
    const csv = [
      "name,email,type",
      "Existing,new@existing.example,",
      "Brand New,hello@new.example,Retail",
    ].join("\n");
    const url = `${s.base}/customers/import`;
    const check = await s.ok(s.owner, "POST", url, {
      csv,
      dryRun: true,
      existing: "update",
    });
    expect(check.create).toBe(1);
    expect(check.update).toBe(1);
    expect((await db.select().from(customerTable)).length).toBe(1);

    expect((await s.request(s.viewer, "POST", url, { csv })).status).toBe(403);
    const run = await s.ok(s.owner, "POST", url, { csv, existing: "update" });
    expect(run.create).toBe(1);
    const rows = await db
      .select({ name: customerTable.name, email: customerTable.email })
      .from(customerTable)
      .where(eq(customerTable.workspaceId, s.workspaceId));
    expect(rows).toEqual(
      expect.arrayContaining([
        { name: "Existing", email: "new@existing.example" },
        { name: "Brand New", email: "hello@new.example" },
      ]),
    );
  });

  it("needs Sales or Service on", async () => {
    const s = await scene(["items", "service"]);
    // Service alone is enough for customers.
    await s.made("Service only");
    await s.appOff("service");
    const res = await s.create({ name: "Nobody" });
    expect(res.status).toBe(403);
    expect(res.json.code).toBe("APP_DISABLED");
  });

  it("gives everyone with the right a part number and a customer price", async () => {
    const s = await scene();
    const customer = await s.made("Northwind");
    const itemId = await s.item("BOLT");
    const url = `${s.base}/customers/${customer.id}/part-numbers/${itemId}`;
    expect(
      (await s.request(s.viewer, "PUT", url, { partNumber: "NW-1" })).status,
    ).toBe(403);
    await s.ok(s.member, "PUT", url, { partNumber: "NW-1" });
    const price = await s.price(customer.id, itemId);
    expect(price.customerPartNumber).toBe("NW-1");
    expect(price.unitPrice).toBeNull();
  });
});

describe("contacts, addresses and part numbers of a customer", () => {
  it("adds, changes and removes contacts, always with one primary", async () => {
    const s = await scene();
    const customer = await s.made("Northwind");
    const other = await s.made("Contoso");
    const at = `${s.base}/customers/${customer.id}`;
    const contacts = async () =>
      (await s.ok(s.viewer, "GET", at)).contacts.map((row: Json) => [
        row.name,
        row.isPrimary,
      ]);

    const ann = await s.ok(s.member, "POST", `${at}/contacts`, {
      name: " Ann ",
      email: "ann@northwind.example",
    });
    expect(ann).toMatchObject({ name: "Ann", isPrimary: true });
    const bob = await s.ok(s.member, "POST", `${at}/contacts`, {
      name: "Bob",
      role: "accounts",
      isPrimary: true,
    });
    expect(bob).toMatchObject({ role: "accounts", isPrimary: true });
    expect(await contacts()).toEqual(
      expect.arrayContaining([
        ["Ann", false],
        ["Bob", true],
      ]),
    );

    const annAt = `${at}/contacts/${ann.id}`;
    const changed = await s.ok(s.member, "PATCH", `${at}/contacts/${ann.id}`, {
      phone: "555-0100",
      isPrimary: true,
    });
    expect(changed).toMatchObject({
      name: "Ann",
      email: "ann@northwind.example",
      phone: "555-0100",
      isPrimary: true,
    });
    for (const [method, path, body] of [
      ["POST", `${at}/contacts`, { name: "Eve" }],
      ["PATCH", annAt, { name: "Eve" }],
      ["DELETE", annAt, undefined],
    ] as const) {
      expect((await s.request(s.viewer, method, path, body)).status).toBe(403);
      expect((await s.request(s.stranger, method, path, body)).status).toBe(
        403,
      );
    }
    expect(
      (await s.request(s.member, "POST", `${at}/contacts`, { name: "  " }))
        .status,
    ).toBe(400);
    expect(
      (await s.request(s.member, "PATCH", annAt, { email: "not an email" }))
        .status,
    ).toBe(400);
    // Not through another customer.
    const wrong = `${s.base}/customers/${other.id}/contacts/${ann.id}`;
    expect(
      (await s.request(s.owner, "PATCH", wrong, { name: "Eve" })).status,
    ).toBe(404);
    expect((await s.request(s.owner, "DELETE", wrong)).status).toBe(404);

    // Without the primary one, the oldest left takes over.
    expect(
      await s.ok(s.member, "DELETE", `${at}/contacts/${ann.id}`),
    ).toMatchObject({ id: ann.id, deleted: true });
    expect(await contacts()).toEqual([["Bob", true]]);
    expect((await s.request(s.owner, "DELETE", annAt)).status).toBe(404);
  });

  it("adds, changes and removes addresses, passing on the ship-to and bill-to", async () => {
    const s = await scene();
    const customer = await s.made("Northwind");
    const other = await s.made("Contoso");
    const at = `${s.base}/customers/${customer.id}`;
    const addresses = async () =>
      Object.fromEntries(
        (await s.ok(s.viewer, "GET", at)).addresses.map((row: Json) => [
          row.name,
          [row.isShipTo, row.isBillTo],
        ]),
      );

    const office = await s.ok(s.member, "POST", `${at}/addresses`, {
      name: "Office",
      line1: "1 Main Road",
      city: "Springfield",
    });
    expect(office).toMatchObject({ isShipTo: true, isBillTo: true });
    const dock = await s.ok(s.member, "POST", `${at}/addresses`, {
      name: "Dock",
      isShipTo: true,
    });
    expect(await addresses()).toEqual({
      Office: [false, true],
      Dock: [true, false],
    });

    const dockAt = `${at}/addresses/${dock.id}`;
    const changed = await s.ok(
      s.member,
      "PATCH",
      `${at}/addresses/${dock.id}`,
      { city: "Shelbyville", isBillTo: true },
    );
    expect(changed).toMatchObject({
      name: "Dock",
      city: "Shelbyville",
      isShipTo: true,
      isBillTo: true,
    });
    expect((await addresses()).Office).toEqual([false, false]);
    for (const [method, path, body] of [
      ["POST", `${at}/addresses`, { name: "Yard" }],
      ["PATCH", dockAt, { name: "Yard" }],
      ["DELETE", dockAt, undefined],
    ] as const) {
      expect((await s.request(s.viewer, method, path, body)).status).toBe(403);
      expect((await s.request(s.stranger, method, path, body)).status).toBe(
        403,
      );
    }
    expect(
      (await s.request(s.member, "PATCH", dockAt, { name: " " })).status,
    ).toBe(400);
    const wrong = `${s.base}/customers/${other.id}/addresses/${dock.id}`;
    expect(
      (await s.request(s.owner, "PATCH", wrong, { name: "Yard" })).status,
    ).toBe(404);
    expect((await s.request(s.owner, "DELETE", wrong)).status).toBe(404);

    await s.ok(s.member, "DELETE", `${at}/addresses/${dock.id}`);
    expect(await addresses()).toEqual({ Office: [true, true] });
    expect((await s.request(s.owner, "DELETE", dockAt)).status).toBe(404);
  });

  it("lists what each customer calls an item", async () => {
    const s = await scene();
    const boltId = await s.item("BOLT");
    const nutId = await s.item("NUT");
    for (const [name, itemId, partNumber] of [
      ["Northwind", boltId, "NW-1"],
      ["Contoso", boltId, "C-77"],
      ["Contoso", nutId, "C-78"],
    ] as const) {
      const found = await s.ok(s.owner, "GET", `${s.base}/customers?q=${name}`);
      const customer = found.customers[0] ?? (await s.made(name));
      await s.ok(
        s.member,
        "PUT",
        `${s.base}/customers/${customer.id}/part-numbers/${itemId}`,
        { partNumber },
      );
    }
    const list = (as: User, query: string) =>
      s.request(as, "GET", `${s.base}/customer-part-numbers?${query}`);
    const { json } = await list(s.viewer, `itemId=${boltId}`);
    expect(json.total).toBe(2);
    expect(
      json.partNumbers.map((row: Json) => [row.customer.name, row.partNumber]),
    ).toEqual([
      ["Contoso", "C-77"],
      ["Northwind", "NW-1"],
    ]);
    const second = await list(s.viewer, `itemId=${boltId}&limit=1&offset=1`);
    expect(second.json).toMatchObject({
      total: 2,
      partNumbers: [{ partNumber: "NW-1", item: { id: boltId } }],
    });
    expect((await list(s.viewer, "")).status).toBe(400);
    expect((await list(s.stranger, `itemId=${boltId}`)).status).toBe(403);
    const clerk = await s.role("no-customers", { item: ["read"] });
    expect((await list(clerk, `itemId=${boltId}`)).status).toBe(403);
  });
});

describe("prices", () => {
  it("finds the customer's own list, then its type's, then the standard one", async () => {
    const s = await scene();
    const itemId = await s.item("BOLT");
    // The first sale price makes the standard list of the currency.
    await s.ok(s.owner, "PUT", `${s.base}/item-prices/${itemId}`, {
      breaks: [
        { minQuantity: "1", unitPrice: "10" },
        { minQuantity: "100", unitPrice: "8" },
      ],
    });
    const plain = await s.made("Plain");
    expect((await s.price(plain.id, itemId, "5")).unitPrice).toBe("10");
    expect((await s.price(plain.id, itemId, "150")).unitPrice).toBe("8");

    await s.made("Typed", { type: "Distributor" });
    const typed = (await s.ok(s.owner, "GET", `${s.base}/customers?q=Typed`))
      .customers[0];
    const distributors = await s.ok(s.owner, "POST", `${s.base}/price-lists`, {
      name: "Distributors",
      customerType: "Distributor",
    });
    const breaks = { breaks: [{ minQuantity: "1", unitPrice: "9" }] };
    const listItem = `${s.base}/price-lists/${distributors.id}/items/${itemId}`;
    // Members read prices; editing a list needs sales_price:update.
    expect((await s.request(s.member, "PUT", listItem, breaks)).status).toBe(
      403,
    );
    await s.ok(s.owner, "PUT", listItem, breaks);
    expect((await s.price(typed.id, itemId)).unitPrice).toBe("9");

    // Its own list wins, but only while it is valid.
    const own = await s.ok(s.owner, "POST", `${s.base}/price-lists`, {
      name: "Typed only",
    });
    await s.ok(
      s.owner,
      "PUT",
      `${s.base}/price-lists/${own.id}/items/${itemId}`,
      { breaks: [{ minQuantity: "1", unitPrice: "7" }] },
    );
    await s.ok(s.owner, "PATCH", `${s.base}/customers/${typed.id}`, {
      priceListId: own.id,
    });
    expect((await s.price(typed.id, itemId)).unitPrice).toBe("7");
    await s.ok(s.owner, "PATCH", `${s.base}/price-lists/${own.id}`, {
      validTo: "2001-01-01",
    });
    expect((await s.price(typed.id, itemId)).unitPrice).toBe("9");

    // The standard list can't be limited or turned off.
    const standard = (
      await s.ok(s.owner, "GET", `${s.base}/price-lists`)
    ).priceLists.find((list: Json) => list.isDefault);
    expect(standard.itemCount).toBe(1);
    const typeList = (
      await s.ok(s.owner, "GET", `${s.base}/price-lists`)
    ).priceLists.find((list: Json) => list.id === distributors.id);
    expect(typeList).toMatchObject({ itemCount: 1, customerCount: 0 });
    const off = await s.request(
      s.owner,
      "PATCH",
      `${s.base}/price-lists/${standard.id}`,
      { active: false },
    );
    expect(off.status).toBe(400);
  });

  it("hides every sales price from a role without sales_price:read", async () => {
    const s = await scene();
    const itemId = await s.item("BOLT");
    const customer = await s.made("Northwind");
    const list = await s.ok(s.owner, "POST", `${s.base}/price-lists`, {
      name: "Special",
    });
    await s.ok(s.owner, "PATCH", `${s.base}/customers/${customer.id}`, {
      priceListId: list.id,
    });
    // The viewer reads customers but not prices.
    const detail = await s.ok(
      s.viewer,
      "GET",
      `${s.base}/customers/${customer.id}`,
    );
    expect(detail.priceList).toBeNull();
    for (const path of [
      "/price-lists",
      `/price-lists/${list.id}`,
      `/item-prices/${itemId}`,
      `/customers/${customer.id}/price?itemId=${itemId}&quantity=1`,
    ]) {
      expect(
        (await s.request(s.viewer, "GET", `${s.base}${path}`)).status,
      ).toBe(403);
    }
    // Nor do the history or the events carry a price.
    await s.ok(
      s.owner,
      "PUT",
      `${s.base}/price-lists/${list.id}/items/${itemId}`,
      {
        breaks: [{ minQuantity: "1", unitPrice: "123.45" }],
      },
    );
    const history = await db
      .select()
      .from(recordEventTable)
      .where(eq(recordEventTable.recordId, list.id));
    expect(withoutIds(JSON.stringify(history))).not.toContain("123.45");
  });

  it("makes one standard list when two people price at once", async () => {
    const s = { ...(await scene()), admin: undefined as unknown as User };
    s.admin = await addWorkspaceMember(s.workspaceId, "admin");
    const bolt = await s.item("BOLT");
    const nut = await s.item("NUT");
    const results = await Promise.all(
      [bolt, nut].map((itemId, index) =>
        s.request(
          index ? s.admin : s.owner,
          "PUT",
          `${s.base}/item-prices/${itemId}`,
          {
            currency: "EUR",
            breaks: [{ minQuantity: "1", unitPrice: "3" }],
          },
        ),
      ),
    );
    expect(results.map((res) => res.status)).toEqual([200, 200]);
    const lists = await db
      .select()
      .from(priceListTable)
      .where(
        and(
          eq(priceListTable.workspaceId, s.workspaceId),
          eq(priceListTable.currency, "EUR"),
          eq(priceListTable.isDefault, true),
        ),
      );
    expect(lists).toHaveLength(1);
  });

  it("imports a list's prices from CSV, checking the file first", async () => {
    const s = await scene();
    const bolt = await s.item("BOLT");
    await s.item("NUT");
    const list = await s.ok(s.owner, "POST", `${s.base}/price-lists`, {
      name: "Export",
    });
    const url = `${s.base}/price-lists/${list.id}/import`;
    const bad = await s.ok(s.owner, "POST", url, {
      csv: "item,min_quantity,price\nBOLT,1,10\nNOPE,1,5\nNUT,0,x\n",
      dryRun: true,
    });
    expect(bad.problems.map((one: Json) => one.column)).toEqual([
      "item",
      "min_quantity",
      "price",
    ]);
    const csv = "item,min_quantity,price\nBOLT,1,10\nBOLT,100,8\nNUT,,2.5\n";
    expect(
      (await s.request(s.member, "POST", url, { csv, dryRun: true })).status,
    ).toBe(403);
    const checked = await s.ok(s.owner, "POST", url, { csv, dryRun: true });
    expect(checked).toMatchObject({ create: 3, committed: false });
    const done = await s.ok(s.owner, "POST", url, { csv });
    expect(done).toMatchObject({ committed: true, created: 3 });
    const prices = await s.ok(
      s.owner,
      "GET",
      `${s.base}/price-lists/${list.id}/items`,
    );
    expect(JSON.stringify(prices)).toContain(bolt);
  });
});

describe("who changes prices (sales_price:update)", () => {
  const breaks = [{ minQuantity: "1", unitPrice: "9" }];

  it("refuses plain members every price list write", async () => {
    const s = await scene();
    const itemId = await s.item("BOLT");
    const list = await s.ok(s.owner, "POST", `${s.base}/price-lists`, {
      name: "Special",
    });
    const writes: [string, string, Json][] = [
      ["POST", "/price-lists", { name: "Mine" }],
      ["PATCH", `/price-lists/${list.id}`, { name: "Renamed" }],
      ["PUT", `/price-lists/${list.id}/items/${itemId}`, { breaks }],
      ["PUT", `/item-prices/${itemId}`, { breaks }],
      ["DELETE", `/price-lists/${list.id}`, {}],
    ];
    for (const [method, path, body] of writes) {
      const res = await s.request(
        s.member,
        method,
        `${s.base}${path}`,
        method === "DELETE" ? undefined : body,
      );
      expect(res.status, `${method} ${path}`).toBe(403);
    }
    // Owners and admins have it.
    const admin = await addWorkspaceMember(s.workspaceId, "admin");
    await s.ok(
      admin,
      "PUT",
      `${s.base}/price-lists/${list.id}/items/${itemId}`,
      { breaks },
    );
  });

  it("lets sales_price:update set an item's sale price without item:update", async () => {
    const s = await scene();
    const itemId = await s.item("BOLT");
    const pricer = await s.role("pricer", {
      customer: ["read"],
      sales_price: ["read", "update"],
    });
    const prices = await s.ok(
      pricer,
      "PUT",
      `${s.base}/item-prices/${itemId}`,
      { breaks },
    );
    expect(prices.priceLists[0].breaks).toEqual([
      { minQuantity: "1", unitPrice: "9" },
    ]);
  });

  it("needs customer:update too for a customer's own list", async () => {
    const s = await scene();
    const itemId = await s.item("BOLT");
    const pricer = await s.role("pricer", {
      customer: ["read"],
      sales_price: ["read", "update"],
    });
    const seller = await s.role("seller", {
      customer: ["read", "update"],
      sales_price: ["read", "update"],
    });
    const list = await s.ok(pricer, "POST", `${s.base}/price-lists`, {
      name: "Northwind only",
    });
    const own = `${s.base}/price-lists/${list.id}`;
    await s.ok(pricer, "PUT", `${own}/items/${itemId}`, { breaks });
    const customer = await s.made("Northwind");
    await s.ok(s.owner, "PATCH", `${s.base}/customers/${customer.id}`, {
      priceListId: list.id,
    });
    for (const [method, path, body] of [
      ["PUT", `${own}/items/${itemId}`, { breaks }],
      ["PATCH", own, { name: "Renamed" }],
      ["DELETE", own, undefined],
    ] as const) {
      const res = await s.request(pricer, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.text).toContain("customer:update");
    }
    await s.ok(seller, "PUT", `${own}/items/${itemId}`, { breaks });
    await s.ok(seller, "PATCH", own, { name: "Renamed" });
  });

  it("needs sales_price:update to give a customer another list", async () => {
    const s = await scene();
    const list = await s.ok(s.owner, "POST", `${s.base}/price-lists`, {
      name: "Special",
    });
    const customer = await s.made("Northwind");
    const path = `${s.base}/customers/${customer.id}`;
    // The member has customer:update and sales_price:read, not update.
    const refused = await s.request(s.member, "PATCH", path, {
      priceListId: list.id,
    });
    expect(refused.status).toBe(403);
    expect(refused.text).toContain("sales_price:update");
    await s.ok(s.owner, "PATCH", path, { priceListId: list.id });
    // Sending the list it has already, with other changes, is fine.
    const kept = await s.ok(s.member, "PATCH", path, {
      priceListId: list.id,
      phone: "555",
    });
    expect(kept.priceList.id).toBe(list.id);
    expect(
      (await s.request(s.member, "PATCH", path, { priceListId: null })).status,
    ).toBe(403);
    // Nor can a member make a customer with its own list.
    expect(
      (await s.create({ name: "Contoso", priceListId: list.id }, s.member))
        .status,
    ).toBe(403);
  });
});

describe("sales settings, reasons and rules", () => {
  it("lets only workspace managers change them", async () => {
    const s = await scene();
    const settings = `${s.sales}/settings`;
    expect((await s.request(s.member, "GET", settings)).status).toBe(200);
    expect(
      (await s.request(s.member, "PATCH", settings, { quoteValidDays: 10 }))
        .status,
    ).toBe(403);
    const saved = await s.ok(s.owner, "PATCH", settings, {
      quoteValidDays: 10,
      paymentDays: 45,
    });
    expect(saved.quoteValidDays).toBe(10);
    expect(
      (await s.request(s.owner, "PATCH", settings, { quoteValidDays: 0 }))
        .status,
    ).toBe(400);
    // Another workspace's project can't be the pipeline.
    const other = await createWorkspaceMember({ role: "owner" });
    const [foreign] = await db
      .insert(projectTable)
      .values({
        workspaceId: other.workspace.id,
        name: "Theirs",
        slug: "theirs",
      })
      .returning();
    expect(
      (
        await s.request(s.owner, "PATCH", settings, {
          pipelineProjectId: foreign?.id,
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
  });

  it("keeps a reason that is in use, and hides a price limit", async () => {
    const s = await scene();
    const reasons = `${s.sales}/reasons`;
    const list = await s.ok(s.owner, "POST", reasons, {
      kind: "lost",
      name: "Too dear",
    });
    const reason = list.reasons.find((row: Json) => row.name === "Too dear");
    expect(
      (await s.request(s.member, "POST", reasons, { kind: "lost", name: "X" }))
        .status,
    ).toBe(403);
    const deal = await pipelineDeal(s);
    await s.ok(s.owner, "POST", `${s.sales}/pipeline/${deal}/outcome`, {
      outcome: "lost",
      lostReasonId: reason.id,
    });
    expect(
      (await s.request(s.owner, "DELETE", `${reasons}/${reason.id}`)).status,
    ).toBe(409);
    await s.ok(s.owner, "PATCH", `${reasons}/${reason.id}`, { active: false });
    const [row] = await db
      .select()
      .from(salesReasonTable)
      .where(eq(salesReasonTable.id, reason.id));
    expect(row?.active).toBe(false);

    const rules = `${s.sales}/rules`;
    await s.ok(s.owner, "POST", rules, {
      name: "Floor price",
      condition: "min_unit_price",
      value: "5",
      severity: "block",
    });
    const bad = await s.request(s.owner, "POST", rules, {
      name: "Two targets",
      condition: "min_quantity",
      value: "2",
      severity: "warn",
      itemId: await s.item("BOLT"),
      categoryId: "nope",
    });
    expect(bad.status).toBe(400);
    const seen = await s.ok(s.owner, "GET", rules);
    expect(seen.rules[0].value).toBe("5");
    const hidden = await s.ok(s.viewer, "GET", rules);
    expect(hidden.rules[0].value).toBeNull();
  });
});

/** Sets up the pipeline and adds one deal; its task id. */
async function pipelineDeal(s: Awaited<ReturnType<typeof scene>>) {
  await s.ok(s.owner, "POST", `${s.sales}/pipeline/setup`);
  const deal = await s.ok(s.owner, "POST", `${s.sales}/pipeline`, {
    title: "200 brackets",
    value: "5000",
    currency: "USD",
  });
  return deal.taskId as string;
}

describe("pipeline", () => {
  it("adds deals, hides their value, and wins one when its task is done", async () => {
    const s = await scene();
    const customerId = await s.customer("Northwind");
    await s.ok(s.owner, "POST", `${s.sales}/pipeline/setup`);
    const deal = await s.ok(s.member, "POST", `${s.sales}/pipeline`, {
      title: "New line",
      customerId,
      value: "1200",
      currency: "USD",
      expectedCloseOn: "2030-01-31",
    });
    expect(deal.outcome).toBe("open");
    expect(deal.value).toBe("1200");

    const seen = await s.ok(
      s.viewer,
      "GET",
      `${s.sales}/pipeline/${deal.taskId}`,
    );
    expect(seen.value).toBeNull();
    expect(seen.valueHidden).toBe(true);
    expect(
      (
        await s.request(s.viewer, "POST", `${s.sales}/pipeline`, {
          title: "Nope",
        })
      ).status,
    ).toBe(403);

    // Moving its task to a done column wins it, from anywhere.
    const board = await s.ok(s.owner, "GET", `${s.sales}/pipeline?outcome=all`);
    const won = board.stages.find((stage: Json) => stage.outcome === "won");
    const moved = await s.request(
      s.owner,
      "PUT",
      `/task/status/${deal.taskId}`,
      { status: won.slug },
    );
    expect(moved.status, moved.text).toBe(200);
    await vi.waitFor(
      async () => {
        const [row] = await db
          .select()
          .from(salesOpportunityTable)
          .where(eq(salesOpportunityTable.taskId, deal.taskId));
        expect(row?.outcome).toBe("won");
      },
      { timeout: 5000, interval: 50 },
    );

    // Lost with a reason, then open again.
    const lost = await s.ok(
      s.owner,
      "POST",
      `${s.sales}/pipeline/${deal.taskId}/outcome`,
      { outcome: "lost", lostNote: "Went elsewhere" },
    );
    expect(lost.outcome).toBe("lost");
    const open = await s.ok(
      s.owner,
      "POST",
      `${s.sales}/pipeline/${deal.taskId}/outcome`,
      { outcome: "open" },
    );
    expect(open.outcome).toBe("open");
    expect(open.lostNote).toBeNull();
  });

  it("shows nothing of a pipeline project the person can't open", async () => {
    const s = await scene();
    const taskId = await pipelineDeal(s);
    const [task] = await db
      .select({ projectId: taskTable.projectId })
      .from(taskTable)
      .where(eq(taskTable.id, taskId));
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, task?.projectId ?? ""));
    const board = await s.ok(s.member, "GET", `${s.sales}/pipeline`);
    expect(board.projectHidden).toBe(true);
    expect(board.opportunities).toEqual([]);
    expect(
      (await s.request(s.member, "GET", `${s.sales}/pipeline/${taskId}`))
        .status,
    ).toBe(404);
  });

  it("turns a request into a customer matched by email, a deal and a draft quote", async () => {
    const s = await scene();
    const customerId = await s.customer("Known");
    await s.ok(s.owner, "POST", `${s.sales}/pipeline/setup`);
    const settings = await s.ok(s.owner, "GET", `${s.sales}/settings`);
    await db
      .update(projectTable)
      .set({ intakeEnabled: true })
      .where(eq(projectTable.id, settings.pipelineProjectId));
    const ask = (email: string, name: string) =>
      submitIntakeItem({
        projectId: settings.pipelineProjectId,
        submittedBy: null,
        title: `Request from ${name}`,
        source: "email",
        submitter: { email, name },
      });
    const known = await ask("bo@customer.example", "Bo Buyer");
    const stranger = await ask("new@prospect.example", "Pat Prospect");

    const waiting = await s.ok(s.owner, "GET", `${s.sales}/pipeline/requests`);
    const fromKnown = waiting.requests.find(
      (row: Json) => row.taskId === known.taskId,
    );
    expect(fromKnown.customer.id).toBe(customerId);

    // The viewer may not take one on.
    expect(
      (
        await s.request(s.viewer, "POST", `${s.sales}/pipeline/from-request`, {
          taskId: known.taskId,
          customerId,
        })
      ).status,
    ).toBe(403);

    const taken = await s.ok(
      s.owner,
      "POST",
      `${s.sales}/pipeline/from-request`,
      { taskId: known.taskId, customerId, createQuote: true },
    );
    expect(taken.quoteId).toEqual(expect.any(String));
    const made = await s.ok(
      s.owner,
      "POST",
      `${s.sales}/pipeline/from-request`,
      { taskId: stranger.taskId, newCustomer: { name: "Pat's Shop" } },
    );
    const [customer] = await db
      .select()
      .from(customerTable)
      .where(eq(customerTable.id, made.customerId));
    expect(customer?.email).toBe("new@prospect.example");
    expect(customer?.status).toBe("prospect");
    const deal = await s.ok(
      s.owner,
      "GET",
      `${s.sales}/pipeline/${stranger.taskId}`,
    );
    expect(deal.customer.id).toBe(made.customerId);

    // Taken once only.
    expect(
      (
        await s.request(s.owner, "POST", `${s.sales}/pipeline/from-request`, {
          taskId: known.taskId,
          customerId,
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
  });
});
