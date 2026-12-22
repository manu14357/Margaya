import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
} from "../../apps/api/src/database/schema";
import { addPerson } from "./helpers/assignees";
import { resetTestDatabase } from "./helpers/database";
import {
  floorScene,
  type Json,
  ok,
  type User,
} from "./helpers/production-floor";

// A work order's changed routing and parts list, saved back to its item as a
// new draft method through the real routes.

beforeEach(async () => {
  await resetTestDatabase();
});

type Scene = Awaited<ReturnType<typeof floorScene>>;

const tools = (s: Scene) => {
  const call = (
    method: string,
    path: string,
    body?: Json,
    as: User = s.owner,
  ) => s.request(as, method, `/production/${s.workspaceId}${path}`, body);
  const get = async (id: string) =>
    ok(await call("GET", `/orders/${id}`, undefined));
  const draft = async () =>
    ok(await call("POST", "/orders", { itemId: s.itemId, quantity: "10" }));
  return { call, get, draft };
};

const methodOf = async (methodId: string) => {
  const [method] = await db
    .select()
    .from(itemMethodTable)
    .where(eq(itemMethodTable.id, methodId));
  const operations = await db
    .select()
    .from(itemMethodOperationTable)
    .where(eq(itemMethodOperationTable.methodId, methodId))
    .orderBy(asc(itemMethodOperationTable.position));
  const lines = await db
    .select()
    .from(itemMethodLineTable)
    .where(eq(itemMethodLineTable.methodId, methodId))
    .orderBy(asc(itemMethodLineTable.position));
  return { method, operations, lines };
};

describe("saving a work order's method to its item", () => {
  it("makes a new draft with the order's changes and leaves the active one", async () => {
    const s = await floorScene();
    const { call, get, draft } = tools(s);
    const order = await draft();
    const before = await get(order.id);
    const [cut, weld, paint] = before.operations as Json[];
    // Weld takes longer, Paint goes, Pack is new.
    await ok(
      await call("PATCH", `/operations/${weld?.id}`, { runMinutes: "4" }),
    );
    expect((await call("DELETE", `/operations/${paint?.id}`)).status).toBe(200);
    const pack = await ok(
      await call("POST", `/orders/${order.id}/operations`, { name: "Pack" }),
    );
    // Steel goes from 2 to 3 a piece; a bolt is new, taken at Pack.
    const materials = await ok(
      await call("GET", `/orders/${order.id}/materials`),
    );
    const steel = (materials.materials ?? materials)[0] as Json;
    await ok(
      await call("PATCH", `/orders/${order.id}/materials/${steel.id}`, {
        quantityPer: "3",
      }),
    );
    const bolt = await s.item("BOLT");
    await ok(
      await call("POST", `/orders/${order.id}/materials`, {
        itemId: bolt,
        quantityPer: "4",
        operationId: pack.id,
      }),
    );

    const saved = await ok(
      await call("POST", `/orders/${order.id}/save-method`, {}),
    );
    expect(saved).toMatchObject({
      version: 2,
      operations: { added: 1, changed: 1, removed: 1 },
      lines: { added: 1, changed: 1, removed: 0 },
    });
    const { method, operations, lines } = await methodOf(saved.methodId);
    expect(method).toMatchObject({ status: "draft", itemId: s.itemId });
    expect(operations.map((row) => [row.name, Number(row.runMinutes)])).toEqual(
      [
        ["Cut", 0],
        ["Weld", 4],
        ["Pack", 0],
      ],
    );
    const packRow = operations.find((row) => row.name === "Pack");
    expect(
      lines.map((row) => [
        row.componentItemId,
        Number(row.quantity),
        row.operationId,
      ]),
    ).toEqual([
      [s.materialId, 3, operations[0]?.id],
      [bolt, 4, packRow?.id],
    ]);
    expect(Number(lines[0]?.scrapPercent)).toBe(10);
    // The active version and the order are as they were.
    const active = await methodOf(s.methodId);
    expect(active.method?.status).toBe("active");
    expect(active.operations.map((row) => row.name)).toEqual([
      "Cut",
      "Weld",
      "Paint",
    ]);
    expect((await get(order.id)).operations).toHaveLength(3);
    expect(cut).toBeTruthy();
    const history = await ok(
      await s.request(
        s.owner,
        "GET",
        `/workspace/${s.workspaceId}/records/work_order/${order.id}/history`,
      ),
    );
    expect(
      ((history.events ?? history.items) as Json[]).map((one) => one.action),
    ).toContain("method_saved_to_item");
  });

  it("asks for the right to change methods", async () => {
    const s = await floorScene();
    const { call, draft } = tools(s);
    const order = await draft();
    const member = await addPerson(s.workspaceId, "Mo", "member");
    const viewer = await addPerson(s.workspaceId, "Vic", "viewer");
    expect(
      (await call("POST", `/orders/${order.id}/save-method`, {}, viewer))
        .status,
    ).toBe(403);
    // Members change methods in the built-in roles; nothing changed: a copy.
    const copy = await ok(
      await call("POST", `/orders/${order.id}/save-method`, {}, member),
    );
    expect(copy).toMatchObject({
      version: 2,
      operations: { added: 0, changed: 0, removed: 0 },
      lines: { added: 0, changed: 0, removed: 0 },
    });
    expect((await call("POST", "/orders/nope/save-method", {})).status).toBe(
      404,
    );
  });
});
