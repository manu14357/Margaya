import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryDocumentTable,
  lotTable,
  maintenanceOrderTable,
  maintenancePartTable,
  maintenancePlanTable,
  projectTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { unitScene } from "./helpers/customer-units";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import type { Json, User } from "./helpers/purchasing";

// Spare parts on maintenance plans and orders: who may change and issue
// them, stock going out and coming back, voiding an issue, what open orders
// reserve, and plans handing their parts to each order they create.

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
});

async function partsScene({ stock = true } = {}) {
  const s = await unitScene({ stock });
  const { workspaceId, owner } = s;
  await db
    .insert(workspaceAppTable)
    .values({ workspaceId, appKey: "maintenance", enabled: true });
  const m = "/maintenance";
  const w = `${m}/workspace/${workspaceId}`;
  const center = (await s.ok(owner, "POST", `${w}/work-centers`, {
    name: "L press",
  })) as { id: string };
  const raise = async (
    as: User = owner,
    projectId: string = s.projectId,
  ): Promise<string> =>
    (
      await s.ok(as, "POST", `${m}/orders`, {
        projectId,
        title: "L leak at the press",
        workCenterId: center.id,
      })
    ).id;
  const parts = (orderId: string, as: User = owner) =>
    s.request(as, "GET", `${m}/orders/${orderId}/parts`);
  const add = (orderId: string, body: Json, as: User = owner) =>
    s.request(as, "POST", `${m}/orders/${orderId}/parts`, body);
  const issue = (
    orderId: string,
    partId: string,
    body: Json = {},
    as = owner,
  ) =>
    s.request(as, "POST", `${m}/orders/${orderId}/parts/${partId}/issue`, body);
  const bringBack = (
    orderId: string,
    partId: string,
    body: Json = {},
    as = owner,
  ) =>
    s.request(
      as,
      "POST",
      `${m}/orders/${orderId}/parts/${partId}/return`,
      body,
    );
  const reserved = (itemId: string, as: User = owner) =>
    s.ok(as, "GET", `${w}/items/${itemId}/reserved`);
  const close = (orderId: string, status = "completed") =>
    db
      .update(maintenanceOrderTable)
      .set({ lastStatus: status })
      .where(eq(maintenanceOrderTable.id, orderId));
  return {
    ...s,
    m,
    w,
    center,
    raise,
    parts,
    add,
    issue,
    bringBack,
    reserved,
    close,
  };
}

describe("rights", () => {
  it("lets members add, change, issue and remove parts; viewers only read", async () => {
    const s = await partsScene();
    const seal = await s.item("L-SEAL");
    await s.stockUp(seal, "10");
    const orderId = await s.raise();

    expect(
      (await s.add(orderId, { itemId: seal, quantity: "1" }, s.viewer)).status,
    ).toBe(403);
    const added = await s.add(
      orderId,
      { itemId: seal, quantity: "2" },
      s.member,
    );
    expect(added.status, added.text).toBe(200);
    const part = added.json.parts[0];
    expect(part).toMatchObject({
      item: { id: seal, number: "L-SEAL" },
      quantity: "2",
      issuedQuantity: "0",
      reservedQuantity: "2",
      stocked: true,
    });

    const seen = await s.parts(orderId, s.viewer);
    expect(seen.status).toBe(200);
    expect(seen.json).toMatchObject({ canEdit: false, canIssue: false });
    // No cost:read for a viewer: no money on the page.
    expect(seen.json.issuedValue).toBeNull();
    expect(seen.json.parts[0].unitCost).toBeNull();
    expect((await s.parts(orderId, s.member)).json).toMatchObject({
      canEdit: true,
      canIssue: true,
    });

    const path = `${s.m}/orders/${orderId}/parts/${part.id}`;
    expect(
      (await s.request(s.viewer, "PATCH", path, { quantity: "3" })).status,
    ).toBe(403);
    expect(
      (await s.request(s.member, "PATCH", path, { quantity: "3" })).json
        .parts[0].quantity,
    ).toBe("3");
    expect((await s.issue(orderId, part.id, {}, s.viewer)).status).toBe(403);

    // Maintenance rights alone don't move stock.
    const fitter = await s.role("l_fitter", {
      maintenance: ["create", "read", "update"],
      stock: ["read"],
      item: ["read"],
    });
    expect((await s.parts(orderId, fitter)).json).toMatchObject({
      canEdit: true,
      canIssue: false,
    });
    expect((await s.issue(orderId, part.id, {}, fitter)).status).toBe(403);

    expect((await s.request(s.viewer, "DELETE", path)).status).toBe(403);
    expect((await s.request(s.member, "DELETE", path)).status).toBe(200);
    expect((await s.parts(orderId)).json.parts).toEqual([]);
  });

  it("reads an order of a hidden project as missing", async () => {
    const s = await partsScene();
    const seal = await s.item("L-SEAL");
    const orderId = await s.raise();
    const { json } = await s.add(orderId, { itemId: seal, quantity: "1" });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.projectId));
    const outsider = await addWorkspaceMember(s.workspaceId, "member");
    expect((await s.parts(orderId, outsider)).status).toBe(404);
    expect(
      (await s.add(orderId, { itemId: seal, quantity: "1" }, outsider)).status,
    ).toBe(404);
    expect(
      (await s.issue(orderId, json.parts[0].id, {}, outsider)).status,
    ).toBe(404);
    // The reservation list leaves the hidden order out too.
    expect(await s.reserved(seal, outsider)).toMatchObject({
      total: "0",
      orders: [],
    });
    expect((await s.reserved(seal)).total).toBe("1");
  });

  it("answers 403 while Maintenance is off, and refuses issuing while Inventory is off", async () => {
    const s = await partsScene();
    const seal = await s.item("L-SEAL");
    await s.stockUp(seal, "5");
    const orderId = await s.raise();
    const { json } = await s.add(orderId, { itemId: seal, quantity: "1" });
    const partId = json.parts[0].id;

    await s.appOff("inventory");
    // The list still works; issuing waits for Inventory.
    expect((await s.parts(orderId)).json.canIssue).toBe(false);
    expect((await s.add(orderId, { itemId: seal, quantity: "1" })).status).toBe(
      200,
    );
    expect((await s.issue(orderId, partId)).status).toBe(422);

    await s.appOff("maintenance");
    const off = await s.parts(orderId);
    expect(off.status).toBe(403);
    expect(off.json.code).toBe("APP_DISABLED");
  });
});

describe("stock", () => {
  it("issues from stock, brings back, and a void puts the numbers back", async () => {
    const s = await partsScene();
    const seal = await s.item("L-SEAL");
    await s.stockUp(seal, "10");
    const orderId = await s.raise();
    const { json } = await s.add(orderId, {
      itemId: seal,
      quantity: "4",
      siteId: s.siteId,
    });
    const partId = json.parts[0].id;

    const out = await s.issue(orderId, partId, {
      quantity: "3",
      binId: s.shelf,
    });
    expect(out.status, out.text).toBe(200);
    expect(await s.inBin(seal, s.shelf)).toBe(7);
    let list = (await s.parts(orderId)).json;
    expect(list.parts[0]).toMatchObject({
      issuedQuantity: "3",
      reservedQuantity: "1",
    });
    expect(list.documents).toHaveLength(1);
    const [document] = await db
      .select()
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.id, out.json.documentId));
    expect(document).toMatchObject({
      kind: "issue",
      sourceType: "maintenance_order",
      sourceId: orderId,
      status: "posted",
    });

    // A part with stock on the order can't be removed.
    expect(
      (
        await s.request(
          s.owner,
          "DELETE",
          `${s.m}/orders/${orderId}/parts/${partId}`,
        )
      ).status,
    ).toBe(409);

    // More than was issued can't come back.
    expect(
      (await s.bringBack(orderId, partId, { quantity: "5", binId: s.shelf }))
        .status,
    ).toBeGreaterThanOrEqual(400);
    const back = await s.bringBack(orderId, partId, {
      quantity: "1",
      binId: s.shelf,
    });
    expect(back.status, back.text).toBe(200);
    expect(await s.inBin(seal, s.shelf)).toBe(8);
    list = (await s.parts(orderId)).json;
    expect(list.parts[0].issuedQuantity).toBe("2");

    // Voiding the return puts the one back on the order; voiding the issue
    // then takes all three off and the stock back on the shelf.
    const voided = await s.voidDocument(back.json.documentId);
    expect(voided.status, voided.text).toBeLessThan(300);
    expect((await s.parts(orderId)).json.parts[0].issuedQuantity).toBe("3");
    const voidIssue = await s.voidDocument(out.json.documentId);
    expect(voidIssue.status, voidIssue.text).toBeLessThan(300);
    list = (await s.parts(orderId)).json;
    expect(list.parts[0]).toMatchObject({
      issuedQuantity: "0",
      reservedQuantity: "4",
    });
    expect(await s.inBin(seal, s.shelf)).toBe(10);
  });

  it("refuses batches and serials that don't add up, on orders and service jobs", async () => {
    const s = await partsScene();
    const pump = await s.item("L-PUMP", "serial");
    await s.stockUp(pump, "5", ["P1", "P2", "P3", "P4", "P5"]);
    const lots = (
      await db
        .select({ lotId: lotTable.id })
        .from(lotTable)
        .where(eq(lotTable.itemId, pump))
    ).map(({ lotId }) => ({ lotId, quantity: "1" }));
    expect(lots).toHaveLength(5);

    const orderId = await s.raise();
    const { json } = await s.add(orderId, { itemId: pump, quantity: "5" });
    const partId = json.parts[0].id;
    const job = await s.ok(s.owner, "POST", `/service/${s.workspaceId}/jobs`, {
      customerId: s.acme,
      title: "Swap the pump",
    });
    const use = (body: Json) =>
      s.request(
        s.owner,
        "POST",
        `/service/${s.workspaceId}/jobs/${job.id}/parts`,
        { itemId: pump, ...body },
      );
    // With and without a bin named: nothing moves and nothing is recorded.
    for (const where of [{}, { binId: s.shelf }]) {
      const body = { quantity: "5", lots: lots.slice(0, 2), ...where };
      for (const res of [
        await s.issue(orderId, partId, body),
        await use(body),
      ]) {
        expect(res.status, res.text).toBe(422);
        expect(res.text).toContain("add up to 2, not 5");
      }
    }
    expect(await s.inBin(pump, s.shelf)).toBe(5);
    expect((await s.parts(orderId)).json.parts[0].issuedQuantity).toBe("0");

    // The right number goes out, on the order and on the job, both ways.
    const out = await s.issue(orderId, partId, {
      quantity: "2",
      lots: lots.slice(0, 2),
    });
    expect(out.status, out.text).toBe(200);
    expect((await s.parts(orderId)).json.parts[0].issuedQuantity).toBe("2");
    for (const body of [
      { quantity: "1", lots: lots.slice(2, 3) },
      { quantity: "2", lots: lots.slice(3), binId: s.shelf },
    ]) {
      const res = await use(body);
      expect(res.status, res.text).toBeLessThan(300);
    }
    expect(await s.inBin(pump, s.shelf)).toBe(0);
  });

  it("lists what an order holds by batch and serial, and takes part of it back", async () => {
    const s = await partsScene();
    const pump = await s.item("L-PUMP", "serial");
    await s.stockUp(pump, "3", ["P1", "P2", "P3"]);
    const lots = await db
      .select({ id: lotTable.id, number: lotTable.number })
      .from(lotTable)
      .where(eq(lotTable.itemId, pump))
      .orderBy(lotTable.number);
    const orderId = await s.raise();
    const { json } = await s.add(orderId, { itemId: pump, quantity: "3" });
    const partId = json.parts[0].id;
    expect(json.parts[0].issuedLots).toEqual([]);
    const out = await s.issue(orderId, partId, {
      quantity: "3",
      lots: lots.map(({ id: lotId }) => ({ lotId, quantity: "1" })),
    });
    expect(out.status, out.text).toBe(200);
    const held = async () =>
      (await s.parts(orderId)).json.parts[0].issuedLots.map(
        (lot: { number: string; quantity: string }) =>
          `${lot.number}:${lot.quantity}`,
      );
    expect(await held()).toEqual(["P1:1", "P2:1", "P3:1"]);

    // Some of several: the API asks which, so the screen must say.
    const unnamed = await s.bringBack(orderId, partId, { quantity: "1" });
    expect(unnamed.status, unnamed.text).toBe(422);
    const named = await s.bringBack(orderId, partId, {
      quantity: "1",
      lots: [{ lotId: lots[1]?.id, quantity: "1" }],
    });
    expect(named.status, named.text).toBe(200);
    expect(await held()).toEqual(["P1:1", "P3:1"]);
    expect(await s.inBin(pump, s.shelf)).toBe(1);
  });

  it("issues the reserved rest by default and refuses a closed order", async () => {
    const s = await partsScene();
    const seal = await s.item("L-SEAL");
    await s.stockUp(seal, "10");
    const orderId = await s.raise();
    const { json } = await s.add(orderId, { itemId: seal, quantity: "2" });
    const partId = json.parts[0].id;
    const out = await s.issue(orderId, partId, { binId: s.shelf });
    expect(out.status, out.text).toBe(200);
    expect((await s.parts(orderId)).json.parts[0].issuedQuantity).toBe("2");

    await s.close(orderId);
    expect((await s.add(orderId, { itemId: seal, quantity: "1" })).status).toBe(
      409,
    );
    expect((await s.issue(orderId, partId, { quantity: "1" })).status).toBe(
      409,
    );
    // Nobody could bring the parts back once the order is gone.
    const path = `${s.m}/orders/${orderId}`;
    const kept = await s.request(s.owner, "DELETE", path);
    expect([kept.status, kept.text]).toEqual([
      409,
      "Parts were issued to this order. Bring them back first, or complete or cancel the order instead.",
    ]);
    // What is left over can still come back after the work is done.
    const back = await s.bringBack(orderId, partId, { binId: s.shelf });
    expect(back.status, back.text).toBe(200);
    expect(await s.inBin(seal, s.shelf)).toBe(10);
    expect((await s.request(s.owner, "DELETE", path)).status).toBe(200);
  });
});

describe("reservations", () => {
  it("counts the unissued parts of open orders only", async () => {
    const s = await partsScene();
    const seal = await s.item("L-SEAL");
    await s.stockUp(seal, "10");
    const first = await s.raise();
    const second = await s.raise();
    const a = (await s.add(first, { itemId: seal, quantity: "5" })).json
      .parts[0];
    await s.add(second, { itemId: seal, quantity: "2" });
    expect(await s.reserved(seal)).toMatchObject({ total: "7", more: 0 });

    await s.issue(first, a.id, { quantity: "2", binId: s.shelf });
    const after = await s.reserved(seal);
    expect(after.total).toBe("5");
    expect(
      Object.fromEntries(
        (after.orders as Json[]).map((order) => [order.id, order.quantity]),
      ),
    ).toEqual({ [first]: "3", [second]: "2" });

    await s.close(second, "cancelled");
    expect((await s.reserved(seal)).total).toBe("3");
    expect((await s.reserved(seal, s.viewer)).total).toBe("3");
  });
});

describe("plans", () => {
  it("copies the plan's parts onto each order it creates", async () => {
    const s = await partsScene();
    const seal = await s.item("L-SEAL");
    const grease = await s.item("L-GREASE");
    const start = new Date(Date.now() + 10 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const plan = await s.ok(s.owner, "POST", `${s.w}/plans`, {
      name: "L grease the press",
      projectId: s.projectId,
      workCenterId: s.center.id,
      frequency: "daily",
      leadDays: 1,
      startDate: start,
      parts: "Rags",
    });
    const planParts = `${s.m}/plans/${plan.id}/parts`;
    expect(
      (
        await s.request(s.viewer, "POST", planParts, {
          itemId: seal,
          quantity: "1",
        })
      ).status,
    ).toBe(403);
    await s.ok(s.member, "POST", planParts, {
      itemId: seal,
      quantity: "2",
      siteId: s.siteId,
      note: "L top seal",
    });
    await s.ok(s.owner, "POST", planParts, { itemId: grease, quantity: "3" });
    const listed = await s.ok(s.viewer, "GET", planParts);
    expect(listed.parts).toHaveLength(2);
    expect(listed.canIssue).toBe(false);

    // Make it due today, then let it create its order.
    await db
      .update(maintenancePlanTable)
      .set({ nextDueDate: await workspaceToday(s.workspaceId) })
      .where(eq(maintenancePlanTable.id, plan.id));
    const made = await s.ok(
      s.owner,
      "POST",
      `${s.m}/plans/${plan.id}/generate-now`,
    );
    expect(made.created).toBe(1);
    const [order] = await db
      .select()
      .from(maintenanceOrderTable)
      .where(eq(maintenanceOrderTable.planId, plan.id));
    expect(order).toBeDefined();
    const onOrder = await db
      .select()
      .from(maintenancePartTable)
      .where(
        and(
          eq(maintenancePartTable.orderId, order?.id ?? ""),
          eq(maintenancePartTable.workspaceId, s.workspaceId),
        ),
      )
      .orderBy(maintenancePartTable.position);
    expect(
      onOrder.map((part) => [
        part.itemId,
        Number(part.quantity),
        part.siteId,
        part.note,
      ]),
    ).toEqual([
      [seal, 2, s.siteId, "L top seal"],
      [grease, 3, null, null],
    ]);
    // The plan keeps its own list.
    expect((await s.ok(s.owner, "GET", planParts)).parts).toHaveLength(2);
    expect((await s.reserved(seal)).total).toBe("2");
  });
});
