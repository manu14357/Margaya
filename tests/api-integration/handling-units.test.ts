import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  inventoryBalanceTable,
  inventoryLocationTable,
  itemTable,
  registerItemTable,
  siteTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { publishEvent } from "../../apps/api/src/events";
import { isValidSscc } from "../../apps/api/src/handling-unit/sscc";
import { resetTestDatabase } from "./helpers/database";
import { type Json, purchasingScene, type User } from "./helpers/purchasing";

// Handling units: stock packed into boxes and pallets that nest, move as one
// transfer and go on shipments.

vi.mock("../../apps/api/src/events", async (original) => {
  const real = await original<typeof import("../../apps/api/src/events")>();
  return { ...real, publishEvent: vi.fn(real.publishEvent) };
});

beforeEach(async () => {
  await resetTestDatabase();
  vi.mocked(publishEvent).mockClear();
});

async function scene() {
  const s = await purchasingScene({ apps: ["items", "inventory"] });
  const { workspaceId, owner } = s;
  const itemId = await s.item("L-PUMP");
  await db
    .update(itemTable)
    .set({ tracking: "quantity" })
    .where(eq(itemTable.id, itemId));
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const bin = async (code: string, at = siteId) => {
    const [row] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: code, code })
      .returning();
    await db
      .insert(inventoryLocationTable)
      .values({ registerItemId: row?.id ?? "", workspaceId, siteId: at });
    return row?.id ?? "";
  };
  const packing = await bin("PACK");
  const dock = await bin("DOCK");
  const i = `/inventory/${workspaceId}`;
  const document = async (kind: string, lines: Json[], post = true) => {
    const made = await s.ok(owner, "POST", `${i}/documents`, {
      kind,
      siteId,
      lines,
    });
    if (post) await s.ok(owner, "POST", `${i}/documents/${made.id}/post`, {});
    return made.id as string;
  };
  await document("receipt", [{ itemId, quantity: "10", toBinId: packing }]);
  const units = `${i}/units`;
  const call = (method: string, path: string, body?: Json, as: User = owner) =>
    s.request(as, method, `${units}${path}`, body);
  const create = async (body: Json = {}) => {
    const made = await call("POST", "", {
      kind: "box",
      siteId,
      binId: packing,
      ...body,
    });
    expect(made.status, made.text).toBe(201);
    return made.json;
  };
  const pack = (id: string, quantity: string, as: User = owner) =>
    call("POST", `/${id}/contents`, { itemId, quantity }, as);
  const get = async (id: string) => {
    const unit = await call("GET", `/${id}`);
    expect(unit.status, unit.text).toBe(200);
    return unit.json;
  };
  const at = async (binId: string) => {
    const rows = await db
      .select({ quantity: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(
        and(
          eq(inventoryBalanceTable.itemId, itemId),
          eq(inventoryBalanceTable.binId, binId),
        ),
      );
    return rows.reduce((sum, row) => sum + Number(row.quantity), 0);
  };
  return {
    ...s,
    itemId,
    siteId,
    bin,
    packing,
    dock,
    i,
    document,
    call,
    create,
    pack,
    get,
    at,
  };
}

describe("handling units", () => {
  it("packs no more than the bin has free, and moves nested units as one", async () => {
    const s = await scene();
    const pallet = await s.create({ kind: "pallet" });
    expect(isValidSscc(pallet.number)).toBe(true);
    const box = await s.create({ parentId: pallet.id });
    expect(box.number).not.toBe(pallet.number);
    expect((await s.pack(box.id, "6")).status).toBe(200);
    expect((await s.pack(pallet.id, "5")).status).toBe(422);
    const packed = await s.pack(pallet.id, "4");
    expect(packed.status, packed.text).toBe(200);
    // Packing is a note about where stock is: nothing moved.
    expect(await s.at(s.packing)).toBe(10);

    // The inner unit moves only with the outer one.
    expect(
      (await s.call("POST", `/${box.id}/move`, { toBinId: s.dock })).status,
    ).toBe(409);
    const moved = await s.call("POST", `/${pallet.id}/move`, {
      toBinId: s.dock,
    });
    expect(moved.status, moved.text).toBe(200);
    expect(await s.at(s.dock)).toBe(10);
    expect(await s.at(s.packing)).toBe(0);
    expect((await s.get(box.id)).binId).toBe(s.dock);

    // The transfer is undone by moving the unit back, not by a void.
    const voided = await s.request(
      s.owner,
      "POST",
      `${s.i}/documents/${moved.json.documentId}/void`,
      { reason: "L back" },
    );
    expect(voided.status, voided.text).toBe(409);
    expect(await s.at(s.dock)).toBe(10);
    expect(
      (await s.call("POST", `/${pallet.id}/move`, { toBinId: s.packing }))
        .status,
    ).toBe(200);
    expect(await s.at(s.packing)).toBe(10);

    await settleAuditWrites();
    const audit = await db
      .select({ action: auditLogTable.action })
      .from(auditLogTable)
      .where(eq(auditLogTable.targetId, pallet.id));
    expect(audit.map((row) => row.action)).toEqual([
      "handling_unit.moved",
      "handling_unit.moved",
    ]);
    const sent = vi
      .mocked(publishEvent)
      .mock.calls.filter(([name]) => name.startsWith("handling_unit."));
    expect(sent.length).toBeGreaterThan(4);
    expect(JSON.stringify(sent)).not.toMatch(/quantity|itemId/);
  });

  it("never nests a unit in itself, deeper than five, or in a closed one", async () => {
    const s = await scene();
    const a = await s.create();
    const b = await s.create({ parentId: a.id });
    const nest = (id: string, parentId: string | null) =>
      s.call("POST", `/${id}/parent`, { parentId });
    expect((await nest(a.id, b.id)).status).toBe(400);
    expect((await nest(a.id, a.id)).status).toBe(400);
    let deepest = b;
    for (let depth = 3; depth <= 5; depth += 1) {
      deepest = await s.create({ parentId: deepest.id });
    }
    const tooDeep = await s.call("POST", "", {
      kind: "box",
      parentId: deepest.id,
    });
    expect(tooDeep.status).toBe(400);

    expect((await nest(b.id, null)).json.parentId).toBeNull();
    const c = await s.create();
    expect(
      (await s.call("POST", `/${c.id}/status`, { status: "closed" })).status,
    ).toBe(200);
    expect((await nest(b.id, c.id)).status).toBe(409);
    expect((await s.pack(c.id, "1")).status).toBe(409);
    expect(
      (await s.call("POST", `/${c.id}/status`, { status: "open" })).status,
    ).toBe(200);
    expect((await nest(b.id, c.id)).status).toBe(200);

    // Deleted, its contents stay in stock and the unit inside comes out.
    expect((await s.pack(c.id, "2")).status).toBe(200);
    expect((await s.call("DELETE", `/${c.id}`)).status).toBe(204);
    expect((await s.get(b.id)).parentId).toBeNull();
    expect(await s.at(s.packing)).toBe(10);
  });

  it("offers only units another one fits in, page by page", async () => {
    const s = await scene();
    const pallet = await s.create({ kind: "pallet" });
    const box = await s.create({ parentId: pallet.id });
    const inner = await s.create({ parentId: box.id });
    const free = [await s.create(), await s.create()];
    await s.create({ binId: s.dock });
    const outer = async (id: string, page = "") => {
      const listed = await s.call("GET", `?outerFor=${id}${page}`);
      expect(listed.status, listed.text).toBe(200);
      return {
        ids: listed.json.units.map((unit: Json) => unit.id).sort(),
        hasMore: listed.json.hasMore,
      };
    };
    const ids = (...units: Json[]) => units.map((unit) => unit.id).sort();
    // Not itself, what is in it, the unit it is in, or one in another bin.
    expect((await outer(pallet.id)).ids).toEqual(ids(...free));
    expect((await outer(box.id)).ids).toEqual(ids(...free));
    expect((await outer(inner.id)).ids).toEqual(ids(pallet, ...free));
    // Every one it offers is taken.
    for (const parentId of [...(await outer(inner.id)).ids, box.id]) {
      const put = await s.call("POST", `/${inner.id}/parent`, { parentId });
      expect(put.status, put.text).toBe(200);
    }
    expect((await outer(box.id, "&limit=1")).hasMore).toBe(true);
    expect((await outer(box.id, "&limit=1&offset=1")).hasMore).toBe(false);
    expect((await s.call("GET", "?outerFor=nope")).status).toBe(404);

    // Closed units for a shipment come in pages too.
    for (const unit of free) {
      const closed = await s.call("POST", `/${unit.id}/status`, {
        status: "closed",
      });
      expect(closed.status, closed.text).toBe(200);
    }
    const ready = async (offset: number) =>
      (
        await s.call(
          "GET",
          `/for-shipment?siteId=${s.siteId}&limit=1&offset=${offset}`,
        )
      ).json;
    const [first, second] = [await ready(0), await ready(1)];
    expect([first.hasMore, second.hasMore]).toEqual([true, false]);
    expect(
      [...first.units, ...second.units].map((unit: Json) => unit.id).sort(),
    ).toEqual(ids(...free));
  });

  it("goes on a shipment once closed, and is shipped while it is posted", async () => {
    const s = await scene();
    const box = await s.create();
    const { json: packed } = await s.pack(box.id, "4");
    const shipment = await s.document(
      "shipment",
      [{ itemId: s.itemId, quantity: "4", binId: s.packing }],
      false,
    );
    const put = (documentId: string | null) =>
      s.call("POST", `/${box.id}/shipment`, { documentId });
    expect((await put(shipment)).status).toBe(409);
    await s.call("POST", `/${box.id}/status`, { status: "closed" });
    const ready = await s.call("GET", `/for-shipment?siteId=${s.siteId}`);
    expect(ready.json.units).toHaveLength(1);
    expect((await put("nope")).status).toBe(404);
    expect((await put(shipment)).json.shipment.id).toBe(shipment);
    expect(
      (await s.call("POST", `/${box.id}/status`, { status: "open" })).status,
    ).toBe(409);
    expect((await s.call("DELETE", `/${box.id}`)).status).toBe(409);
    expect((await put(null)).json.shipment).toBeNull();
    await put(shipment);

    await s.ok(s.owner, "POST", `${s.i}/documents/${shipment}/post`, {});
    expect((await s.get(box.id)).status).toBe("shipped");
    expect((await put(null)).status).toBe(409);
    expect(
      (
        await s.call(
          "POST",
          `/${box.id}/contents/${packed.contents[0].id}/unpack`,
          {},
        )
      ).status,
    ).toBe(409);
    const listed = await s.call("GET", `?documentId=${shipment}&topLevel=true`);
    expect(listed.json.units).toHaveLength(1);

    // What shipped no longer holds stock: the rest can be packed.
    const next = await s.create();
    expect((await s.pack(next.id, "6")).status).toBe(200);

    await s.ok(s.owner, "POST", `${s.i}/documents/${shipment}/void`, {
      reason: "L wrong",
    });
    expect((await s.get(box.id)).status).toBe("closed");
  });

  it("numbers with the company prefix an admin sets", async () => {
    const s = await scene();
    const put = (companyPrefix: string | null, as: User = s.owner) =>
      s.call("PUT", "/settings", { companyPrefix }, as);
    expect((await put("0614141", s.member)).status).toBe(403);
    expect((await put("12")).status).toBe(400);
    expect((await put("0614141")).json.companyPrefix).toBe("0614141");
    const unit = await s.create();
    expect(unit.number.slice(1, 8)).toBe("0614141");
    expect(isValidSscc(unit.number)).toBe(true);
    const numbers = await Promise.all([s.create(), s.create(), s.create()]);
    expect(new Set(numbers.map((row) => row.number)).size).toBe(3);
    expect((await put(null)).json.companyPrefix).toBeNull();
  });

  it("asks for the stock rights and keeps to its workspace", async () => {
    const s = await scene();
    const box = await s.create();
    expect((await s.call("GET", "", undefined, s.viewer)).status).toBe(200);
    expect((await s.pack(box.id, "1", s.viewer)).status).toBe(403);
    for (const [method, path, body] of [
      ["POST", "", { kind: "box", siteId: s.siteId, binId: s.packing }],
      ["PATCH", `/${box.id}`, { note: "x" }],
      ["POST", `/${box.id}/status`, { status: "closed" }],
      ["POST", `/${box.id}/move`, { toBinId: s.dock }],
      ["POST", `/${box.id}/parent`, { parentId: null }],
      ["POST", `/${box.id}/shipment`, { documentId: null }],
      ["DELETE", `/${box.id}`, undefined],
    ] as const) {
      expect(
        (await s.call(method, path, body, s.viewer)).status,
        `${method} ${path}`,
      ).toBe(403);
      expect((await s.call(method, path, body, s.stranger)).status).toBe(403);
    }

    const theirs = await scene();
    const other = await theirs.create();
    const foreign = `/${other.id}`;
    expect((await s.call("GET", foreign)).status).toBe(404);
    expect((await s.call("DELETE", foreign)).status).toBe(404);
    expect((await s.pack(other.id, "1")).status).toBe(404);
    expect(
      (await s.call("POST", `/${box.id}/parent`, { parentId: other.id }))
        .status,
    ).toBe(404);
    expect(
      (await s.call("POST", `/${box.id}/move`, { toBinId: theirs.dock }))
        .status,
    ).toBe(400);
    expect(
      (
        await s.call("POST", `/${box.id}/contents`, {
          itemId: theirs.itemId,
          quantity: "1",
        })
      ).status,
    ).toBe(404);

    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "inventory"),
        ),
      );
    expect((await s.call("GET", "")).status).toBe(403);
  });
});
