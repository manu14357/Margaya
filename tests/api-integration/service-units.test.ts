import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerTable,
  registerItemTable,
  serviceUnitTable,
} from "../../apps/api/src/database/schema";
import { warrantyEnd } from "../../apps/api/src/service-unit/service";
import { shiftDate } from "../../apps/api/src/utils/calendar-date";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { unitScene } from "./helpers/customer-units";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";
import type { Json } from "./helpers/purchasing";

// Units at customers through the HTTP API: who may do what, the warranty
// worked out from dates, moving to another customer, the asset with its
// label, the CSV file, and units a shipment makes.

beforeEach(async () => {
  await resetTestDatabase();
});

const names = (list: Json) => list.units.map((unit: Json) => unit.name).sort();

describe("registering units", () => {
  it("works out the warranty, keeps it as dates and finds units by it", async () => {
    const s = await unitScene();
    const today = await workspaceToday(s.workspaceId);
    const pump = await s.item("PUMP", "serial");
    const made = await s.unit({
      customerId: s.acme,
      customerSiteId: await s.addressOf(s.acme),
      itemId: pump,
      serialNumber: " SN-1 ",
      shippedOn: today,
    });
    expect(made).toMatchObject({
      name: "PUMP name",
      serialNumber: "SN-1",
      status: "in_service",
      source: "manual",
      customer: { name: "Acme" },
      site: { name: "Head office" },
      shippedOn: today,
      labourWarrantyEnds: warrantyEnd(today, 12),
      partsWarrantyEnds: warrantyEnd(today, 12),
      warranty: { labour: true, parts: true },
    });
    expect(made.allowedActions).toEqual(
      expect.arrayContaining(["update", "move", "retire", "delete"]),
    );
    await s.unit({
      customerId: s.acme,
      name: "Old one",
      shippedOn: "2020-01-01",
    });
    await s.unit({
      customerId: s.bolt,
      name: "Ends soon",
      shippedOn: "2020-01-01",
      labourWarrantyEnds: shiftDate(today, 3),
      partsWarrantyEnds: null,
    });
    await s.unit({ customerId: s.bolt, name: "No warranty" });
    const find = (query: string) => s.ok(s.viewer, "GET", s.units + query);
    expect(names(await find("?warranty=covered"))).toEqual([
      "Ends soon",
      "PUMP name",
    ]);
    expect(names(await find("?warranty=ending"))).toEqual(["Ends soon"]);
    expect(names(await find("?warranty=expired"))).toEqual([
      "No warranty",
      "Old one",
    ]);
    expect(names(await find("?q=sn-1"))).toEqual(["PUMP name"]);
    expect(names(await find("?q=bolt"))).toEqual(["Ends soon", "No warranty"]);
    expect(names(await find(`?customerId=${s.acme}`))).toEqual([
      "Old one",
      "PUMP name",
    ]);
    expect(names(await find(`?itemId=${pump}`))).toEqual(["PUMP name"]);
    const first = await find("?limit=3");
    expect(first.units).toHaveLength(3);
    const rest = await find(
      `?limit=3&cursor=${encodeURIComponent(first.nextCursor)}`,
    );
    expect(rest.units).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();
  });

  it("refuses what can't be", async () => {
    const s = await unitScene();
    const pump = await s.item("PUMP", "serial");
    await s.unit({ customerId: s.acme, itemId: pump, serialNumber: "SN-1" });
    const post = (body: Json) => s.request(s.owner, "POST", s.units, body);
    const taken = await post({
      customerId: s.bolt,
      itemId: pump,
      serialNumber: "sn-1",
    });
    expect(taken.status).toBe(409);
    expect((await post({ customerId: s.acme })).status).toBe(400);
    expect((await post({ customerId: "nope", name: "x" })).status).toBe(404);
    expect(
      (
        await post({
          customerId: s.acme,
          name: "x",
          customerSiteId: await s.addressOf(s.bolt),
        })
      ).status,
    ).toBe(400);
    const early = await post({
      customerId: s.acme,
      name: "x",
      shippedOn: "2026-01-10",
      labourWarrantyEnds: "2026-01-09",
    });
    expect(early.status).toBe(400);
    expect(
      (await post({ customerId: s.acme, name: "x", shippedOn: "2026-02-30" }))
        .status,
    ).toBe(400);
  });

  it("asks for the right, the app and the workspace", async () => {
    const s = await unitScene();
    const unit = await s.unit({ customerId: s.acme, name: "Pump" });
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    const one = `${s.units}/${unit.id}`;
    const status = async (
      ...args: Parameters<typeof s.request>
    ): Promise<number> => (await s.request(...args)).status;
    expect(await status(s.viewer, "GET", s.units)).toBe(200);
    expect(
      await status(s.viewer, "POST", s.units, {
        customerId: s.acme,
        name: "x",
      }),
    ).toBe(403);
    expect(await status(s.viewer, "PATCH", one, { name: "x" })).toBe(403);
    expect(await status(s.member, "PATCH", one, { name: "Pump 2" })).toBe(200);
    expect(await status(s.member, "DELETE", one)).toBe(403);
    // A guest sees projects only; the module is not there for them.
    expect(await status(guest, "GET", s.units)).toBe(404);
    expect(await status(s.stranger, "GET", one)).toBe(403);
    expect(await status(null, "GET", s.units)).toBe(401);
    // A unit of another workspace, through a workspace of one's own.
    const other = await createWorkspaceMember({ role: "owner" });
    expect(
      await status(
        other.user,
        "GET",
        `/service/${other.workspace.id}/units/${unit.id}`,
      ),
    ).toBe(403);
    await s.appOff("service");
    const off = await s.request(s.owner, "GET", s.units);
    expect(off.status).toBe(403);
    expect(off.text).toContain("APP_DISABLED");
  });
});

describe("a unit's life", () => {
  it("moves to another customer with its history", async () => {
    const s = await unitScene();
    const unit = await s.unit({
      customerId: s.acme,
      customerSiteId: await s.addressOf(s.acme),
      name: "Pump",
      shippedOn: "2020-01-01",
    });
    const move = (body: Json) =>
      s.request(s.member, "POST", `${s.units}/${unit.id}/move`, body);
    expect((await move({ customerId: s.acme })).status).toBe(400);
    const moved = await move({ customerId: s.bolt, note: "Sold on" });
    expect(moved.status, moved.text).toBe(200);
    expect(moved.json).toMatchObject({
      customer: { name: "Bolt" },
      site: null,
      labourWarrantyEnds: "2021-01-01",
      warranty: { labour: false, parts: false },
    });
    const back = await move({
      customerId: s.acme,
      movedOn: "2026-06-30",
      restartWarranty: true,
    });
    expect(back.json).toMatchObject({
      shippedOn: "2026-06-30",
      labourWarrantyEnds: "2027-06-30",
    });
    expect(await s.history("service_unit", unit.id)).toEqual([
      "moved",
      "moved",
      "created",
    ]);
  });

  it("is retired with a reason and put back", async () => {
    const s = await unitScene();
    const unit = await s.unit({ customerId: s.acme, name: "Pump" });
    const set = (body: Json) =>
      s.request(s.owner, "POST", `${s.units}/${unit.id}/status`, body);
    expect((await set({ status: "retired" })).status).toBe(400);
    const retired = await set({ status: "retired", reason: "Broken beyond" });
    expect(retired.json).toMatchObject({ status: "retired" });
    expect(retired.json.allowedActions).toContain("reinstate");
    expect(
      (
        await s.request(s.owner, "POST", `${s.units}/${unit.id}/move`, {
          customerId: s.bolt,
        })
      ).status,
    ).toBe(409);
    expect(
      (await s.ok(s.owner, "GET", `${s.units}?status=current`)).units,
    ).toEqual([]);
    expect((await set({ status: "in_service" })).json.status).toBe(
      "in_service",
    );
  });

  it("is deleted only while nothing was done with it", async () => {
    const s = await unitScene();
    const free = await s.unit({ customerId: s.acme, name: "Free" });
    const used = await s.unit({ customerId: s.acme, name: "Used" });
    await s.newReturn({ customerId: s.acme, lines: [{ unitId: used.id }] });
    const remove = (id: string) =>
      s.request(s.owner, "DELETE", `${s.units}/${id}`);
    expect((await remove(free.id)).status).toBe(200);
    expect((await remove(used.id)).status).toBe(409);
    const detail = await s.ok(s.owner, "GET", `${s.units}/${used.id}`);
    expect(detail.allowedActions).not.toContain("delete");
    expect(detail.returns).toHaveLength(1);
    // The customer stays while it has units.
    const gone = await s.request(
      s.owner,
      "DELETE",
      `/customers/${s.workspaceId}/${s.acme}`,
    );
    expect(gone.status).toBeGreaterThanOrEqual(400);
    const [customer] = await db
      .select()
      .from(customerTable)
      .where(eq(customerTable.id, s.acme));
    expect(customer).toBeTruthy();
  });

  it("gets one asset for a label, and gives it up", async () => {
    const s = await unitScene();
    const unit = await s.unit({
      customerId: s.acme,
      name: "Pump",
      serialNumber: "SN 1/A",
    });
    const asset = `${s.units}/${unit.id}/asset`;
    const [one, two] = await Promise.all([
      s.request(s.owner, "POST", asset, {}),
      s.request(s.owner, "POST", asset, {}),
    ]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    const made = one.status === 200 ? one.json : two.json;
    expect(made.asset).toMatchObject({ code: "SN-1/A", name: "Pump" });
    const assets = await db
      .select()
      .from(registerItemTable)
      .where(eq(registerItemTable.kind, "asset"));
    expect(assets).toHaveLength(1);
    // Everybody may read the register, so it says nothing of the customer.
    expect(JSON.stringify(assets)).not.toContain("Acme");
    const dropped = await s.ok(s.owner, "DELETE", asset);
    expect(dropped.asset).toBeNull();
    const again = await s.ok(s.owner, "POST", asset, {
      registerItemId: made.asset.id,
    });
    expect(again.asset.id).toBe(made.asset.id);
  });
});

describe("units as a file", () => {
  it("checks, adds and leaves what is there alone", async () => {
    const s = await unitScene();
    await s.item("PUMP", "serial");
    const csv = [
      "serial,name,item,customer,address,shipped_on,warranty_ends",
      "SN-1,,PUMP,Acme,Head office,2026-01-01,2027-01-01",
      "SN-2,Motor,,CU-Nobody,,,",
      "SN-3,Fan,,Bolt,,2026-13-01,",
    ].join("\n");
    const run = (body: Json, as = s.owner) =>
      s.request(as, "POST", `${s.units}/import`, body);
    expect((await run({ csv, dryRun: true }, s.viewer)).status).toBe(403);
    const checked = await run({ csv, dryRun: true });
    expect(checked.status, checked.text).toBe(200);
    expect(checked.json.committed).toBe(false);
    expect(await db.select().from(serviceUnitTable)).toEqual([]);
    const good = csv.split("\n").slice(0, 2).join("\n");
    const done = await run({ csv: good });
    expect(done.json).toMatchObject({ committed: true, created: 1 });
    const twice = await run({ csv: good });
    expect(twice.json).toMatchObject({ created: 0 });
    expect(await db.select().from(serviceUnitTable)).toHaveLength(1);
    const file = await s.request(
      s.viewer,
      "GET",
      `/workspace/${s.workspaceId}/records/service_unit/export?customerId=${s.acme}`,
    );
    expect(file.status).toBe(200);
    expect(file.text).toContain(
      '"SN-1","PUMP name","PUMP","CU-Acme","Acme","Head office"',
    );
    // The export goes back in as it is.
    expect((await run({ csv: file.text, dryRun: true })).json).toMatchObject({
      problems: [],
      create: 0,
      skip: 1,
    });
  });
});

describe("shipments", () => {
  async function shipped(serials: string[]) {
    const s = await unitScene({ stock: true });
    const pump = await s.item("PUMP", "serial");
    await s.stockUp(pump, String(serials.length), serials);
    const order = async (customerId: string, quantity: string) =>
      s.newOrder(customerId, [
        { itemId: pump, description: "Pump", quantity, unitPrice: "100" },
      ]);
    const ship = async (
      order: { id: string; lineIds: string[] },
      numbers: string[],
    ) => {
      const res = await s.request(
        s.owner,
        "POST",
        `/sales/${s.workspaceId}/orders/${order.id}/ship`,
        {
          siteId: s.siteId,
          lines: [
            {
              lineId: order.lineIds[0],
              quantity: String(numbers.length),
              binId: s.shelf,
              lots: numbers.map((number) => ({ number, quantity: "1" })),
            },
          ],
        },
      );
      expect(res.status, res.text).toBe(200);
      return res.json;
    };
    const list = async () =>
      (await s.ok(s.owner, "GET", s.units)).units as Json[];
    return { ...s, pump, order, ship, list };
  }

  it("makes a unit of every serial number, and takes it back on a void", async () => {
    const s = await shipped(["SN-1", "SN-2"]);
    const order = await s.order(s.acme, "2");
    const shipment = await s.ship(order, ["SN-1", "SN-2"]);
    const units = await s.list();
    expect(units).toHaveLength(2);
    expect(units[0]).toMatchObject({
      source: "shipment",
      status: "in_service",
      customer: { name: "Acme" },
      warranty: { labour: true, parts: true },
    });
    const one = units.find((unit) => unit.serialNumber === "SN-1");
    const detail = await s.ok(s.owner, "GET", `${s.units}/${one?.id}`);
    expect(detail.shipments).toHaveLength(1);
    expect(detail.lot).toBeTruthy();
    // Somebody worked with SN-1, so it stays as a retired unit.
    await s.ok(s.owner, "PATCH", `${s.units}/${one?.id}`, {
      notes: "Checked",
    });
    const documentId = detail.shipments[0].id;
    expect(shipment).toBeTruthy();
    const res = await s.voidDocument(documentId);
    expect(res.status, res.text).toBeLessThan(300);
    const left = await s.list();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ serialNumber: "SN-1", status: "retired" });
  });

  it("moves a unit shipped again, and puts it back as it was", async () => {
    const s = await shipped(["SN-1"]);
    const known = await s.unit({
      customerId: s.acme,
      itemId: s.pump,
      serialNumber: "SN-1",
      shippedOn: "2020-01-01",
    });
    await s.ship(await s.order(s.bolt, "1"), ["SN-1"]);
    const moved = await s.ok(s.owner, "GET", `${s.units}/${known.id}`);
    expect(moved).toMatchObject({
      customer: { name: "Bolt" },
      warranty: { labour: true, parts: true },
    });
    const res = await s.voidDocument(moved.shipments[0].id);
    expect(res.status, res.text).toBeLessThan(300);
    expect(await s.ok(s.owner, "GET", `${s.units}/${known.id}`)).toMatchObject({
      customer: { name: "Acme" },
      shippedOn: "2020-01-01",
      warranty: { labour: false, parts: false },
    });
    expect(await s.history("service_unit", known.id)).toEqual([
      "shipment_reversed",
      "shipped",
      "created",
    ]);
  });

  it("makes none while the Service app is off", async () => {
    const s = await shipped(["SN-1"]);
    await s.appOff("service");
    await s.ship(await s.order(s.acme, "1"), ["SN-1"]);
    expect(await db.select().from(serviceUnitTable)).toEqual([]);
  });
});
