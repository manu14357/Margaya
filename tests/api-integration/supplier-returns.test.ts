import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  inventoryBalanceTable,
  inventoryLocationTable,
  itemTable,
  projectTable,
  purchaseOrderTable,
  registerItemTable,
  siteTable,
  supplierReturnLineTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { publishEvent } from "../../apps/api/src/events";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import { type Json, purchasingScene, type User } from "./helpers/purchasing";

// Supplier returns: received goods go back with a reason, at most what each
// receipt line has left; shipping takes the stock out and a void brings the
// return back to draft.

vi.mock("../../apps/api/src/events", async (original) => {
  const real = await original<typeof import("../../apps/api/src/events")>();
  return { ...real, publishEvent: vi.fn(real.publishEvent) };
});

beforeEach(async () => {
  await resetTestDatabase();
  vi.mocked(publishEvent).mockClear();
});

async function scene({ tracking = "quantity" as "quantity" | "batch" } = {}) {
  const s = await purchasingScene({
    apps: ["items", "purchasing", "inventory", "lots"],
  });
  const { workspaceId, owner } = s;
  const supplierId = await s.supplier("LAcme");
  const itemId = await s.item("L-BOLT");
  await db.update(itemTable).set({ tracking }).where(eq(itemTable.id, itemId));
  const place = async (code: string) => {
    const [site] = await db
      .insert(siteTable)
      .values({ workspaceId, code, name: code })
      .returning();
    const [bin] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: code, code: `${code}-1` })
      .returning();
    await db.insert(inventoryLocationTable).values({
      registerItemId: bin?.id ?? "",
      workspaceId,
      siteId: site?.id ?? "",
    });
    return { siteId: site?.id ?? "", binId: bin?.id ?? "" };
  };
  const { siteId, binId } = await place("MAIN");
  const orders = `${s.p}/orders`;
  /** A released order of 10 with `lots` (or 10 pieces) received. */
  const received = async (lots?: Json[]) => {
    const { id } = await s.ok(owner, "POST", orders, {
      supplierId,
      lines: [{ itemId, quantity: "10", unitPrice: "2" }],
    });
    const released = await s.request(owner, "POST", `${orders}/${id}/release`, {
      acknowledgedWarnings: ["item_draft", "price_missing"],
    });
    expect(released.json, released.text).toEqual({ outcome: "released" });
    const [line] = (await s.ok(owner, "GET", `${orders}/${id}`)).lines;
    await s.ok(owner, "POST", `${orders}/${id}/receive`, {
      siteId,
      lines: [
        { lineId: line.id, quantity: "10", binId, ...(lots ? { lots } : {}) },
      ],
    });
    const { lines } = await s.ok(owner, "GET", `${orders}/${id}/returnable`);
    expect(lines).toHaveLength(1);
    return { orderId: id as string, receipt: lines[0] as Json };
  };
  const returns = `${s.p}/returns`;
  const start = (
    orderId: string | null,
    receiptLineId: string,
    quantity: string,
    as: User = owner,
    extra: Json = {},
  ) =>
    s.request(as, "POST", returns, {
      purchaseOrderId: orderId,
      lines: [{ receiptLineId, quantity, reason: "Bent" }],
      ...extra,
    });
  const act = (id: string, action: string, as: User = owner, body: Json = {}) =>
    s.request(as, "POST", `${returns}/${id}/${action}`, body);
  const onHand = async () => {
    const rows = await db
      .select({ quantity: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.itemId, itemId));
    return rows.reduce((sum, row) => sum + Number(row.quantity), 0);
  };
  return {
    ...s,
    supplierId,
    itemId,
    siteId,
    binId,
    place,
    orders,
    received,
    returns,
    start,
    act,
    onHand,
  };
}

describe("supplier returns", () => {
  it("ships received goods back, and a void makes it a draft again", async () => {
    const s = await scene();
    const { orderId, receipt } = await s.received();
    expect(receipt).toMatchObject({ received: "10", returnable: "10" });

    // Bolts are counted in whole pieces.
    const half = await s.start(orderId, receipt.receiptLineId, "1.5");
    expect([half.status, half.text]).toEqual([
      400,
      "A quantity in EA has at most 0 decimal places",
    ]);
    const made = await s.start(orderId, receipt.receiptLineId, "4");
    expect(made.status, made.text).toBe(201);
    expect(made.json).toMatchObject({
      status: "draft",
      number: "RTS-00001",
      supplierId: s.supplierId,
      siteId: s.siteId,
      purchaseOrderId: orderId,
      lines: [
        { itemId: s.itemId, quantity: "4", reason: "Bent", binId: s.binId },
      ],
    });
    // No price, total or currency leaves in the answer.
    // No price, cost or total; the only amount is a restocking fee.
    expect(made.text).not.toMatch(/price|cost|total/i);
    expect(made.json.restockingFee).toBeNull();

    // A draft holds its quantity.
    const held = await s.ok(
      s.owner,
      "GET",
      `${s.orders}/${orderId}/returnable`,
    );
    expect(held.lines[0].returnable).toBe("6");

    const shipped = await s.act(made.json.id, "ship");
    expect(shipped.status, shipped.text).toBe(200);
    expect(await s.onHand()).toBe(6);
    const after = await s.ok(s.owner, "GET", `${s.returns}/${made.json.id}`);
    expect(after).toMatchObject({
      status: "shipped",
      document: { id: shipped.json.documentId, status: "posted" },
    });
    expect((await s.act(made.json.id, "ship")).status).toBe(409);
    expect((await s.act(made.json.id, "cancel")).status).toBe(409);

    const voided = await s.request(
      s.owner,
      "POST",
      `/inventory/${s.workspaceId}/documents/${shipped.json.documentId}/void`,
      { reason: "L wrong box" },
    );
    expect(voided.status, voided.text).toBeLessThan(300);
    expect(await s.onHand()).toBe(10);
    expect(
      (await s.ok(s.owner, "GET", `${s.returns}/${made.json.id}`)).status,
    ).toBe("draft");
    expect((await s.act(made.json.id, "ship")).status).toBe(200);
    expect(await s.onHand()).toBe(6);

    await settleAuditWrites();
    const audit = await db
      .select({ action: auditLogTable.action })
      .from(auditLogTable)
      .where(eq(auditLogTable.targetId, made.json.id));
    expect(audit.map((row) => row.action).sort()).toEqual([
      "supplier_return.shipped",
      "supplier_return.shipped",
      "supplier_return.unshipped",
    ]);
    // Events say which return, never how many or why.
    const sent = vi
      .mocked(publishEvent)
      .mock.calls.filter(([name]) => name.startsWith("supplier_return."));
    expect(sent.length).toBeGreaterThan(2);
    expect(JSON.stringify(sent)).not.toMatch(/Bent|quantity/);
  });

  it("keeps its supplier, also without an order", async () => {
    const s = await scene();
    await s.received();
    const other = await s.ok(s.owner, "POST", `${s.p}/suppliers`, {
      name: "L Return only",
    });
    const path = `${s.p}/suppliers/${other.id}`;
    expect((await s.ok(s.owner, "GET", path)).canDelete).toBe(true);
    const made = await s.request(s.owner, "POST", s.returns, {
      supplierId: other.id,
      siteId: s.siteId,
      lines: [
        { itemId: s.itemId, quantity: "1", binId: s.binId, reason: "Bent" },
      ],
    });
    expect(made.status, made.text).toBe(201);
    const shipped = await s.act(made.json.id, "ship");
    expect(shipped.status, shipped.text).toBe(200);
    expect((await s.ok(s.owner, "GET", path)).canDelete).toBe(false);
    const refused = await s.request(s.owner, "DELETE", path);
    expect(refused.status, refused.text).toBe(409);
    expect(refused.text).toContain("returns");
    expect(
      (await s.ok(s.owner, "GET", `${s.returns}/${made.json.id}`)).supplierId,
    ).toBe(other.id);
  });

  it("is taken back with Inventory off while Purchasing is on", async () => {
    const s = await scene();
    const { orderId, receipt } = await s.received();
    const made = await s.start(orderId, receipt.receiptLineId, "4");
    const shipped = await s.act(made.json.id, "ship");
    expect(shipped.status, shipped.text).toBe(200);
    const turn = (appKey: string, enabled: boolean) =>
      db
        .update(workspaceAppTable)
        .set({ enabled })
        .where(
          and(
            eq(workspaceAppTable.workspaceId, s.workspaceId),
            eq(workspaceAppTable.appKey, appKey),
          ),
        );
    const takeBack = () =>
      s.request(
        s.owner,
        "POST",
        `/inventory/${s.workspaceId}/documents/${shipped.json.documentId}/void`,
        { reason: "L wrong box" },
      );
    await turn("inventory", false);
    await turn("purchasing", false);
    expect((await takeBack()).status).toBe(403);

    await turn("purchasing", true);
    const voided = await takeBack();
    expect(voided.status, voided.text).toBeLessThan(300);
    expect(await s.onHand()).toBe(10);
    expect(
      (await s.ok(s.owner, "GET", `${s.returns}/${made.json.id}`)).status,
    ).toBe("draft");
  });

  it("gives back no more than is left, counting other returns", async () => {
    const s = await scene();
    const { orderId, receipt } = await s.received();
    const line = receipt.receiptLineId;
    expect((await s.start(orderId, line, "11")).status).toBe(422);
    const first = await s.start(orderId, line, "7");
    expect((await s.start(orderId, line, "4")).status).toBe(422);
    const second = await s.start(orderId, line, "3");
    expect(second.status).toBe(201);

    // Cancelled, the first holds nothing; reopened, it no longer fits.
    expect((await s.act(first.json.id, "cancel")).status).toBe(200);
    const third = await s.start(orderId, line, "7");
    expect(third.status).toBe(201);
    expect((await s.act(first.json.id, "reopen")).status).toBe(200);
    expect((await s.act(first.json.id, "ship")).status).toBe(422);

    // Fewer, and it ships. Other lines can't be taken twice in one return.
    const put = (lines: Json[]) =>
      s.request(s.owner, "PUT", `${s.returns}/${second.json.id}/lines`, {
        lines,
      });
    const one = { receiptLineId: line, quantity: "1", reason: "Rust" };
    expect((await put([one, one])).status).toBe(400);
    expect((await put([{ ...one, quantity: "0" }])).status).toBe(400);
    expect((await put([])).status).toBe(200);
    expect((await s.act(second.json.id, "ship")).status).toBe(409);
  });

  it("sends back the lots a second return has left", async () => {
    const s = await scene({ tracking: "batch" });
    const { orderId, receipt } = await s.received([
      { number: "L-A", quantity: "6" },
      { number: "L-B", quantity: "4" },
    ]);
    const first = await s.start(orderId, receipt.receiptLineId, "6");
    const second = await s.start(orderId, receipt.receiptLineId, "4");
    expect(second.status, second.text).toBe(201);
    const rows = await db.select().from(supplierReturnLineTable);
    const lotsOf = (id: string) =>
      rows.find((row) => row.returnId === id)?.lots.map((lot) => lot.lotId);
    expect(lotsOf(first.json.id)).not.toEqual(lotsOf(second.json.id));
    for (const { json } of [first, second]) {
      const shipped = await s.act(json.id, "ship");
      expect(shipped.status, shipped.text).toBe(200);
    }
    expect(await s.onHand()).toBe(0);
  });

  it("keeps to its own order, workspace and site", async () => {
    const s = await scene();
    const a = await s.received();
    const b = await s.received();
    const line = a.receipt.receiptLineId;
    expect((await s.start(b.orderId, line, "1")).status).toBe(404);
    expect(
      (await s.start(null, line, "1", s.owner, { supplierId: s.supplierId }))
        .status,
    ).toBe(404);
    const other = await s.place("FAR");
    const body = (patch: Json) => ({
      purchaseOrderId: a.orderId,
      lines: [{ receiptLineId: line, quantity: "1", reason: "x", ...patch }],
    });
    expect(
      (
        await s.request(
          s.owner,
          "POST",
          s.returns,
          body({ binId: other.binId }),
        )
      ).status,
    ).toBe(400);

    // Another workspace's item, supplier, NCR and return stay out of reach.
    const theirs = await scene();
    const foreign = await theirs.received();
    const post = (patch: Json) =>
      s.request(s.owner, "POST", s.returns, {
        supplierId: s.supplierId,
        siteId: s.siteId,
        lines: [{ itemId: s.itemId, quantity: "1", reason: "x" }],
        ...patch,
      });
    expect((await post({})).status).toBe(201);
    expect((await post({ supplierId: theirs.supplierId })).status).toBe(404);
    expect((await post({ siteId: theirs.siteId })).status).toBe(404);
    expect((await post({ qualityIssueId: "nope" })).status).toBe(404);
    expect((await post({ supplierCarId: "nope" })).status).toBe(404);
    expect(
      (
        await post({
          lines: [{ itemId: theirs.itemId, quantity: "1", reason: "x" }],
        })
      ).status,
    ).toBe(404);
    expect((await post({ purchaseOrderId: foreign.orderId })).status).toBe(404);
    const made = await theirs.start(
      foreign.orderId,
      foreign.receipt.receiptLineId,
      "1",
    );
    expect(
      (await s.request(s.owner, "GET", `${s.returns}/${made.json.id}`)).status,
    ).toBe(404);
    expect((await s.act(made.json.id, "ship")).status).toBe(404);
  });

  it("asks for the purchasing rights, and answers 404 in a hidden project", async () => {
    const s = await scene();
    const { orderId, receipt } = await s.received();
    const line = receipt.receiptLineId;
    expect((await s.start(orderId, line, "1", s.viewer)).status).toBe(403);
    const made = await s.start(orderId, line, "1");
    const path = `${s.returns}/${made.json.id}`;
    for (const action of ["ship", "cancel", "reopen"]) {
      expect((await s.act(made.json.id, action, s.viewer)).status).toBe(403);
    }
    expect(
      (await s.request(s.viewer, "PATCH", path, { notes: "x" })).status,
    ).toBe(403);
    expect((await s.request(s.stranger, "GET", path)).status).toBe(403);
    expect((await s.request(null, "GET", path)).status).toBe(401);

    const outsider = await addWorkspaceMember(s.workspaceId, "member");
    expect((await s.request(outsider, "GET", path)).status).toBe(200);
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    await db
      .update(purchaseOrderTable)
      .set({ projectId: project.id })
      .where(eq(purchaseOrderTable.id, orderId));
    for (const [method, url, body] of [
      ["GET", path, undefined],
      ["PATCH", path, { notes: "x" }],
      ["PUT", `${path}/lines`, { lines: [] }],
      ["POST", `${path}/ship`, {}],
      ["POST", `${path}/cancel`, undefined],
      ["GET", `${s.orders}/${orderId}/returnable`, undefined],
    ] as const) {
      const res = await s.request(outsider, method, url, body);
      expect(res.status, `${method} ${url} ${res.text}`).toBe(404);
    }
    expect((await s.start(orderId, line, "1", outsider)).status).toBe(404);
    expect((await s.ok(outsider, "GET", s.returns)).returns).toEqual([]);
    expect((await s.ok(s.owner, "GET", s.returns)).returns).toHaveLength(1);

    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "purchasing"),
        ),
      );
    expect((await s.request(s.owner, "GET", path)).status).toBe(403);
  });

  it("keeps a restocking fee and orders the goods again once", async () => {
    const s = await scene();
    const { orderId, receipt } = await s.received();
    const made = await s.start(orderId, receipt.receiptLineId, "4");
    const id = made.json.id as string;
    const path = `${s.returns}/${id}`;
    expect((await s.act(id, "replacement")).status).toBe(409);

    await s.ok(s.owner, "PATCH", path, { restockingFee: "12.5" });
    expect((await s.act(id, "ship")).status).toBe(200);
    // The fee still changes once shipped; nothing else does.
    const fee = await s.ok(s.owner, "PATCH", path, { restockingFee: "15" });
    expect(Number(fee.restockingFee)).toBe(15);
    expect(fee.currency).toBe("USD");
    expect(
      (await s.request(s.owner, "PATCH", path, { notes: "x" })).status,
    ).toBe(409);
    // Without price rights the fee is hidden.
    const seen = await s.ok(s.viewer, "GET", path);
    expect(seen.restockingFee).toBeNull();

    expect((await s.act(id, "replacement", s.viewer)).status).toBe(403);
    const ordered = await s.act(id, "replacement");
    expect(ordered.status, ordered.text).toBe(200);
    const order = await s.ok(s.owner, "GET", `${s.orders}/${ordered.json.id}`);
    expect(order).toMatchObject({
      status: "draft",
      supplier: { id: s.supplierId },
      shipToSite: { id: s.siteId },
    });
    expect(order.lines).toHaveLength(1);
    expect(Number(order.lines[0].quantity)).toBe(4);
    expect(Number(order.lines[0].unitPrice)).toBe(2);
    expect(await s.ok(s.owner, "GET", path)).toMatchObject({
      replacementOrder: { id: ordered.json.id, number: ordered.json.number },
    });
    expect((await s.act(id, "replacement")).status).toBe(409);
  });
});
