import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryBalanceTable,
  inventoryLocationTable,
  itemTable,
  registerItemTable,
  siteTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { broadcastToUser } from "../../apps/api/src/ws";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import { type Json, purchasingScene, type User } from "./helpers/purchasing";

// People who count or move stock without stock:read: the Counts tab and the
// Scan page work for them, and nothing else of Inventory opens.

vi.mock("../../apps/api/src/ws", async (original) => ({
  ...(await original<typeof import("../../apps/api/src/ws")>()),
  broadcastToUser: vi.fn(),
}));

beforeEach(async () => {
  await resetTestDatabase();
  vi.mocked(broadcastToUser).mockClear();
});

async function scene() {
  const s = await purchasingScene({ apps: ["items", "inventory"] });
  const { workspaceId } = s;
  const base = `/inventory/${workspaceId}`;
  const person = async (role: string, stock: string[]) => {
    await db.insert(workspaceRoleTable).values({
      workspaceId,
      role,
      permission: JSON.stringify({ workspace: ["read"], stock }),
    });
    return addWorkspaceMember(workspaceId, role);
  };
  const counter = await person("counter", ["count"]);
  const mover = await person("mover", ["move"]);
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const bin = async (code: string) => {
    const [row] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: code, code })
      .returning();
    const id = row?.id ?? "";
    await db
      .insert(inventoryLocationTable)
      .values({ registerItemId: id, workspaceId, siteId });
    return id;
  };
  const itemId = await s.item("BOLT");
  await db
    .update(itemTable)
    .set({ tracking: "quantity" })
    .where(eq(itemTable.id, itemId));
  const a = await bin("A");
  const b = await bin("B");
  await s.ok(s.owner, "POST", `${base}/adjustments`, {
    itemId,
    siteId,
    binId: a,
    quantity: "5",
    mode: "set",
    note: "Checked",
  });
  const onHand = async (binId: string) => {
    const [row] = await db
      .select({ onHand: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(
        and(
          eq(inventoryBalanceTable.itemId, itemId),
          eq(inventoryBalanceTable.binKey, binId),
        ),
      );
    return Number(row?.onHand ?? 0);
  };
  return { ...s, base, siteId, itemId, a, b, counter, mover, onHand };
}
type Scene = Awaited<ReturnType<typeof scene>>;

const statusOf = async (
  s: Scene,
  as: User,
  [method, path, body]: [string, string, Json?],
) => [method, path, (await s.request(as, method, path, body)).status];

describe("people who count or move stock and may not read it", () => {
  it("lets the counter do a count from start to finish of their part", async () => {
    const s = await scene();
    const { id } = await s.ok(s.owner, "POST", `${s.base}/counts`, {
      siteId: s.siteId,
      blind: false,
    });
    const path = `${s.base}/counts/${id}`;
    await s.ok(s.owner, "POST", `${path}/start`);

    const list = await s.ok(s.counter, "GET", `${s.base}/counts`);
    expect(list.counts).toHaveLength(1);
    const sites = await s.request(
      s.counter,
      "GET",
      `/workspace/${s.workspaceId}/sites`,
    );
    expect(sites.text).toContain("Main");
    expect((await s.ok(s.counter, "GET", path)).expectedVisible).toBe(false);
    const { lines } = await s.ok(s.counter, "GET", `${path}/lines`);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ expectedQuantity: null, onHand: null });
    await s.ok(s.counter, "POST", `${path}/entries`, {
      itemId: s.itemId,
      binId: s.a,
      quantity: "4",
    });
    await s.ok(s.counter, "POST", `${path}/confirm`, {});
  });

  it("lets the mover find a place and an item and move stock, without saying how much lies there", async () => {
    const s = await scene();
    const found = await s.ok(s.mover, "GET", `${s.base}/scan?code=BOLT`);
    expect(found.items).toHaveLength(1);
    const place = await s.ok(s.mover, "GET", `${s.base}/scan/bins/${s.a}`);
    expect(place.stock).toEqual([expect.objectContaining({ onHand: null })]);
    const item = await s.ok(s.mover, "GET", `${s.base}/scan/items/${s.itemId}`);
    expect(item.places[0]).toMatchObject({ bin: { id: s.a }, onHand: null });

    const move = (quantity: string) =>
      s.request(s.mover, "POST", `${s.base}/moves`, {
        itemId: s.itemId,
        siteId: s.siteId,
        fromBinId: s.a,
        toBinId: s.b,
        quantity,
      });
    const refused = await move("77");
    expect(refused.status, refused.text).toBe(422);
    // The refusal names the item, never the 5 that are there.
    expect(refused.text).not.toMatch(/\b5(\.0+)?\b/);
    expect(JSON.parse(refused.text).problems).toMatchObject([
      {
        code: "negative_stock",
        message: "BOLT in A: not enough stock there.",
        values: { onHand: null, needed: "77" },
      },
    ]);
    expect((await move("2")).status).toBe(201);
    expect([await s.onHand(s.a), await s.onHand(s.b)]).toEqual([3, 2]);
  });

  it("opens nothing else of Inventory for either", async () => {
    const s = await scene();
    const count = await s.ok(s.owner, "POST", `${s.base}/counts`, {
      siteId: s.siteId,
    });
    const both: [string, string, Json?][] = [
      ["GET", `${s.base}/stock`],
      ["GET", `${s.base}/stock/item-options`],
      ["GET", `${s.base}/stock/bin-options`],
      ["GET", `${s.base}/stock/items/${s.itemId}`],
      ["GET", `${s.base}/stock/movements`],
      ["GET", `${s.base}/stock/movements.csv`],
      ["GET", `${s.base}/locations`],
      ["GET", `${s.base}/locations/${s.a}`],
      ["GET", `${s.base}/locations/${s.a}/stock`],
      ["GET", `${s.base}/kanban`],
      ["GET", `${s.base}/documents`],
      ["GET", `${s.base}/settings`],
      ["GET", `${s.base}/site-settings`],
      ["GET", `${s.base}/reasons`],
      ["GET", `${s.base}/storage-rules`],
      ["POST", `${s.base}/documents`, { kind: "transfer", siteId: s.siteId }],
      ["POST", `${s.base}/adjustments`, {}],
      ["POST", `${s.base}/counts`, { siteId: s.siteId }],
      ["POST", `${s.base}/counts/${count.id}/start`],
      ["POST", `${s.base}/counts/${count.id}/post`, {}],
      ["GET", `/items/workspace/${s.workspaceId}`],
      ["GET", `/items/item/${s.itemId}`],
      [
        "GET",
        `/workspace/${s.workspaceId}/records/inventory_count/${count.id}/history`,
      ],
      ["GET", `/workspace/${s.workspaceId}/records/inventory_count/export`],
    ];
    for (const as of [s.counter, s.mover]) {
      for (const route of both) {
        const [method, path, status] = await statusOf(s, as, route);
        expect([
          as.name,
          method,
          path,
          [403, 404].includes(Number(status)),
        ]).toEqual([as.name, method, path, true]);
      }
    }
    // Each has only their own job.
    for (const [as, route] of [
      [s.counter, ["POST", `${s.base}/moves`, {}]],
      [s.mover, ["GET", `${s.base}/counts`]],
      [s.mover, ["GET", `${s.base}/counts/${count.id}`]],
    ] as [User, [string, string, Json?]][]) {
      expect(await statusOf(s, as, route)).toEqual([route[0], route[1], 403]);
    }
  });

  it("tells them that something changed, but not what", async () => {
    const s = await scene();
    vi.mocked(broadcastToUser).mockClear();
    await s.ok(s.owner, "POST", `${s.base}/adjustments`, {
      itemId: s.itemId,
      siteId: s.siteId,
      binId: s.a,
      quantity: "6",
      mode: "set",
      note: "Checked",
    });
    const hintTo = (userId: string) =>
      vi
        .mocked(broadcastToUser)
        .mock.calls.filter(
          ([to, hint]) =>
            to === userId && (hint as Json).type === "STOCK_CHANGED",
        )
        .map(([, hint]) => hint);
    const bare = { type: "STOCK_CHANGED", workspaceId: s.workspaceId };
    await expect.poll(() => hintTo(s.mover.id).length).toBeGreaterThan(0);
    for (const person of [s.counter, s.mover]) {
      for (const hint of hintTo(person.id)) expect(hint).toEqual(bare);
    }
    expect(hintTo(s.counter.id).length).toBeGreaterThan(0);
    expect(hintTo(s.member.id)).toContainEqual({
      ...bare,
      itemIds: [s.itemId],
      binIds: [s.a],
    });
    expect(hintTo(s.stranger.id)).toEqual([]);
  });
});
