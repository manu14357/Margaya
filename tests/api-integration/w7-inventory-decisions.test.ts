import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  inventoryBalanceTable,
  inventoryDocumentTable,
  inventoryLocationTable,
  itemCostEntryTable,
  itemCostTable,
  itemTable,
  lotTable,
  registerItemTable,
  siteTable,
  unitTable,
  workOrderMaterialTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { replayAverage } from "../../apps/api/src/item-cost/average";
import { suggestLots } from "../../apps/api/src/lot/service";
import {
  changeWorkOrderStatus,
  createWorkOrder,
  lockWorkOrder,
} from "../../apps/api/src/work-order/service";
import { prepareRelease } from "../../apps/api/src/work-order-material/service";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember } from "./helpers/fixtures";
import { posting, productionScene } from "./helpers/production";
import { purchasingScene } from "./helpers/purchasing";

// Wave 7 decisions on the stock side: the moving average replayed without a
// voided receipt (P3-11), expired lots kept out of available stock (P4-5)
// and undoing one's own material issue for an hour (P4-7).

type User = typeof schema.userTable.$inferSelect;
// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely here
type Json = Record<string, any>;

beforeEach(async () => {
  await resetTestDatabase();
});

async function ok(response: Response): Promise<Json> {
  const text = await response.text();
  expect([200, 201, 204], text).toContain(response.status);
  return text ? (JSON.parse(text) as Json) : {};
}

// --- P3-11 -------------------------------------------------------------------

async function buying() {
  const s = await purchasingScene({
    apps: ["items", "purchasing", "inventory"],
  });
  const { workspaceId } = s;
  const supplierId = await s.supplier("Acme");
  const itemId = await s.item("NUT");
  await db
    .update(itemTable)
    .set({ tracking: "quantity" })
    .where(eq(itemTable.id, itemId));
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const [bin] = await db
    .insert(registerItemTable)
    .values({ workspaceId, kind: "location", name: "A-1", code: "A-1" })
    .returning();
  const binId = bin?.id ?? "";
  await db
    .insert(inventoryLocationTable)
    .values({ registerItemId: binId, workspaceId, siteId });
  const orders = `${s.p}/orders`;
  /** Buys `quantity` at `price` on a new order; answers the receipt's id. */
  const buy = async (quantity: string, price: string) => {
    const { id } = await s.ok(s.owner, "POST", orders, {
      supplierId,
      lines: [{ itemId, quantity, unitPrice: price }],
    });
    const released = await s.request(
      s.owner,
      "POST",
      `${orders}/${id}/release`,
      { acknowledgedWarnings: ["item_draft", "price_missing"] },
    );
    expect(released.json, released.text).toEqual({ outcome: "released" });
    const [line] = (await s.ok(s.owner, "GET", `${orders}/${id}`)).lines;
    const receipt = await s.ok(s.owner, "POST", `${orders}/${id}/receive`, {
      siteId,
      lines: [{ lineId: line.id, quantity, binId }],
    });
    return receipt.documentId as string;
  };
  const docs = `/inventory/${workspaceId}/documents`;
  const voidIt = (documentId: string) =>
    s.request(s.owner, "POST", `${docs}/${documentId}/void`, {
      reason: "Wrong delivery",
    });
  const issue = async (quantity: string) => {
    const draft = await s.ok(s.owner, "POST", docs, {
      kind: "adjustment",
      siteId,
      lines: [
        { itemId, quantity, direction: "out", fromBinId: binId, note: "Used" },
      ],
    });
    await s.ok(s.owner, "POST", `${docs}/${draft.id}/post`, {});
  };
  const cost = async () => {
    const [row] = await db
      .select()
      .from(itemCostTable)
      .where(eq(itemCostTable.itemId, itemId));
    return row ? Number(row.unitCost) : null;
  };
  const onHand = async () =>
    (
      await db
        .select()
        .from(inventoryBalanceTable)
        .where(eq(inventoryBalanceTable.itemId, itemId))
    ).reduce((sum, row) => sum + Number(row.onHand), 0);
  return { ...s, itemId, buy, voidIt, issue, cost, onHand, docs };
}

describe("a voided receipt and the moving average (P3-11)", () => {
  it("replays the average as if the receipt never arrived, after later receipts and issues", async () => {
    const s = await buying();
    const first = await s.buy("10", "5");
    expect(await s.cost()).toBe(5);
    const second = await s.buy("10", "10");
    expect(await s.cost()).toBe(7.5);
    await s.issue("5");
    expect(await s.cost()).toBe(7.5);
    // The first never happened: the second came onto nothing, at 10.
    expect((await s.voidIt(first)).status).toBe(200);
    expect(await s.cost()).toBe(10);
    expect(await s.onHand()).toBe(5);
    await s.buy("5", "4");
    expect(await s.cost()).toBe(7);
    // Neither of the first two: the last came onto nothing, at 4.
    expect((await s.voidIt(second)).status).toBe(200);
    expect(await s.cost()).toBe(4);
    expect(await s.onHand()).toBe(0);
    // Voiding twice changes nothing more.
    expect((await s.voidIt(second)).status).toBe(409);
    expect(await s.cost()).toBe(4);
  });

  it("clears the cost when the only receipt is voided", async () => {
    const s = await buying();
    const only = await s.buy("3", "9");
    expect(await s.cost()).toBe(9);
    expect((await s.voidIt(only)).status).toBe(200);
    expect(await s.cost()).toBeNull();
  });

  it("takes a corrected part out the same way", async () => {
    const s = await buying();
    await s.buy("10", "2");
    const dear = await s.buy("10", "8");
    expect(await s.cost()).toBe(5);
    const document = await s.ok(s.owner, "GET", `${s.docs}/${dear}`);
    await s.ok(
      s.owner,
      "POST",
      `${s.docs}/${dear}/lines/${document.lines[0].id}/correct`,
      { quantity: "5", note: "Only five came" },
    );
    // 10 at 2 and 5 at 8.
    expect(await s.cost()).toBe(4);
  });

  it("gives the same cost when two people void at once", async () => {
    const s = await buying();
    const a = await s.buy("5", "2");
    const b = await s.buy("5", "4");
    await s.buy("5", "6");
    expect(await s.cost()).toBe(4);
    const results = await Promise.all([s.voidIt(a), s.voidIt(b)]);
    expect(results.map((res) => res.status)).toEqual([200, 200]);
    // Only the last is left.
    expect(await s.cost()).toBe(6);
    expect(await s.onHand()).toBe(5);
    const kinds = (
      await db
        .select({ kind: itemCostEntryTable.kind })
        .from(itemCostEntryTable)
        .where(eq(itemCostEntryTable.itemId, s.itemId))
    ).map((row) => row.kind);
    expect(kinds.filter((kind) => kind === "takeback")).toHaveLength(2);
  });

  it("leaves a locked cost alone, and still remembers the takeback", async () => {
    const s = await buying();
    const first = await s.buy("10", "5");
    await s.buy("10", "10");
    await s.ok(s.owner, "PUT", `/items/item/${s.itemId}/cost`, {
      unitCost: "8",
      locked: true,
    });
    expect((await s.voidIt(first)).status).toBe(200);
    expect(await s.cost()).toBe(8);
  });
});

describe("replaying the average", () => {
  const receipt = (
    entryNumber: number,
    quantity: string,
    unitCost: string,
    onHandBefore: string,
  ) => ({
    entryNumber,
    kind: "purchase" as const,
    quantity,
    unitCost,
    onHandBefore,
    reversesEntry: null,
  });
  const takeback = (entryNumber: number, of: number, quantity: string) => ({
    entryNumber,
    kind: "takeback" as const,
    quantity,
    unitCost: null,
    onHandBefore: null,
    reversesEntry: of,
  });

  it("gives back the standing cost of an untouched history", () => {
    expect(
      replayAverage([receipt(1, "10", "5", "0"), receipt(2, "10", "10", "10")]),
    ).toBe("7.5");
  });

  it("starts again from a cost a person set, and from nothing after clearing", () => {
    const manual = {
      entryNumber: 2,
      kind: "manual" as const,
      quantity: null,
      unitCost: "3",
      onHandBefore: null,
      reversesEntry: null,
    };
    expect(replayAverage([receipt(1, "10", "5", "0"), manual])).toBe("3");
    expect(
      replayAverage([
        receipt(1, "10", "5", "0"),
        { ...manual, kind: "cleared" as const, unitCost: null },
      ]),
    ).toBeNull();
  });

  it("counts a takeback made before a receipt as already gone", () => {
    // 1: 10 at 5. Taken back (2). 3: 10 at 9, onto nothing.
    expect(
      replayAverage([
        receipt(1, "10", "5", "0"),
        takeback(2, 1, "10"),
        receipt(3, "10", "9", "0"),
      ]),
    ).toBe("9");
  });

  it("takes a part of a receipt back", () => {
    // 10 at 2, then 10 at 8 of which 5 are taken back: 10 at 2, 5 at 8.
    expect(
      replayAverage([
        receipt(1, "10", "2", "0"),
        receipt(2, "10", "8", "10"),
        takeback(3, 2, "5"),
      ]),
    ).toBe("4");
  });
});

// --- P4-5 --------------------------------------------------------------------

async function lotScene() {
  const s = await purchasingScene({ apps: ["items", "inventory", "lots"] });
  const { workspaceId } = s;
  const [each] = await db
    .select()
    .from(unitTable)
    .where(eq(unitTable.workspaceId, workspaceId));
  const [item] = await db
    .insert(itemTable)
    .values({
      workspaceId,
      number: "GLUE",
      kind: "material",
      name: "Glue",
      unitId: each?.id ?? "",
      tracking: "batch",
    })
    .returning();
  const itemId = item?.id ?? "";
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const [bin] = await db
    .insert(registerItemTable)
    .values({ workspaceId, kind: "location", name: "S-1", code: "S-1" })
    .returning();
  const binId = bin?.id ?? "";
  await db
    .insert(inventoryLocationTable)
    .values({ registerItemId: binId, workspaceId, siteId });
  const inv = `/inventory/${workspaceId}`;
  const draft = await s.ok(s.owner, "POST", `${inv}/documents`, {
    kind: "receipt",
    siteId,
    lines: [
      {
        itemId,
        quantity: "8",
        toBinId: binId,
        lots: [
          { number: "FRESH", quantity: "5", expiresOn: "2099-01-01" },
          { number: "OLD", quantity: "3", expiresOn: "2020-01-01" },
        ],
      },
    ],
  });
  await s.ok(s.owner, "POST", `${inv}/documents/${draft.id}/post`, {});
  return { ...s, itemId, siteId, binId, inv };
}

describe("expired stock (P4-5)", () => {
  it("is on hand, never available, and shown apart as expired", async () => {
    const s = await lotScene();
    const list = await s.ok(s.viewer, "GET", `${s.inv}/stock?view=in_stock`);
    expect(list.items[0]).toMatchObject({
      onHand: "8",
      available: "5",
      expired: "3",
    });
    const one = await s.ok(s.viewer, "GET", `${s.inv}/stock/items/${s.itemId}`);
    expect(one).toMatchObject({ onHand: "8", available: "5", expired: "3" });
    expect(one.sites[0]).toMatchObject({ available: "5", expired: "3" });
    expect(one.sites[0].bins[0]).toMatchObject({
      onHand: "8",
      available: "5",
      expired: "3",
    });
    const options = await s.ok(
      s.viewer,
      "GET",
      `${s.inv}/stock/item-options?ids=${s.itemId}`,
    );
    expect(options.items[0].available).toBe("5");
    // The lot itself: nothing of it is available.
    const [old] = await db
      .select({ id: lotTable.id })
      .from(lotTable)
      .where(eq(lotTable.number, "OLD"));
    const lot = await s.ok(
      s.viewer,
      "GET",
      `/lots/${s.workspaceId}/lots/${old?.id}`,
    );
    expect(lot.available).toBe("0");
    expect(lot.expiry).toBe("expired");
    // Picking and refills choose lots by themselves: never the expired one.
    const suggested = await suggestLots(db, {
      workspaceId: s.workspaceId,
      itemId: s.itemId,
      siteId: s.siteId,
      quantity: "7",
    });
    expect(suggested.map((row) => [row.number, row.quantity])).toEqual([
      ["FRESH", "5"],
    ]);
    // Naming the expired lot is refused: the default policy blocks it.
    const stale = await s.ok(s.owner, "POST", `${s.inv}/documents`, {
      kind: "shipment",
      siteId: s.siteId,
      lines: [
        {
          itemId: s.itemId,
          quantity: "1",
          fromBinId: s.binId,
          lots: [{ lotId: old?.id, quantity: "1" }],
        },
      ],
    });
    const refusedPost = await s.request(
      s.owner,
      "POST",
      `${s.inv}/documents/${stale.id}/post`,
      {},
    );
    expect(refusedPost.status).toBe(422);
    expect(refusedPost.text).toContain("lot_expired");
    // Shipping the fresh lot works and leaves the expired stock apart.
    const out = await s.ok(s.owner, "POST", `${s.inv}/documents`, {
      kind: "shipment",
      siteId: s.siteId,
      lines: [
        {
          itemId: s.itemId,
          quantity: "2",
          fromBinId: s.binId,
          lots: [{ lotId: suggested[0]?.lotId, quantity: "2" }],
        },
      ],
    });
    await s.ok(s.owner, "POST", `${s.inv}/documents/${out.id}/post`, {});
    const after = await s.ok(s.viewer, "GET", `${s.inv}/stock?view=in_stock`);
    expect(after.items[0]).toMatchObject({ available: "3", expired: "3" });
  });
});

// --- P4-7 --------------------------------------------------------------------

async function issuing() {
  const base = await productionScene({ apps: ["inventory"] });
  const { workspaceId, user } = base;
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: Json,
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const docs = `/inventory/${workspaceId}/documents`;
  const receipt = await ok(
    await request(user, "POST", docs, {
      kind: "receipt",
      siteId: base.siteId,
      lines: [{ itemId: base.materialId, quantity: "50", toBinId: null }],
    }),
  );
  await ok(await request(user, "POST", `${docs}/${receipt.id}/post`, {}));
  const created = await posting(workspaceId, user.id, (context) =>
    createWorkOrder(context, {
      workspaceId,
      userId: user.id,
      itemId: base.itemId,
      quantity: "10",
    }),
  );
  await posting(workspaceId, user.id, async (context) => {
    const row = await lockWorkOrder(context, workspaceId, created.id);
    await prepareRelease(context, row, user.id);
    await changeWorkOrderStatus(context, {
      order: row,
      to: "released",
      userId: user.id,
    });
  });
  const [material] = await db
    .select()
    .from(workOrderMaterialTable)
    .where(eq(workOrderMaterialTable.workOrderId, created.id));
  const member = await addWorkspaceMember(workspaceId, "member");
  const other = await addWorkspaceMember(workspaceId, "member");
  const path = (rest: string) =>
    `/production/${workspaceId}/orders/${created.id}/${rest}`;
  const issue = async (as: User, quantity: string) =>
    (
      await ok(
        await request(as, "POST", path("materials/issue"), {
          lines: [{ materialId: material?.id, quantity }],
        }),
      )
    ).documentId as string;
  const undo = (as: User, documentId: string) =>
    request(as, "POST", path(`materials/issues/${documentId}/undo`), {});
  const issued = async () => {
    const [row] = await db
      .select({ issued: workOrderMaterialTable.issuedQuantity })
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.id, material?.id ?? ""));
    return Number(row?.issued);
  };
  const onHand = async () =>
    (
      await db
        .select()
        .from(inventoryBalanceTable)
        .where(eq(inventoryBalanceTable.itemId, base.materialId))
    ).reduce((sum, row) => sum + Number(row.onHand), 0);
  return {
    ...base,
    request,
    docs,
    path,
    member,
    other,
    materialRowId: material?.id ?? "",
    issue,
    undo,
    issued,
    onHand,
  };
}

describe("undoing one's own material issue (P4-7)", () => {
  it("lets the person who issued undo it within the hour, through a normal void", async () => {
    const s = await issuing();
    const documentId = await s.issue(s.member, "4");
    expect(await s.issued()).toBe(4);
    expect(await s.onHand()).toBe(46);
    const mine = await ok(
      await s.request(s.member, "GET", s.path("materials")),
    );
    expect(mine.documents[0].undoUntil).toEqual(expect.any(String));
    const theirs = await ok(
      await s.request(s.other, "GET", s.path("materials")),
    );
    expect(theirs.documents[0].undoUntil).toBeNull();

    // Someone else, the owner included, can't use it; members can't void.
    expect((await s.undo(s.other, documentId)).status).toBe(403);
    expect((await s.undo(s.user, documentId)).status).toBe(403);
    expect(
      (
        await s.request(s.member, "POST", `${s.docs}/${documentId}/void`, {
          reason: "x",
        })
      ).status,
    ).toBe(403);
    expect(await s.issued()).toBe(4);

    // Two presses at once: one undo.
    const both = await Promise.all([
      s.undo(s.member, documentId),
      s.undo(s.member, documentId),
    ]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await s.issued()).toBe(0);
    expect(await s.onHand()).toBe(50);
    const [row] = await db
      .select()
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.id, documentId));
    expect(row).toMatchObject({ status: "voided", voidedBy: s.member.id });
  });

  it("refuses after an hour, a return, and an order of another workspace's id", async () => {
    const s = await issuing();
    const old = await s.issue(s.member, "3");
    await db
      .update(inventoryDocumentTable)
      .set({ postedAt: new Date(Date.now() - 61 * 60 * 1000) })
      .where(eq(inventoryDocumentTable.id, old));
    expect((await s.undo(s.member, old)).status).toBe(403);
    const listed = await ok(
      await s.request(s.member, "GET", s.path("materials")),
    );
    expect(listed.documents[0].undoUntil).toBeNull();
    // Someone who may adjust stock still voids it the normal way.
    await ok(
      await s.request(s.user, "POST", `${s.docs}/${old}/void`, {
        reason: "Wrong order",
      }),
    );
    expect(await s.issued()).toBe(0);

    await s.issue(s.member, "2");
    const back = (
      await ok(
        await s.request(s.member, "POST", s.path("materials/return"), {
          lines: [{ materialId: s.materialRowId, quantity: "1" }],
        }),
      )
    ).documentId as string;
    expect((await s.undo(s.member, back)).status).toBe(403);
    expect(await s.issued()).toBe(1);
    expect((await s.undo(s.member, "no-such-document")).status).toBe(404);
  });
});
