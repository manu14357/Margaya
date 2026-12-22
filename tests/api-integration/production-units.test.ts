import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryBalanceTable,
  inventoryLocationTable,
  inventoryReasonTable,
  itemLotSettingsTable,
  itemTable,
  lotLinkTable,
  lotTable,
  materialRequestTable,
  projectMemberTable,
  projectTable,
  registerItemTable,
  workInstructionTable,
  workInstructionVersionTable,
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderTable,
  workOrderUnitTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import {
  type PostSourceDocumentInput,
  postSourceDocument,
} from "../../apps/api/src/inventory-document/post-source";
import { defaultRolePayloads } from "../../packages/permissions/src";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";
import { posting } from "./helpers/production";
import {
  floorScene,
  type Json,
  ok,
  operationRow,
  type User,
} from "./helpers/production-floor";

// Material delivered to the line, units converted, when
// serial numbers are given, the expiry of what an order makes, and new
// instruction versions on running work.

beforeEach(async () => {
  await resetTestDatabase();
});

type Scene = Awaited<ReturnType<typeof floorScene>>;

async function turnOn(s: Scene, ...apps: string[]) {
  for (const appKey of apps) {
    await db
      .insert(workspaceAppTable)
      .values({
        workspaceId: s.workspaceId,
        appKey,
        enabled: true,
        enabledBy: s.owner.id,
      })
      .onConflictDoNothing();
  }
}

async function bin(s: Scene, code: string) {
  const [row] = await db
    .insert(registerItemTable)
    .values({ workspaceId: s.workspaceId, kind: "location", name: code, code })
    .returning();
  const id = row?.id ?? "";
  await db.insert(inventoryLocationTable).values({
    registerItemId: id,
    workspaceId: s.workspaceId,
    siteId: s.siteId,
  });
  return id;
}

async function stock(
  s: Scene,
  itemId: string,
  binId: string,
  quantity: string,
  lots?: Json[],
) {
  const documents = `/inventory/${s.workspaceId}/documents`;
  const draft = await ok(
    await s.request(s.owner, "POST", documents, {
      kind: "receipt",
      siteId: s.siteId,
      lines: [{ itemId, quantity, toBinId: binId, lots }],
    }),
  );
  await ok(
    await s.request(s.owner, "POST", `${documents}/${draft.id}/post`, {}),
  );
}

const onHand = async (itemId: string, binId?: string) =>
  (
    await db
      .select()
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.itemId, itemId))
  )
    .filter((row) => !binId || row.binId === binId)
    .reduce((sum, row) => sum + Number(row.onHand), 0);

const track = (itemId: string, tracking: "batch" | "serial") =>
  db.update(itemTable).set({ tracking }).where(eq(itemTable.id, itemId));

const unitsOf = (orderId: string) =>
  db
    .select()
    .from(workOrderUnitTable)
    .where(eq(workOrderUnitTable.workOrderId, orderId));

describe("delivering a material request", () => {
  it("moves the stock to the line once, for who may move stock", async () => {
    const s = await floorScene();
    await turnOn(s, "inventory");
    const store = await bin(s, "STORE");
    const line = await bin(s, "LINE");
    await stock(s, s.materialId, store, "20");
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    const asked = await ok(
      await s.request(
        operator,
        "POST",
        `/production/${s.workspaceId}/operations/${s.first.cut}/material-requests`,
        { itemId: s.materialId, quantity: "5", toBinId: line },
      ),
    );
    const deliver = (as: User, body: Json) =>
      s.request(
        as,
        "POST",
        `/production/${s.workspaceId}/material-requests/${asked.id}/deliver`,
        body,
      );
    expect((await deliver(operator, { fromBinId: store })).status).toBe(403);
    const done = await ok(await deliver(s.owner, { fromBinId: store }));
    expect(done.documentId).toBeTruthy();
    expect(await onHand(s.materialId, store)).toBe(15);
    expect(await onHand(s.materialId, line)).toBe(5);
    const [row] = await db
      .select()
      .from(materialRequestTable)
      .where(eq(materialRequestTable.id, asked.id));
    expect(row).toMatchObject({
      status: "delivered",
      documentId: done.documentId,
    });
    // A delivered request is neither delivered nor cancelled again.
    expect((await deliver(s.owner, { fromBinId: store })).status).toBe(409);
    expect(await onHand(s.materialId, line)).toBe(5);
  });

  it("makes a picking list for one operation only", async () => {
    const s = await floorScene();
    await turnOn(s, "inventory");
    const store = await bin(s, "STORE");
    const line = await bin(s, "LINE");
    await stock(s, s.materialId, store, "50");
    const path = `${s.orders}/${s.first.id}/materials/picking-list`;
    // The steel is cut: welding needs none of it.
    const weld = await s.request(s.owner, "POST", path, {
      toBinId: line,
      operationId: s.first.weld,
    });
    expect(weld.status).toBeGreaterThanOrEqual(400);
    const cut = await ok(
      await s.request(s.owner, "POST", path, {
        toBinId: line,
        operationId: s.first.cut,
      }),
    );
    expect(cut.number).toBeTruthy();
  });
});

describe("converting a unit", () => {
  it("turns a serial unit into one of another item and links the two", async () => {
    const s = await floorScene();
    await turnOn(s, "inventory", "lots");
    const store = await bin(s, "STORE");
    const oldItem = await s.item("PUMP-A", { tracking: "serial" });
    const newItem = await s.item("PUMP-B", { tracking: "serial" });
    const plain = await s.item("PUMP-C");
    await stock(s, oldItem, store, "1", [{ number: "SN-1", quantity: "1" }]);
    const [unit] = await db
      .select()
      .from(lotTable)
      .where(eq(lotTable.itemId, oldItem));
    const convert = (as: User, toItemId: string) =>
      s.request(
        as,
        "POST",
        `/production/${s.workspaceId}/units/${unit?.id}/convert`,
        { toItemId, note: "reworked" },
      );
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    expect((await convert(operator, newItem)).status).toBe(403);
    expect((await convert(s.owner, oldItem)).status).toBe(400);
    expect((await convert(s.owner, plain)).status).toBe(400);

    const made = await ok(await convert(s.owner, newItem));
    expect(await onHand(oldItem)).toBe(0);
    expect(await onHand(newItem, store)).toBe(1);
    const [lot] = await db
      .select()
      .from(lotTable)
      .where(eq(lotTable.id, made.lotId));
    expect(lot).toMatchObject({ itemId: newItem, number: "SN-1" });
    const links = await db
      .select()
      .from(lotLinkTable)
      .where(eq(lotLinkTable.childLotId, made.lotId));
    expect(links).toMatchObject([{ parentLotId: unit?.id, kind: "consumed" }]);
    // It left stock as the old item, so it can't convert twice.
    expect((await convert(s.owner, newItem)).status).toBe(409);
  });

  it("tells the floor whether a unit is in stock, only to who may adjust stock", async () => {
    const s = await floorScene();
    await turnOn(s, "inventory", "lots");
    const store = await bin(s, "STORE");
    const pump = await s.item("PUMP-A", { tracking: "serial" });
    const other = await s.item("PUMP-B", { tracking: "serial" });
    await stock(s, pump, store, "1", [{ number: "SN-1", quantity: "1" }]);
    const [unit] = await db
      .select()
      .from(lotTable)
      .where(eq(lotTable.itemId, pump));
    // The order made it: its label opens the traveler.
    await db.insert(workOrderUnitTable).values({
      workspaceId: s.workspaceId,
      workOrderId: s.first.id,
      lotId: unit?.id ?? "",
      status: "completed",
    });
    const traveler = async (as: User) =>
      (await ok(
        await s.request(
          as,
          "GET",
          `/production/${s.workspaceId}/floor/units/${unit?.id}`,
        ),
      )) as Json;
    // Where to take it from comes along, so a scrap starts at the right place.
    expect(await traveler(s.owner)).toMatchObject({
      inStock: true,
      stockPlace: { siteId: s.siteId, binId: store },
    });
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    expect(await traveler(operator)).toMatchObject({
      inStock: null,
      stockPlace: null,
    });
    await ok(
      await s.request(
        s.owner,
        "POST",
        `/production/${s.workspaceId}/units/${unit?.id}/convert`,
        { toItemId: other, note: "reworked" },
      ),
    );
    expect(await traveler(s.owner)).toMatchObject({
      inStock: false,
      stockPlace: null,
    });
  });

  it("names the unit a part was built into, when its order is in sight", async () => {
    const s = await floorScene();
    await turnOn(s, "inventory", "lots");
    const store = await bin(s, "STORE");
    const pump = await s.item("PUMP-A", { tracking: "serial" });
    await stock(s, pump, store, "2", [
      { number: "SN-1", quantity: "1" },
      { number: "SN-9", quantity: "1" },
    ]);
    const lots = await db
      .select()
      .from(lotTable)
      .where(eq(lotTable.itemId, pump));
    const part = lots.find((lot) => lot.number === "SN-1");
    const frame = lots.find((lot) => lot.number === "SN-9");
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
      name: "Frames",
      slug: "FRM",
    });
    const second = await s.order({ projectId: project.id });
    await db.insert(workOrderUnitTable).values([
      {
        workspaceId: s.workspaceId,
        workOrderId: s.first.id,
        lotId: part?.id ?? "",
        status: "completed",
      },
      {
        workspaceId: s.workspaceId,
        workOrderId: second.id,
        lotId: frame?.id ?? "",
        status: "completed",
      },
    ]);
    await db.insert(lotLinkTable).values({
      workspaceId: s.workspaceId,
      parentLotId: part?.id ?? "",
      childLotId: frame?.id ?? "",
      kind: "consumed",
      quantity: "1",
      workOrderId: second.id,
    });
    const builtInto = async (as: User) =>
      (
        (await ok(
          await s.request(
            as,
            "GET",
            `/production/${s.workspaceId}/floor/units/${part?.id}`,
          ),
        )) as Json
      ).builtInto;
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    expect(await builtInto(operator)).toMatchObject([
      { lotId: frame?.id, number: "SN-9" },
    ]);
    // A private project the person isn't in keeps its unit out of sight.
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    expect(await builtInto(operator)).toEqual([]);
    expect(await builtInto(s.owner)).toHaveLength(1);
  });

  it("says nothing of stock while Inventory is off", async () => {
    const s = await floorScene();
    await turnOn(s, "inventory", "lots");
    const store = await bin(s, "STORE");
    const pump = await s.item("PUMP-A", { tracking: "serial" });
    await stock(s, pump, store, "1", [{ number: "SN-1", quantity: "1" }]);
    const [unit] = await db
      .select()
      .from(lotTable)
      .where(eq(lotTable.itemId, pump));
    await db.insert(workOrderUnitTable).values({
      workspaceId: s.workspaceId,
      workOrderId: s.first.id,
      lotId: unit?.id ?? "",
      status: "completed",
    });
    const inStock = async () =>
      (
        (await ok(
          await s.request(
            s.owner,
            "GET",
            `/production/${s.workspaceId}/floor/units/${unit?.id}`,
          ),
        )) as Json
      ).inStock;
    expect(await inStock()).toBe(true);
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "inventory"),
        ),
      );
    expect(await inStock()).toBeNull();
  });

  it("names the units of the order a part was issued to, when no unit names it", async () => {
    const s = await floorScene();
    await turnOn(s, "inventory", "lots");
    const store = await bin(s, "STORE");
    const pump = await s.item("PUMP-A", { tracking: "serial" });
    // Each bracket the orders make is a unit of its own.
    await track(s.itemId, "serial");
    await stock(s, pump, store, "1", [{ number: "SN-1", quantity: "1" }]);
    const [part] = await db
      .select()
      .from(lotTable)
      .where(eq(lotTable.itemId, pump));
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
      name: "Frames",
      slug: "FRM",
    });
    const second = await s.order({ projectId: project.id });
    // The pump's own order made it; the second order took it and made a
    // bracket, with no link from the pump to the bracket.
    const made = await posting(s.workspaceId, s.owner.id, async (context) => {
      const source = (
        kind: "issue" | "receipt",
        lines: PostSourceDocumentInput["lines"],
      ) =>
        postSourceDocument(context, {
          workspaceId: s.workspaceId,
          userId: s.owner.id,
          kind,
          siteId: s.siteId,
          postingDate: new Date().toISOString().slice(0, 10),
          source: { type: "work_order", id: second.id },
          lines,
          postStock: true,
        });
      await source("issue", [
        {
          itemId: pump,
          quantity: "1",
          lots: [{ lotId: part?.id ?? "", quantity: "1" }],
        },
      ]);
      const received = await source("receipt", [
        {
          itemId: s.itemId,
          quantity: "1",
          lots: [{ number: "BR-1", quantity: "1" }],
        },
      ]);
      return received.lines[0]?.lots?.[0]?.lotId ?? "";
    });
    expect(made).not.toBe("");
    await db.insert(workOrderUnitTable).values([
      {
        workspaceId: s.workspaceId,
        workOrderId: s.first.id,
        lotId: part?.id ?? "",
        status: "completed",
      },
      {
        workspaceId: s.workspaceId,
        workOrderId: second.id,
        lotId: made,
        status: "completed",
      },
    ]);
    const builtInto = async (as: User) =>
      (
        (await ok(
          await s.request(
            as,
            "GET",
            `/production/${s.workspaceId}/floor/units/${part?.id}`,
          ),
        )) as Json
      ).builtInto;
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    expect(await builtInto(operator)).toEqual([
      {
        lotId: made,
        number: "BR-1",
        item: { number: "BRACKET", name: "BRACKET" },
      },
    ]);
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    expect(await builtInto(operator)).toEqual([]);
    expect(await builtInto(s.owner)).toHaveLength(1);
  });
});

describe("a project role below the workspace role", () => {
  it("can't convert units or handle requests of that project", async () => {
    const s = await floorScene();
    await turnOn(s, "inventory", "lots");
    const store = await bin(s, "STORE");
    const oldItem = await s.item("PUMP-A", { tracking: "serial" });
    const newItem = await s.item("PUMP-B", { tracking: "serial" });
    await stock(s, oldItem, store, "1", [{ number: "SN-9", quantity: "1" }]);
    const [unit] = await db
      .update(lotTable)
      .set({ workOrderId: s.first.id })
      .where(eq(lotTable.itemId, oldItem))
      .returning();
    const asked = await ok(
      await s.request(
        s.owner,
        "POST",
        `/production/${s.workspaceId}/operations/${s.first.cut}/material-requests`,
        { itemId: s.materialId, quantity: "1" },
      ),
    );

    // A role that converts and delivers everywhere else.
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "converter",
      permission: JSON.stringify({
        ...defaultRolePayloads.member,
        stock: ["read", "move", "count", "adjust"],
      }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const person = await addPerson(s.workspaceId, "P Cara", "converter");
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    const asProjectRole = async (role: string) => {
      await db
        .delete(projectMemberTable)
        .where(eq(projectMemberTable.userId, person.id));
      await db
        .insert(projectMemberTable)
        .values({ projectId: s.project.id, userId: person.id, role });
    };
    const base = `/production/${s.workspaceId}`;
    const convert = (why: Json = { note: "other version" }) =>
      s.request(person, "POST", `${base}/units/${unit?.id}/convert`, {
        toItemId: newItem,
        ...why,
      });
    const requested = (action: string, body: Json = {}) =>
      s.request(
        person,
        "POST",
        `${base}/material-requests/${asked.id}/${action}`,
        body,
      );

    expect((await convert()).status).toBe(404);
    await asProjectRole("viewer");
    expect((await convert()).status).toBe(403);
    expect((await requested("cancel")).status).toBe(403);
    expect(
      (await requested("deliver", { fromBinId: store, toBinId: store })).status,
    ).toBe(403);
    expect(await onHand(oldItem)).toBe(1);

    await asProjectRole("converter");
    await ok(await requested("cancel"));
    // Like any adjustment: a note, or a reason where the workspace has them.
    expect((await convert({})).status).toBe(422);
    const [reason] = await db
      .insert(inventoryReasonTable)
      .values({ workspaceId: s.workspaceId, kind: "adjust", name: "Reworked" })
      .returning();
    expect((await convert()).status).toBe(422);
    await ok(await convert({ reasonId: reason?.id }));
    expect(await onHand(newItem)).toBe(1);
  });
});

describe("when serial numbers are given", () => {
  const timing = (s: Scene, as: User, serialTiming: string) =>
    s.request(as, "PATCH", `/production/${s.workspaceId}/settings`, {
      serialTiming,
    });

  it("gives them at release, at the first work or at the receipt", async () => {
    const s = await floorScene({ serial: true, quantity: "2" });
    expect(await unitsOf(s.first.id)).toHaveLength(2);

    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    expect((await timing(s, operator, "start")).status).toBe(403);
    await ok(await timing(s, s.owner, "start"));
    const atStart = await s.order();
    expect(await unitsOf(atStart.id)).toHaveLength(0);
    await ok(await s.act(s.owner, atStart.cut, "start"));
    expect(await unitsOf(atStart.id)).toHaveLength(2);

    await ok(await timing(s, s.owner, "finish"));
    const atFinish = await s.order();
    await ok(await s.act(s.owner, atFinish.cut, "start"));
    expect(await unitsOf(atFinish.id)).toHaveLength(0);
    await db
      .update(workOrderTable)
      .set({ completedQuantity: "2" })
      .where(eq(workOrderTable.id, atFinish.id));
    await ok(
      await s.request(
        s.owner,
        "POST",
        `${s.orders}/${atFinish.id}/output/receive`,
        {},
      ),
    );
    expect(await unitsOf(atFinish.id)).toHaveLength(2);
  });
});

describe("the expiry of what an order makes", () => {
  it("counts from the make date and never outlives a component", async () => {
    const s = await floorScene();
    await turnOn(s, "inventory", "lots");
    await track(s.itemId, "batch");
    await track(s.materialId, "batch");
    await db.insert(itemLotSettingsTable).values({
      itemId: s.itemId,
      workspaceId: s.workspaceId,
      shelfLifeMode: "fixed",
      shelfLifeDays: 365,
      expiryFromComponents: true,
    });
    const store = await bin(s, "STORE");
    const day = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const soon = day(40);
    await stock(s, s.materialId, store, "100", [
      { number: "HEAT-1", quantity: "100", expiresOn: soon },
    ]);
    const [heat] = await db
      .select()
      .from(lotTable)
      .where(eq(lotTable.itemId, s.materialId));
    const expiryOf = async (orderId: string) => {
      const [unit] = await unitsOf(orderId);
      const [lot] = await db
        .select()
        .from(lotTable)
        .where(eq(lotTable.id, unit?.lotId ?? ""));
      return lot?.expiresOn ?? null;
    };
    const make = async (issue: boolean) => {
      const order = await s.order();
      const [material] = await db
        .select()
        .from(workOrderMaterialTable)
        .where(eq(workOrderMaterialTable.workOrderId, order.id));
      if (issue) {
        await ok(
          await s.request(
            s.owner,
            "POST",
            `${s.orders}/${order.id}/materials/issue`,
            {
              lines: [
                {
                  materialId: material?.id,
                  quantity: "5",
                  lots: [{ lotId: heat?.id, quantity: "5" }],
                },
              ],
              acknowledgedWarnings: ["near_expiry", "lot_near_expiry"],
            },
          ),
        );
      }
      await db
        .update(workOrderTable)
        .set({ completedQuantity: "10" })
        .where(eq(workOrderTable.id, order.id));
      await ok(
        await s.request(
          s.owner,
          "POST",
          `${s.orders}/${order.id}/output/receive`,
          { acknowledgedWarnings: ["tracked_material_missing"] },
        ),
      );
      return expiryOf(order.id);
    };
    // Made with steel that expires in 40 days: no later than that.
    expect(await make(true)).toBe(soon);
    // Nothing issued: the shelf life alone, from the make date.
    const own = (await make(false)) ?? "";
    expect([day(364), day(365), day(366)]).toContain(own);
  });
});

describe("new instruction versions", () => {
  it("reach work not started, and are offered to work that runs", async () => {
    const s = await floorScene();
    const second = await s.order();
    const base = `/work-instructions/${s.workspaceId}/instructions`;
    const made = await ok(
      await s.request(s.owner, "POST", base, { name: "P Cut safely" }),
    );
    const write = async (versionId: string, title: string) => {
      const path = `${base}/${made.id}/versions/${versionId}`;
      await ok(await s.request(s.owner, "POST", `${path}/steps`, { title }));
      await ok(await s.request(s.owner, "POST", `${path}/publish`, {}));
    };
    const one = made.draft.id as string;
    await write(one, "Wear gloves");
    for (const id of [s.first.cut, second.cut]) {
      await db
        .update(workOrderOperationTable)
        .set({ instructionVersionId: one })
        .where(eq(workOrderOperationTable.id, id));
    }
    await ok(await s.act(s.owner, s.first.cut, "start"));

    const draft = await ok(
      await s.request(s.owner, "POST", `${base}/${made.id}/versions`, {}),
    );
    await write(draft.id, "Wear glasses");
    expect((await operationRow(second.cut)).instructionVersionId).toBe(
      draft.id,
    );
    expect((await operationRow(s.first.cut)).instructionVersionId).toBe(one);

    const operation = `/production/${s.workspaceId}/operations/${s.first.cut}`;
    const extras = await ok(
      await s.request(s.owner, "GET", `${operation}/extras`),
    );
    expect(extras.newerInstruction).toMatchObject({
      name: "P Cut safely",
      currentVersion: 1,
      version: 2,
    });
    const accept = (as: User) =>
      s.request(as, "POST", `${operation}/instruction/accept`, {});
    const operator = await addPerson(s.workspaceId, "P Olga", "operator");
    expect((await accept(operator)).status).toBe(403);
    expect(await ok(await accept(s.owner))).toEqual({ version: 2 });
    expect((await operationRow(s.first.cut)).instructionVersionId).toBe(
      draft.id,
    );
    expect((await accept(s.owner)).status).toBe(409);
    // The old version is kept, not changed.
    const versions = await db
      .select()
      .from(workInstructionVersionTable)
      .innerJoin(
        workInstructionTable,
        eq(workInstructionTable.id, workInstructionVersionTable.instructionId),
      );
    expect(versions).toHaveLength(2);
  });
});
