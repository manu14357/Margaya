import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { type schema } from "../../apps/api/src/database";
import {
  inventoryBalanceTable,
  inventoryCountLineTable,
  inventoryCountTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  inventoryLocationTable,
  itemMethodLineTable,
  itemTable,
  productionSettingsTable,
  projectTable,
  registerItemTable,
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderTable,
  workOrderUnitTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { utcDateOf } from "../../apps/api/src/utils/calendar-date";
import {
  changeWorkOrderStatus,
  createWorkOrder,
  lockWorkOrder,
} from "../../apps/api/src/work-order/service";
import {
  materialReleaseProblems,
  prepareRelease,
  recalculateRequirements,
  receiveOutput,
} from "../../apps/api/src/work-order-material/service";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createWorkspaceMember } from "./helpers/fixtures";
import { posting, productionScene } from "./helpers/production";

// Material into a work order and finished goods out of it, through the real
// routes: who may, what is refused, what the stock ledger says afterwards,
// and that a void or a correction gives everything back.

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

async function refused(response: Response) {
  const text = await response.text();
  let body: Json = {};
  try {
    body = JSON.parse(text) as Json;
  } catch {
    // A plain message.
  }
  return {
    status: response.status,
    codes: ((body.problems ?? []) as Json[]).map((entry) => entry.code),
    text,
  };
}

async function scene(apps: string[] = ["inventory"]) {
  const base = await productionScene({ apps });
  const { workspaceId, user } = base;
  const { app } = createApp();
  const request = async (
    as: User,
    method: string,
    path: string,
    body?: Json,
    headers: Record<string, string> = {},
  ) => {
    mockAuthenticatedSession(as);
    return app.request(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  const bin = async (code: string) => {
    const [row] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: code, code })
      .returning();
    const id = row?.id ?? "";
    await db
      .insert(inventoryLocationTable)
      .values({ registerItemId: id, workspaceId, siteId: base.siteId });
    return id;
  };
  const documents = `/inventory/${workspaceId}/documents`;
  const stock = async (
    itemId: string,
    binId: string | null,
    quantity: string,
    lots?: Json[],
  ) => {
    const draft = await ok(
      await request(user, "POST", documents, {
        kind: "receipt",
        siteId: base.siteId,
        lines: [{ itemId, quantity, toBinId: binId, lots }],
      }),
    );
    await ok(await request(user, "POST", `${documents}/${draft.id}/post`, {}));
  };
  const releaseOrder = (orderId: string) =>
    posting(workspaceId, user.id, async (context) => {
      const row = await lockWorkOrder(context, workspaceId, orderId);
      await prepareRelease(context, row, user.id);
      await changeWorkOrderStatus(context, {
        order: row,
        to: "released",
        userId: user.id,
      });
    });
  /** An order for `quantity` BRACKETs, released unless said otherwise. */
  const order = async (quantity = "10", release = true) => {
    const created = await posting(workspaceId, user.id, (context) =>
      createWorkOrder(context, {
        workspaceId,
        userId: user.id,
        itemId: base.itemId,
        quantity,
      }),
    );
    if (release) await releaseOrder(created.id);
    const [material] = await db
      .select()
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, created.id));
    return { ...created, materialId: material?.id ?? "" };
  };
  const path = (orderId: string, rest: string) =>
    `/production/${workspaceId}/orders/${orderId}/${rest}`;
  const post = (orderId: string, rest: string, body: Json = {}) =>
    request(user, "POST", path(orderId, rest), body);
  const read = async (orderId: string, rest: string) =>
    ok(await request(user, "GET", path(orderId, rest)));
  /** What lane F's reporting leaves behind. */
  const finish = (orderId: string, quantity: string) =>
    db
      .update(workOrderTable)
      .set({ completedQuantity: quantity })
      .where(eq(workOrderTable.id, orderId));
  const voidDocument = (documentId: string) =>
    request(user, "POST", `${documents}/${documentId}/void`, {
      reason: "typed wrong",
    });
  const document = async (documentId: string) =>
    ok(await request(user, "GET", `${documents}/${documentId}`));
  return {
    ...base,
    request,
    bin,
    documents,
    stock,
    order,
    path,
    post,
    read,
    finish,
    releaseOrder,
    voidDocument,
    document,
  };
}
type Scene = Awaited<ReturnType<typeof scene>>;

const onHand = async (itemId: string, binId?: string) =>
  (
    await db
      .select()
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.itemId, itemId))
  )
    .filter((row) => binId === undefined || row.binId === binId)
    .reduce((sum, row) => sum + Number(row.onHand), 0);

const material = async (id: string) => {
  const [row] = await db
    .select()
    .from(workOrderMaterialTable)
    .where(eq(workOrderMaterialTable.id, id));
  return {
    required: Number(row?.requiredQuantity),
    issued: Number(row?.issuedQuantity),
    binId: row?.binId,
  };
};

const received = async (orderId: string) => {
  const [row] = await db
    .select()
    .from(workOrderTable)
    .where(eq(workOrderTable.id, orderId));
  return Number(row?.receivedQuantity);
};

const setBackflush = (s: Scene) =>
  db
    .update(itemMethodLineTable)
    .set({ consume: "backflush", scrapPercent: "0" })
    .where(eq(itemMethodLineTable.methodId, s.methodId));

const track = (itemId: string, tracking: "batch" | "serial") =>
  db.update(itemTable).set({ tracking }).where(eq(itemTable.id, itemId));

describe("who may move material", () => {
  it("lets members report, viewers only read, and others see nothing", async () => {
    const s = await scene();
    const order = await s.order();
    await s.stock(s.materialId, null, "50");
    const member = await addWorkspaceMember(s.workspaceId, "member");
    const viewer = await addWorkspaceMember(s.workspaceId, "viewer");
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    const { user: stranger } = await createWorkspaceMember({ role: "owner" });
    const issue = { lines: [{ materialId: order.materialId, quantity: "1" }] };

    await ok(await s.request(viewer, "GET", s.path(order.id, "materials")));
    const one = `materials/${order.materialId}`;
    for (const [method, rest, body] of [
      ["POST", "materials/issue", issue],
      ["POST", "materials/return", issue],
      ["GET", "materials/scan?code=STEEL", undefined],
      ["POST", "materials", { itemId: s.materialId, quantityPer: "1" }],
      ["PATCH", one, { quantityPer: "1" }],
      ["DELETE", one, undefined],
      ["POST", "materials/picking-list", {}],
      ["POST", "output/receive", {}],
    ] as const) {
      const path = s.path(order.id, rest);
      const asViewer = await s.request(viewer, method, path, body);
      expect(asViewer.status, `viewer ${method} ${rest}`).toBe(403);
      const asGuest = await s.request(guest, method, path, body);
      expect([403, 404], `guest ${method} ${rest}`).toContain(asGuest.status);
      const asStranger = await s.request(stranger, method, path, body);
      expect(asStranger.status, `stranger ${method} ${rest}`).toBe(404);
    }
    expect((await material(order.materialId)).issued).toBe(0);
    await ok(
      await s.request(
        member,
        "POST",
        s.path(order.id, "materials/issue"),
        issue,
      ),
    );
    expect((await material(order.materialId)).issued).toBe(1);
  });

  it("answers 404 for an order of a project the caller can't see", async () => {
    const s = await scene();
    const order = await s.order();
    const member = await addWorkspaceMember(s.workspaceId, "member");
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, s.project.id));
    for (const rest of ["materials", "output"]) {
      const answer = await s.request(member, "GET", s.path(order.id, rest));
      expect(answer.status).toBe(404);
    }
    // The total counts the hidden order; nothing names it.
    const demand = await ok(
      await s.request(
        member,
        "GET",
        `/production/${s.workspaceId}/demand/${s.materialId}`,
      ),
    );
    expect(demand).toMatchObject({ total: "23", orders: [], more: 1 });
  });

  it("is closed while the Production app is off", async () => {
    const s = await scene();
    const order = await s.order();
    await db
      .delete(workspaceAppTable)
      .where(eq(workspaceAppTable.appKey, "production"));
    const answer = await s.request(
      s.user,
      "GET",
      s.path(order.id, "materials"),
    );
    expect(answer.status).toBe(403);
  });
});

describe("someone who may not see stock", () => {
  /** A role with all of Production and none of Inventory. */
  const planner = async (s: Scene) => {
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "planner",
      permission: JSON.stringify({
        workspace: ["read"],
        project: ["read"],
        task: ["read", "update"],
        work_order: ["read", "update", "release", "report", "complete"],
      }),
    });
    return addWorkspaceMember(s.workspaceId, "planner");
  };
  /** What the problems say, without ids. */
  const said = (problems: Json[]) =>
    JSON.stringify(problems.map(({ message, values }) => [message, values]));
  // 13 in one place, 4 in the other: 17, and what is asked of the first when
  // 20 are needed is 16.
  const STOCK = /\b(13|4|16|17)\b/;
  const stocked = async () => {
    const s = await scene();
    await setBackflush(s);
    await db
      .update(itemTable)
      .set({ revisionStatus: "released" })
      .where(eq(itemTable.id, s.itemId));
    await s.stock(s.materialId, await s.bin("AX"), "13");
    await s.stock(s.materialId, await s.bin("BX"), "4");
    return { s, as: await planner(s) };
  };
  const path = (s: Scene, rest: string) =>
    `/production/${s.workspaceId}/${rest}`;

  it("learns that material is short, not how much there is", async () => {
    const { s, as } = await stocked();
    const order = await s.order("10", false);
    const hidden = {
      code: "material_short",
      values: { item: "STEEL", needed: "20", free: null, available: null },
    };
    const check = `orders/${order.id}/check?action=release`;
    const { problems } = await ok(await s.request(as, "GET", path(s, check)));
    expect(problems).toMatchObject([hidden]);
    expect(said(problems)).not.toMatch(STOCK);

    const bulk = await ok(
      await s.request(as, "POST", path(s, "orders/release"), {
        orderIds: [order.id],
      }),
    );
    expect(bulk.results[0].problems).toMatchObject([hidden]);
    expect(said(bulk.results[0].problems)).not.toMatch(STOCK);

    const release = (body: Json) =>
      s.request(as, "POST", s.path(order.id, "release"), body);
    const warned = await release({});
    expect(warned.status).toBe(409);
    const refusal = (await warned.json()) as Json;
    expect(refusal.problems).toMatchObject([hidden]);
    expect(said(refusal.problems)).not.toMatch(STOCK);

    // Someone who may see stock still gets the number.
    const owner = await s.read(order.id, "check?action=release");
    expect(owner.problems).toMatchObject([
      { values: { free: "17", available: "17" } },
    ]);

    await ok(await release({ acknowledgedWarnings: ["material_short"] }));
    const history = await ok(
      await s.request(
        s.user,
        "GET",
        `/workspace/${s.workspaceId}/records/work_order/${order.id}/history`,
      ),
    );
    const text = JSON.stringify(history);
    expect(text).toContain("material_short");
    expect(text).not.toContain('"17"');
  });

  it("is refused stock that isn't there without the number", async () => {
    const { s, as } = await stocked();
    const order = await s.order("10");
    const problemsOf = async (rest: string, body: Json) => {
      const answer = await s.request(as, "POST", path(s, rest), body);
      const text = await answer.text();
      expect(answer.status, `${rest}: ${text}`).toBe(422);
      const problems = (JSON.parse(text) as Json).problems as Json[];
      expect(
        problems.map(({ code, values }) => [
          code,
          values.onHand,
          values.needed,
        ]),
        rest,
      ).toEqual([["negative_stock", null, null]]);
      expect(said(problems), rest).not.toMatch(STOCK);
    };
    const at = `orders/${order.id}`;
    await problemsOf(`${at}/materials/issue`, {
      lines: [{ materialId: order.materialId, quantity: "20" }],
    });

    const operations = await db
      .select()
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, order.id));
    const last = operations.find(({ name }) => name === "Paint");
    for (const operation of operations) {
      await db
        .update(workOrderOperationTable)
        .set(
          operation === last
            ? { status: "in_progress" }
            : { status: "done", goodQuantity: "10" },
        )
        .where(eq(workOrderOperationTable.id, operation.id));
    }
    await problemsOf(`floor/operations/${last?.id}/finish`, {
      good: "10",
      overrideReason: "checked by hand",
    });

    await db
      .update(workOrderOperationTable)
      .set({ status: "done" })
      .where(eq(workOrderOperationTable.workOrderId, order.id));
    await s.finish(order.id, "10");
    await problemsOf(`${at}/output/receive`, {});
    await problemsOf(`${at}/complete`, {});
    expect(await onHand(s.materialId)).toBe(17);

    const owner = await s.post(order.id, "output/receive");
    expect(((await owner.json()) as Json).problems).toMatchObject([
      { values: { onHand: "13", needed: "16" } },
    ]);
  });
});

describe("issue and return", () => {
  const issue = (
    s: Scene,
    order: { id: string; materialId: string },
    quantity: string,
    more: Json = {},
  ) =>
    s.post(order.id, "materials/issue", {
      lines: [{ materialId: order.materialId, quantity }],
      ...more,
    });
  const giveBack = (
    s: Scene,
    order: { id: string; materialId: string },
    quantity: string,
  ) =>
    s.post(order.id, "materials/return", {
      lines: [{ materialId: order.materialId, quantity }],
    });

  it("moves stock out and back, and refuses more than was issued", async () => {
    const s = await scene();
    const a = await s.bin("A1");
    const order = await s.order();
    await s.stock(s.materialId, a, "30");
    await ok(await issue(s, order, "23"));
    expect(await onHand(s.materialId, a)).toBe(7);

    expect(await refused(await giveBack(s, order, "24"))).toMatchObject({
      status: 422,
      codes: ["return_above_issued"],
    });
    await ok(await giveBack(s, order, "3"));
    // Back where it came from, though nobody said where.
    expect(await onHand(s.materialId, a)).toBe(10);
    expect((await material(order.materialId)).issued).toBe(20);
    const view = await s.read(order.id, "materials");
    expect(view.materials[0]).toMatchObject({
      required: "23",
      issued: "20",
      remaining: "3",
    });
    expect(view.documents.map((row: Json) => row.direction)).toEqual([
      "in",
      "out",
    ]);
  });

  it("takes from several places when one is not enough", async () => {
    const s = await scene();
    const a = await s.bin("A1");
    const b = await s.bin("B1");
    const order = await s.order();
    await s.stock(s.materialId, a, "15");
    await s.stock(s.materialId, b, "10");
    await ok(await issue(s, order, "23"));
    expect(await onHand(s.materialId, a)).toBe(0);
    expect(await onHand(s.materialId, b)).toBe(2);
  });

  it("refuses stock that isn't there and more than the order needs", async () => {
    const s = await scene();
    const order = await s.order();
    expect(await refused(await issue(s, order, "1"))).toMatchObject({
      status: 422,
      codes: ["negative_stock"],
    });

    await s.stock(s.materialId, null, "50");
    expect(await refused(await issue(s, order, "24"))).toMatchObject({
      status: 422,
      codes: ["over_issue"],
    });
    await db
      .update(productionSettingsTable)
      .set({ overIssueTolerancePct: "10" });
    expect(await refused(await issue(s, order, "24"))).toMatchObject({
      status: 409,
      codes: ["over_issue"],
    });
    const accept = { acknowledgedWarnings: ["over_issue"] };
    await ok(await issue(s, order, "24", accept));
    expect((await issue(s, order, "5", accept)).status).toBe(422);
    expect(await onHand(s.materialId)).toBe(26);
  });

  it("gives the last pieces to one of two people, and a key counts once", async () => {
    const s = await scene();
    const order = await s.order();
    await s.stock(s.materialId, null, "50");
    const both = await Promise.all([
      issue(s, order, "20"),
      issue(s, order, "20"),
    ]);
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 422]);
    const key = { idempotencyKey: "same-key-0001" };
    const first = await ok(await issue(s, order, "3", key));
    const again = await ok(await issue(s, order, "3", key));
    expect(again.documentId).toBe(first.documentId);
    expect((await material(order.materialId)).issued).toBe(23);
  });

  it("needs a released order, and a material of this order", async () => {
    const s = await scene();
    const draft = await s.order("10", false);
    const other = await s.order();
    expect((await issue(s, draft, "1")).status).toBe(409);
    expect(
      (await issue(s, { ...other, materialId: draft.materialId }, "1")).status,
    ).toBe(404);
  });

  it("gives the quantity back when the issue is voided or corrected", async () => {
    const s = await scene();
    const order = await s.order();
    await s.stock(s.materialId, null, "50");
    const first = await ok(await issue(s, order, "20"));
    const page = await s.document(first.documentId);
    await ok(
      await s.request(
        s.user,
        "POST",
        `${s.documents}/${first.documentId}/lines/${page.lines[0].id}/correct`,
        { quantity: "15", note: "counted again" },
      ),
    );
    expect((await material(order.materialId)).issued).toBe(15);
    expect(await onHand(s.materialId)).toBe(35);
    const back = await ok(await giveBack(s, order, "5"));
    // 5 came back since: the issue can't be undone before the return is.
    expect((await s.voidDocument(first.documentId)).status).toBe(409);
    await ok(await s.voidDocument(back.documentId));
    expect((await material(order.materialId)).issued).toBe(15);
    await ok(await s.voidDocument(first.documentId));
    expect((await material(order.materialId)).issued).toBe(0);
    expect(await onHand(s.materialId)).toBe(50);
  });

  it("keeps the quantities and writes no stock without Inventory", async () => {
    const s = await scene([]);
    await setBackflush(s);
    const order = await s.order();
    await ok(await issue(s, order, "4"));
    await s.finish(order.id, "10");
    await ok(await s.post(order.id, "output/receive"));
    expect((await material(order.materialId)).issued).toBe(20);
    expect(await received(order.id)).toBe(10);
    expect(await db.select().from(inventoryBalanceTable)).toHaveLength(0);
    const documents = await db.select().from(inventoryDocumentTable);
    expect(documents.every((row) => !row.stockPosted)).toBe(true);
  });
});

describe("changing what an order needs", () => {
  it("works the requirement out again and refuses removing issued material", async () => {
    const s = await scene();
    const order = await s.order();
    const bolt = await s.item("BOLT");
    const added = await ok(
      await s.post(order.id, "materials", { itemId: bolt, quantityPer: "4" }),
    );
    expect((await material(added.id)).required).toBe(40);
    const one = s.path(order.id, `materials/${added.id}`);
    await ok(
      await s.request(s.user, "PATCH", one, {
        quantityPer: "5",
        scrapPercent: "50",
        consume: "backflush",
      }),
    );
    expect((await material(added.id)).required).toBe(100);
    await posting(s.workspaceId, s.user.id, async (context) => {
      const row = await lockWorkOrder(context, s.workspaceId, order.id);
      await recalculateRequirements(context, { ...row, quantity: "20" });
    });
    expect((await material(added.id)).required).toBe(200);

    await s.stock(bolt, null, "10");
    await ok(
      await s.post(order.id, "materials/issue", {
        lines: [{ materialId: added.id, quantity: "1" }],
      }),
    );
    expect((await s.request(s.user, "DELETE", one)).status).toBe(409);
    // The item it makes, and an item of another workspace, are no material.
    const elsewhere = await productionScene();
    for (const itemId of [s.itemId, elsewhere.materialId]) {
      const answer = await s.post(order.id, "materials", {
        itemId,
        quantityPer: "1",
      });
      expect(answer.status).toBe(400);
    }
  });

  it("warns about material that is short, counting other orders", async () => {
    const s = await scene();
    await s.stock(s.materialId, null, "30");
    const problems = (orderId: string) =>
      posting(s.workspaceId, s.user.id, async (context) =>
        materialReleaseProblems(
          context.tx,
          await lockWorkOrder(context, s.workspaceId, orderId),
        ),
      );
    const first = await s.order("10", false);
    expect(await problems(first.id)).toEqual([]);
    await s.releaseOrder(first.id);
    const second = await s.order("10", false);
    expect(await problems(second.id)).toMatchObject([
      {
        code: "material_short",
        severity: "warn",
        values: { needed: "23", free: "7" },
      },
    ]);
    const demand = await ok(
      await s.request(
        s.user,
        "GET",
        `/production/${s.workspaceId}/demand?itemIds=${s.materialId},${s.itemId}`,
      ),
    );
    expect(demand).toEqual([
      { itemId: s.materialId, siteId: s.siteId, quantity: "23" },
    ]);
  });
});

describe("finished goods", () => {
  it("takes automatic material for scrapped pieces too, once, and keeps it on a void", async () => {
    const s = await scene();
    await setBackflush(s);
    const order = await s.order();
    await s.stock(s.materialId, null, "50");
    const floorOf = async (orderId: string) => {
      const [first] = await db
        .select({ id: workOrderOperationTable.id })
        .from(workOrderOperationTable)
        .where(eq(workOrderOperationTable.workOrderId, orderId))
        .orderBy(workOrderOperationTable.position)
        .limit(1);
      return `/production/${s.workspaceId}/floor/operations/${first?.id}`;
    };
    const floor = await floorOf(order.id);
    const scrap = (quantity: string, key: string, at = floor) =>
      s.request(
        s.user,
        "POST",
        `${at}/reports`,
        { kind: "scrap", quantity, note: "Bent" },
        { "Idempotency-Key": key },
      );
    const report = await ok(await scrap("2", "b-scrap-key-1"));
    // Two pieces of two each: four left the shelf for the scrap.
    expect((await material(order.materialId)).issued).toBe(4);
    expect(await onHand(s.materialId)).toBe(46);
    // A replay of the same report (offline, twice) takes nothing more.
    await ok(await scrap("2", "b-scrap-key-1"));
    expect((await material(order.materialId)).issued).toBe(4);

    // Six good pieces: their material, and nothing again for the scrap.
    await s.finish(order.id, "6");
    const receipt = await ok(await s.post(order.id, "output/receive"));
    expect((await material(order.materialId)).issued).toBe(16);
    expect(await onHand(s.materialId)).toBe(34);
    // Voiding the receipt gives back what the good pieces took, never what
    // the scrapped ones used.
    await ok(await s.voidDocument(receipt.documentId));
    expect((await material(order.materialId)).issued).toBe(4);
    expect(await onHand(s.materialId)).toBe(46);

    // Taking the scrap report back leaves the material on the order: the
    // piece goes on and its good receipt takes nothing more for it.
    await ok(
      await s.request(
        s.user,
        "POST",
        `${floor}/reports/${report.ids[0]}/reverse`,
        {},
      ),
    );
    expect((await material(order.materialId)).issued).toBe(4);

    // Off: only the good pieces received take material (a new order).
    const other = await s.order();
    await db
      .insert(productionSettingsTable)
      .values({ workspaceId: s.workspaceId, backflushScrap: false })
      .onConflictDoUpdate({
        target: productionSettingsTable.workspaceId,
        set: { backflushScrap: false },
      });
    await ok(await scrap("3", "b-scrap-key-2", await floorOf(other.id)));
    expect((await material(other.materialId)).issued).toBe(0);
    await s.finish(other.id, "6");
    await ok(await s.post(other.id, "output/receive"));
    expect((await material(other.materialId)).issued).toBe(12);
    expect(await onHand(s.materialId)).toBe(34);
  });

  it("takes material of a later operation only for pieces that got there", async () => {
    const s = await scene();
    await setBackflush(s);
    const order = await s.order();
    await s.stock(s.materialId, null, "50");
    const [cut, , paint] = await db
      .select({ id: workOrderOperationTable.id })
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, order.id))
      .orderBy(workOrderOperationTable.position);
    // The material goes on at the last operation.
    await db
      .update(workOrderMaterialTable)
      .set({ operationId: paint?.id })
      .where(eq(workOrderMaterialTable.id, order.materialId));
    const scrap = async (operationId: string | undefined, quantity: string) =>
      ok(
        await s.request(
          s.user,
          "POST",
          `/production/${s.workspaceId}/floor/operations/${operationId}/reports`,
          { kind: "scrap", quantity, note: "Bent" },
        ),
      );
    await scrap(cut?.id, "3");
    expect((await material(order.materialId)).issued).toBe(0);
    await db
      .update(workOrderOperationTable)
      .set({ status: "ready" })
      .where(eq(workOrderOperationTable.id, paint?.id ?? ""));
    await scrap(paint?.id, "1");
    expect((await material(order.materialId)).issued).toBe(2);
    await s.finish(order.id, "6");
    const receipt = await ok(await s.post(order.id, "output/receive"));
    expect((await material(order.materialId)).issued).toBe(14);
    expect(await onHand(s.materialId)).toBe(36);
    await ok(await s.voidDocument(receipt.documentId));
    expect((await material(order.materialId)).issued).toBe(2);
  });

  it("takes the parts spoiled at an operation from stock with the rest", async () => {
    const s = await scene();
    await setBackflush(s);
    const order = await s.order();
    await s.stock(s.materialId, null, "50");
    const [cut] = await db
      .select({ id: workOrderOperationTable.id })
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, order.id))
      .orderBy(workOrderOperationTable.position);
    await ok(
      await s.request(
        s.user,
        "POST",
        `/production/${s.workspaceId}/operations/${cut?.id}/part-scrap`,
        { materialId: order.materialId, quantity: "3", note: "Bent" },
      ),
    );
    // Gone from the shelf at once; the order needs three more.
    expect(await material(order.materialId)).toMatchObject({
      issued: 3,
      required: 23,
    });
    await s.finish(order.id, "6");
    const first = await ok(await s.post(order.id, "output/receive"));
    // Six pieces of two each, and the three that were spoiled.
    expect((await material(order.materialId)).issued).toBe(15);
    expect(await onHand(s.materialId)).toBe(35);

    // Fewer or more pieces: the parts that were lost stay in the count.
    const change = async (quantity: string) => {
      await ok(
        await s.request(
          s.user,
          "PATCH",
          `/production/${s.workspaceId}/orders/${order.id}`,
          { quantity },
        ),
      );
      return (await material(order.materialId)).required;
    };
    expect(await change("6")).toBe(15);
    expect(await change("8")).toBe(19);

    // The receipt is voided and booked again: what was spoiled stays used.
    await ok(await s.voidDocument(first.documentId));
    expect((await material(order.materialId)).issued).toBe(3);
    expect(await onHand(s.materialId)).toBe(47);
    await ok(await s.post(order.id, "output/receive"));
    expect((await material(order.materialId)).issued).toBe(15);

    // Taken back: it was no loss. The parts are on the order already, so
    // the last two pieces take only what is still missing.
    const extras = await s.read(order.id, "extras");
    await ok(
      await s.post(order.id, `part-scrap/${extras.partScraps[0].id}/reverse`),
    );
    expect((await material(order.materialId)).required).toBe(16);
    await s.finish(order.id, "8");
    await ok(await s.post(order.id, "output/receive"));
    expect((await material(order.materialId)).issued).toBe(16);
    expect(await onHand(s.materialId)).toBe(34);

    // Closing leaves nothing of the material in progress.
    await db
      .update(workOrderOperationTable)
      .set({ status: "done" })
      .where(eq(workOrderOperationTable.workOrderId, order.id));
    await db
      .update(workOrderTable)
      .set({ status: "completed" })
      .where(eq(workOrderTable.id, order.id));
    await ok(await s.post(order.id, "close"));
    const cost = await s.read(order.id, "cost");
    expect(Number(cost.totals.inProgress)).toBe(0);
    expect(cost.materials.map((row: Json) => Number(row.quantity))).toEqual([
      16,
    ]);
  });

  it("posts material and finished goods of earlier work on the day of the work", async () => {
    const s = await scene();
    await setBackflush(s);
    const order = await s.order();
    await s.stock(s.materialId, null, "50");
    const operations = await db
      .select({ id: workOrderOperationTable.id })
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, order.id))
      .orderBy(workOrderOperationTable.position);
    const day = (ago: number) =>
      new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    const enter = async (index: number, ago: number, body: Json) =>
      ok(
        await s.request(
          s.user,
          "POST",
          `/production/${s.workspaceId}/operations/${operations[index]?.id}/earlier-work`,
          {
            userId: s.user.id,
            // Over midnight: the day it began.
            start: `${day(ago)}T22:00:00.000Z`,
            end: `${day(ago - 1)}T06:00:00.000Z`,
            finish: true,
            ...body,
          },
        ),
      );
    const posted = async (itemId: string) =>
      (
        await db
          .select()
          .from(inventoryLedgerTable)
          .where(eq(inventoryLedgerTable.itemId, itemId))
          .orderBy(inventoryLedgerTable.entryNumber)
      ).map((row) => [row.postingDate, Number(row.quantity)]);

    await enter(0, 9, { good: "10", scrap: "1", note: "Bent" });
    expect((await posted(s.materialId)).slice(1)).toEqual([[day(9), -2]]);
    await enter(1, 7, { good: "10" });
    await enter(2, 5, { good: "10" });
    expect((await posted(s.materialId)).slice(1)).toEqual([
      [day(9), -2],
      [day(5), -20],
    ]);
    expect(await posted(s.itemId)).toEqual([[day(5), 10]]);
    expect(await received(order.id)).toBe(10);
  });

  it("moves no stock on the day of earlier work once it was counted", async () => {
    const s = await scene();
    await setBackflush(s);
    const order = await s.order();
    const bin = await s.bin("A-1");
    await s.stock(s.materialId, bin, "50");
    await db
      .update(workOrderMaterialTable)
      .set({ binId: bin })
      .where(eq(workOrderMaterialTable.id, order.materialId));
    const [first] = await db
      .select({ id: workOrderOperationTable.id })
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, order.id))
      .orderBy(workOrderOperationTable.position)
      .limit(1);
    const time = (daysAgo: number, hour: number) => {
      const at = new Date(Date.now() - daysAgo * 86_400_000);
      at.setUTCHours(hour, 0, 0, 0);
      return at;
    };
    const [count] = await db
      .insert(inventoryCountTable)
      .values({
        workspaceId: s.workspaceId,
        number: "CNT-1",
        siteId: s.siteId,
        scope: {} as never,
        status: "posted",
      })
      .returning();
    await db.insert(inventoryCountLineTable).values({
      workspaceId: s.workspaceId,
      countId: count?.id ?? "",
      itemId: s.materialId,
      binId: bin,
      binKey: bin,
      countedQuantity: "50",
      countedAt: time(5, 12),
    });
    const enter = (daysAgo: number, body: Json) =>
      s.request(
        s.user,
        "POST",
        `/production/${s.workspaceId}/operations/${first?.id}/earlier-work`,
        {
          userId: s.user.id,
          start: time(daysAgo, 6).toISOString(),
          end: time(daysAgo, 8).toISOString(),
          ...body,
        },
      );
    const scrap = { scrap: "1", note: "Bent" };
    expect(await refused(await enter(9, scrap))).toMatchObject({
      status: 422,
      codes: ["earlier_work_counted"],
    });
    expect(await onHand(s.materialId)).toBe(50);
    // Good pieces move nothing yet, and after the count all is as before.
    await ok(await enter(9, { good: "1" }));
    await ok(await enter(3, scrap));
    expect(await onHand(s.materialId)).toBe(48);
    // A count that was called off says nothing about the shelf.
    await db
      .update(inventoryCountTable)
      .set({ status: "cancelled" })
      .where(eq(inventoryCountTable.id, count?.id ?? ""));
    await ok(await enter(8, scrap));
    expect(await onHand(s.materialId)).toBe(46);
  });

  it("never refuses a scrap report because the automatic material is short", async () => {
    const s = await scene();
    await setBackflush(s);
    const order = await s.order();
    const [first] = await db
      .select({ id: workOrderOperationTable.id })
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, order.id))
      .orderBy(workOrderOperationTable.position)
      .limit(1);
    const answer = await s.request(
      s.user,
      "POST",
      `/production/${s.workspaceId}/floor/operations/${first?.id}/reports`,
      { kind: "scrap", quantity: "1", note: "Cracked" },
    );
    expect(answer.status, await answer.clone().text()).toBe(200);
    const [row] = await db
      .select({ scrapped: workOrderTable.scrappedQuantity })
      .from(workOrderTable)
      .where(eq(workOrderTable.id, order.id));
    expect(Number(row?.scrapped)).toBe(1);
  });

  it("receives in parts, takes the material with it, and no more than was made", async () => {
    const s = await scene();
    await setBackflush(s);
    const shelf = await s.bin("FG");
    const order = await s.order();
    await s.stock(s.materialId, null, "50");
    await s.finish(order.id, "6");
    const receive = (body?: Json) => s.post(order.id, "output/receive", body);
    expect(await refused(await receive({ quantity: "7" }))).toMatchObject({
      status: 422,
      codes: ["more_than_completed"],
    });
    await ok(await receive({ quantity: "4", binId: shelf }));
    expect(await onHand(s.itemId, shelf)).toBe(4);
    expect(await onHand(s.materialId)).toBe(42);
    const rest = await ok(await receive());
    expect(rest.quantity).toBe("2");
    expect((await material(order.materialId)).issued).toBe(12);
    // Nothing is waiting: nothing happens.
    expect(await ok(await receive())).toEqual({
      documentId: null,
      quantity: "0",
    });

    // Voiding the second receipt returns its pieces and its material.
    await ok(await s.voidDocument(rest.documentId));
    expect(await received(order.id)).toBe(4);
    expect(await onHand(s.itemId)).toBe(4);
    expect((await material(order.materialId)).issued).toBe(8);
    expect(await onHand(s.materialId)).toBe(42);
    await ok(await receive());
    expect(await received(order.id)).toBe(6);
    expect((await material(order.materialId)).issued).toBe(12);
  });

  it("receives nothing when the material to take isn't there", async () => {
    const s = await scene();
    await setBackflush(s);
    const order = await s.order();
    await s.finish(order.id, "10");
    expect(
      await refused(await s.post(order.id, "output/receive")),
    ).toMatchObject({ status: 422, codes: ["negative_stock"] });
    expect(await received(order.id)).toBe(0);
    expect(await onHand(s.itemId)).toBe(0);
  });

  it("never receives the same pieces twice", async () => {
    const s = await scene();
    const order = await s.order();
    await s.finish(order.id, "10");
    const receive = () =>
      s.post(order.id, "output/receive", { quantity: "10" });
    const answers = await Promise.all([receive(), receive()]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 422]);
    expect(await onHand(s.itemId)).toBe(10);
  });

  it("refuses a void once the order is closed", async () => {
    const s = await scene();
    const order = await s.order();
    await s.finish(order.id, "10");
    const receipt = await ok(await s.post(order.id, "output/receive"));
    const page = await s.document(receipt.documentId);
    expect(page.source).toMatchObject({ number: order.number });
    await db.update(workOrderTable).set({ status: "closed" });
    const refusal = await refused(await s.voidDocument(receipt.documentId));
    expect(refusal.status).toBe(409);
    expect(refusal.text).toContain("closed or cancelled");
    expect(refusal.text).not.toContain(order.number);
    expect(await onHand(s.itemId)).toBe(10);
  });

  it("asks before closing with less material issued than the pieces used", async () => {
    const s = await scene();
    const order = await s.order();
    await s.stock(s.materialId, null, "50");
    await s.finish(order.id, "10");
    await ok(await s.post(order.id, "output/receive"));
    await db.update(workOrderTable).set({ status: "completed" });
    expect(await refused(await s.post(order.id, "close"))).toMatchObject({
      status: 409,
      codes: ["material_not_issued"],
    });
    // Two a piece, the expected loss left out.
    await db.update(workOrderTable).set({ status: "in_progress" });
    const lines = [{ materialId: order.materialId, quantity: "20" }];
    await ok(await s.post(order.id, "materials/issue", { lines }));
    await db.update(workOrderTable).set({ status: "completed" });
    await ok(await s.post(order.id, "close"));
  });

  it("works when the last operation is done and calls it", async () => {
    const s = await scene();
    const order = await s.order();
    await db
      .update(workOrderOperationTable)
      .set({ status: "done" })
      .where(eq(workOrderOperationTable.workOrderId, order.id));
    await s.finish(order.id, "8");
    const result = await posting(s.workspaceId, s.user.id, async (context) =>
      receiveOutput(context, {
        order: await lockWorkOrder(context, s.workspaceId, order.id),
        userId: s.user.id,
        postingDate: utcDateOf(new Date()),
      }),
    );
    expect(result.quantity).toBe("8");
    expect(await received(order.id)).toBe(8);
  });
});

describe("batch and serial items", () => {
  it("makes a serial number per piece at release and receives them in turn", async () => {
    const s = await scene(["inventory", "lots"]);
    await track(s.itemId, "serial");
    const order = await s.order("3");
    const units = () =>
      db
        .select()
        .from(workOrderUnitTable)
        .where(eq(workOrderUnitTable.workOrderId, order.id))
        .orderBy(workOrderUnitTable.position);
    const made = await units();
    expect(made.map((unit) => unit.status)).toEqual([
      "planned",
      "planned",
      "planned",
    ]);
    await s.finish(order.id, "3");
    await db
      .update(workOrderUnitTable)
      .set({ status: "completed" })
      .where(eq(workOrderUnitTable.id, made[1]?.id ?? ""));
    const receive = async (body: Json) =>
      ok(await s.post(order.id, "output/receive", body));
    const inStock = async () =>
      (await s.read(order.id, "output")).units.map(
        (unit: Json) => unit.received,
      );
    await receive({ quantity: "1" });
    expect(await inStock()).toEqual(["0", "1", "0"]);
    const last = await receive({
      lots: [made[0], made[2]].map((unit) => ({
        lotId: unit?.lotId,
        quantity: "1",
      })),
    });
    expect((await units()).every((unit) => unit.status === "completed")).toBe(
      true,
    );
    await ok(await s.voidDocument(last.documentId));
    expect(await inStock()).toEqual(["0", "1", "0"]);
    await receive({});
    expect(await onHand(s.itemId)).toBe(3);
  });

  it("issues named lots only, returns only those, and asks for missing ones", async () => {
    const s = await scene(["inventory", "lots"]);
    await track(s.materialId, "batch");
    const a = await s.bin("A1");
    const b = await s.bin("B1");
    const order = await s.order();
    await s.stock(s.materialId, a, "15", [
      { number: "HEAT-1", quantity: "15" },
    ]);
    await s.stock(s.materialId, b, "30", [
      { number: "HEAT-2", quantity: "30" },
    ]);
    const scan = async (code: string) =>
      (await s.read(order.id, `materials/scan?code=${code}`)).matches as Json[];
    const [heat1] = await scan("heat-1");
    const [heat2] = await scan("HEAT-2");
    expect(heat1).toMatchObject({
      materialId: order.materialId,
      lot: { number: "HEAT-1" },
      bin: { code: "A1" },
      // What is needed, not the 15 that lie there.
      quantity: "23",
      needsLot: false,
    });
    expect(await scan("STEEL")).toMatchObject([{ lot: null, needsLot: true }]);
    expect(await scan("nothing")).toEqual([]);

    const issue = (body: Json) =>
      s.post(order.id, "materials/issue", {
        lines: [{ materialId: order.materialId, ...body }],
      });
    expect((await issue({ quantity: "5" })).status).toBe(422);
    await ok(
      await issue({
        quantity: "20",
        lots: [
          { lotId: heat1?.lot.id, quantity: "15" },
          { lotId: heat2?.lot.id, quantity: "5" },
        ],
      }),
    );
    expect(await onHand(s.materialId, a)).toBe(0);
    expect(await onHand(s.materialId, b)).toBe(25);

    const giveBack = (quantity: string) =>
      s.post(order.id, "materials/return", {
        lines: [
          {
            materialId: order.materialId,
            quantity,
            lots: [{ lotId: heat2?.lot.id, quantity }],
          },
        ],
      });
    expect(await refused(await giveBack("6"))).toMatchObject({
      status: 422,
      codes: ["lot_not_issued"],
    });
    await ok(await giveBack("2"));
    expect(await onHand(s.materialId, b)).toBe(27);
    const view = await s.read(order.id, "materials");
    expect(view.materials[0].lots).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ number: "HEAT-1", quantity: "15" }),
        expect.objectContaining({ number: "HEAT-2", quantity: "3" }),
      ]),
    );

    // 10 pieces take 23 and 18 are on the order: say so once, then go on.
    await s.finish(order.id, "10");
    const receive = (acknowledgedWarnings?: string[]) =>
      s.post(order.id, "output/receive", { acknowledgedWarnings });
    expect(await refused(await receive())).toMatchObject({
      status: 409,
      codes: ["tracked_material_missing"],
    });
    await ok(await receive(["tracked_material_missing"]));
  });

  it("asks for a scan when the workspace wants one", async () => {
    const s = await scene(["inventory", "lots"]);
    await track(s.materialId, "batch");
    await db.update(productionSettingsTable).set({ requireTrackedScan: true });
    const order = await s.order();
    await s.stock(s.materialId, null, "30", [
      { number: "HEAT-1", quantity: "30" },
    ]);
    const { matches } = await s.read(order.id, "materials/scan?code=HEAT-1");
    const issue = (scanned?: boolean) =>
      s.post(order.id, "materials/issue", {
        lines: [
          {
            materialId: order.materialId,
            quantity: "5",
            lots: [{ lotId: matches[0].lot.id, quantity: "5" }],
            scanned,
          },
        ],
      });
    expect(await refused(await issue())).toMatchObject({
      status: 422,
      codes: ["scan_required"],
    });
    await ok(await issue(true));
  });
});

describe("picking list", () => {
  it("drafts a transfer to the line for what is missing there", async () => {
    const s = await scene();
    const store = await s.bin("STORE");
    const line = await s.bin("LINE");
    const order = await s.order();
    await s.stock(s.materialId, store, "18");
    await s.stock(s.materialId, line, "3");
    const pick = (toBinId?: string) =>
      s.post(order.id, "materials/picking-list", { toBinId });
    // No work center of the order has a place of its own.
    expect((await pick()).status).toBe(422);
    const list = await ok(await pick(line));
    // 23 needed, 3 there, 18 in the store. How much is missing stays unsaid.
    expect(list.short).toEqual([{ item: "STEEL" }]);
    const page = await s.document(list.documentId);
    expect(page).toMatchObject({ kind: "transfer", status: "draft" });
    // Everyone with stock:read sees the document, not everyone the order.
    expect(page.reference ?? null).toBeNull();
    expect(page.lines.map((row: Json) => row.quantity)).toEqual(["18"]);
    expect((await material(order.materialId)).binId).toBe(line);
    // The open list is counted: a second one has nothing to bring.
    expect((await pick(line)).status).toBe(422);
    expect((await material(order.materialId)).issued).toBe(0);
  });
});
