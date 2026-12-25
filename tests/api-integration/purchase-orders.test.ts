import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  auditLogTable,
  exchangeRateTable,
  inventoryBalanceTable,
  inventoryDocumentLineTable,
  inventoryLocationTable,
  itemCostTable,
  itemTable,
  lotTable,
  notificationTable,
  postingKeyTable,
  projectTable,
  purchaseOrderTable,
  purchasingSettingsTable,
  recordEventTable,
  registerItemTable,
  siteTable,
  supplierItemPriceTable,
  supplierItemTable,
  taskApprovalRequestTable,
  unitTable,
  workspaceAppTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import {
  correctLine,
  voidDocument,
} from "../../apps/api/src/inventory-document/post";
import { runOrderWatch } from "../../apps/api/src/purchase-order/jobs";
import decideApproval from "../../apps/api/src/task-approval/controllers/decide-approval";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import { type Json, purchasingScene, type User } from "./helpers/purchasing";
import {
  sentSupplierOrderEmails,
  setSmtpConfiguredForTests,
  setSupplierOrderEmailFails,
} from "./mocks/email";

// Purchase orders end to end through the HTTP API, with stock posted by the
// Inventory app: releasing with approval, changing a released order,
// receiving, voids, and who sees a price.

beforeEach(async () => {
  await resetTestDatabase();
  sentSupplierOrderEmails.length = 0;
  setSmtpConfiguredForTests(true);
  setSupplierOrderEmailFails(false);
});

async function scene({ inventory = true } = {}) {
  const s = await purchasingScene({
    apps: ["items", "purchasing", ...(inventory ? ["inventory"] : [])],
  });
  const { workspaceId } = s;
  const supplierId = await s.supplier("Acme");
  const itemId = await s.item("BOLT");
  await db
    .update(itemTable)
    .set({ tracking: "quantity" })
    .where(eq(itemTable.id, itemId));
  const [box] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "BOX", name: "Box", dimension: "count" })
    .returning();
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
  // Sold in boxes of 12, at 6.00 a box.
  const [supplierItem] = await db
    .insert(supplierItemTable)
    .values({
      workspaceId,
      supplierId,
      itemId,
      purchaseUnitId: box?.id,
      conversionFactor: "12",
      supplierPartNumber: "AC-77",
    })
    .returning();
  await db.insert(supplierItemPriceTable).values({
    workspaceId,
    supplierItemId: supplierItem?.id ?? "",
    minQuantity: "1",
    unitPrice: "6",
    currency: "USD",
    source: "manual",
    validFrom: "2020-01-01",
  });

  const orders = `${s.p}/orders`;
  const draft = async (
    lines: Json[] = [{ itemId, quantity: "10" }],
    body: Json = {},
  ): Promise<string> =>
    (await s.ok(s.owner, "POST", orders, { supplierId, lines, ...body })).id;
  const get = (id: string, as: User = s.owner) =>
    s.ok(as, "GET", `${orders}/${id}`);
  const act = (
    id: string,
    action: string,
    body: Json = {},
    as: User = s.owner,
  ) => s.request(as, "POST", `${orders}/${id}/${action}`, body);
  const release = (id: string) =>
    act(id, "release", {
      acknowledgedWarnings: ["item_draft", "price_missing"],
    });
  const released = async (...args: Parameters<typeof draft>) => {
    const id = await draft(...args);
    const res = await release(id);
    expect(res.json, res.text).toEqual({ outcome: "released" });
    return id;
  };
  const receive = async (id: string, quantity: string, extra: Json = {}) => {
    const [line] = (await get(id)).lines;
    return act(id, "receive", {
      siteId,
      lines: [{ lineId: line.id, quantity, binId }],
      ...extra,
    });
  };
  const onHand = async () => {
    const rows = await db
      .select({ quantity: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(eq(inventoryBalanceTable.itemId, itemId));
    return rows.reduce((sum, row) => sum + Number(row.quantity), 0);
  };
  const takeBack = (documentId: string) =>
    voidDocument({
      workspaceId,
      userId: s.owner.id,
      documentId,
      reason: "Wrong order",
    });
  return {
    ...s,
    supplierId,
    itemId,
    siteId,
    binId,
    orders,
    draft,
    get,
    act,
    release,
    released,
    receive,
    onHand,
    takeBack,
  };
}

/** Approval from 100 USD, by one other owner, on tasks of a project. */
async function withPolicy(s: Awaited<ReturnType<typeof scene>>) {
  const approver = await addWorkspaceMember(s.workspaceId, "owner");
  const { project } = await createProjectFixture({
    workspaceId: s.workspaceId,
  });
  await db.insert(purchasingSettingsTable).values({
    workspaceId: s.workspaceId,
    approvalProjectId: project.id,
  });
  await db.insert(approvalPolicyTable).values({
    workspaceId: s.workspaceId,
    recordType: "purchase_order",
    name: "From 100",
    minAmount: "100",
    currency: "USD",
    approverUserIds: [approver.id],
    approverRoles: [],
    requiredCount: 1,
    createdBy: s.owner.id,
  });
  const decide = async (
    orderId: string,
    decision: "approved" | "rejected" | "changes_requested",
  ) => {
    const [order] = await db
      .select()
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, orderId));
    await decideApproval({
      taskId: order?.approvalTaskId ?? "",
      requestId: order?.approvalRequestId ?? "",
      userId: approver.id,
      decision,
      comment: "Looked at it",
    });
    // The decision reaches the order through an event.
    await expect
      .poll(async () => (await s.get(orderId)).status, { timeout: 20_000 })
      .not.toBe("in_approval");
  };
  return { decide, approver };
}

const historyOf = (orderId: string) =>
  db
    .select({
      action: recordEventTable.action,
      changes: recordEventTable.changes,
    })
    .from(recordEventTable)
    .where(eq(recordEventTable.recordId, orderId));

describe("drafts", () => {
  it("fills a line from the supplier and adds up exactly", async () => {
    const s = await scene();
    const id = await s.draft(
      [
        { itemId: s.itemId, quantity: "3" },
        { description: "Setup", quantity: "0.1", unitPrice: "0.2" },
        {
          description: "Plating",
          quantity: "3",
          unitPrice: "0.335",
          setupPrice: "25",
        },
      ],
      { shippingCost: "12.5", taxAmount: "1.01" },
    );
    const order = await s.get(id);
    expect(order.number).toBe("PO-00001");
    expect(order.lines[0]).toMatchObject({
      unitCode: "BOX",
      conversionFactor: "12",
      supplierPartNumber: "AC-77",
      unitPrice: "6",
      amount: "18",
    });
    // 0.02, and 26.005 rounded once to cents.
    expect(order.lines[1].amount).toBe("0.02");
    expect(order.lines[2].amount).toBe("26.01");
    expect(order).toMatchObject({
      subtotal: "44.03",
      total: "57.54",
      status: "draft",
    });
  });

  it("refuses what makes no sense", async () => {
    const s = await scene();
    const other = await scene();
    const refused: [Json, RegExp][] = [
      [{ itemId: s.itemId, quantity: "0" }, /above zero/],
      [{ itemId: s.itemId, quantity: "1.1234567" }, /6 decimal/],
      [{ quantity: "1" }, /what is being bought/],
      [{ itemId: other.itemId, quantity: "1" }, /not found/],
      [{ itemId: s.itemId, quantity: "0.01" }, /decimal places/],
      [{ description: "x", quantity: "1", unitPrice: "-1" }, /number/],
    ];
    for (const [line, message] of refused) {
      const res = await s.request(s.owner, "POST", s.orders, {
        supplierId: s.supplierId,
        lines: [line],
      });
      expect(res.status, JSON.stringify(line)).toBe(400);
      expect(res.text).toMatch(message);
    }
    const foreign = await s.request(s.owner, "POST", s.orders, {
      supplierId: other.supplierId,
    });
    expect(foreign.status).toBe(404);
    const yen = await s.request(s.owner, "POST", s.orders, {
      supplierId: s.supplierId,
      currency: "JPY",
      shippingCost: "10.5",
    });
    expect(yen.status).toBe(400);
  });

  it("creates once for one key and deletes only drafts", async () => {
    const s = await scene();
    const body = {
      supplierId: s.supplierId,
      lines: [],
      idempotencyKey: "create-order-1",
    };
    const first = await s.ok(s.owner, "POST", s.orders, body);
    const second = await s.ok(s.owner, "POST", s.orders, body);
    expect(second).toEqual(first);
    const remove = (id: string) =>
      s.request(s.owner, "DELETE", `${s.orders}/${id}`);
    expect((await remove(first.id)).status).toBe(204);
    expect((await remove(await s.released())).status).toBe(409);
  });

  it("copies an order without its dates and receipts", async () => {
    const s = await scene();
    const id = await s.released(undefined, { requiredDate: "2030-01-01" });
    await s.receive(id, "4");
    const { json } = await s.act(id, "duplicate");
    const copy = await s.get(json.id);
    expect(copy).toMatchObject({
      status: "draft",
      requiredDate: null,
      total: "60",
      revision: 0,
    });
    expect(copy.lines[0]).toMatchObject({
      quantity: "10",
      receivedQuantity: "0",
    });
  });

  it("edits, sorts and removes lines", async () => {
    const s = await scene();
    const id = await s.draft([
      { itemId: s.itemId, quantity: "1" },
      { description: "Paint", quantity: "2", unitPrice: "5" },
    ]);
    const [first, second] = (await s.get(id)).lines;
    const path = `${s.orders}/${id}/lines`;
    let order = await s.ok(s.owner, "PUT", `${path}/order`, {
      lineIds: [second.id, first.id],
    });
    expect(order.lines[0].description).toBe("Paint");
    order = await s.ok(s.owner, "PATCH", `${path}/${first.id}`, {
      unitId: s.unitId,
      quantity: "24",
      unitPrice: "0.5",
    });
    expect(order.lines[1]).toMatchObject({
      conversionFactor: "1",
      unitCode: "EA",
      amount: "12",
    });
    order = await s.ok(s.owner, "DELETE", `${path}/${second.id}`);
    expect(order).toMatchObject({ total: "12" });
    expect(order.lines).toHaveLength(1);
  });
});

describe("releasing", () => {
  const steel = (unitPrice: string) => [
    { description: "Steel", quantity: "1", unitPrice },
  ];

  it("names every problem, then releases revision 1", async () => {
    const s = await scene();
    const nothing = await s.act(await s.draft([]), "release");
    expect(nothing.status).toBe(422);
    expect(nothing.json.problems[0].code).toBe("no_lines");

    const id = await s.draft([{ description: "Sample", quantity: "1" }]);
    const warned = await s.act(id, "release");
    expect(warned.status).toBe(409);
    expect(warned.json.problems[0]).toMatchObject({ code: "price_missing" });
    expect((await s.release(id)).json).toEqual({ outcome: "released" });
    const order = await s.get(id);
    expect(order).toMatchObject({ status: "released", revision: 1 });
    expect(order.orderDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await s.release(id)).status).toBe(409);
  });

  it("releases once for two people at once", async () => {
    const s = await scene();
    const id = await s.draft(steel("5"));
    const results = await Promise.all([s.release(id), s.release(id)]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect((await s.get(id)).revision).toBe(1);
  });

  it("asks for approval at the limit and releases when approved", async () => {
    const s = await scene();
    const { decide } = await withPolicy(s);
    const id = await s.draft(steel("100"));
    const results = await Promise.all([s.release(id), s.release(id)]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await db.select().from(taskApprovalRequestTable)).toHaveLength(1);
    expect(await s.get(id)).toMatchObject({
      status: "in_approval",
      approval: { status: "pending" },
      revision: 0,
    });
    // Locked while people decide.
    expect((await s.act(id, "lines", { lines: steel("1") })).status).toBe(409);
    await decide(id, "approved");
    expect(await s.get(id)).toMatchObject({
      status: "released",
      revision: 1,
      approvedTotal: "100",
    });
    expect(JSON.stringify(await historyOf(id))).not.toContain('"100"');
  });

  it("goes back to draft when changes are wanted or it is taken back", async () => {
    const s = await scene();
    const { decide } = await withPolicy(s);
    const id = await s.draft(steel("250"));
    await s.release(id);
    await decide(id, "changes_requested");
    expect((await s.get(id)).status).toBe("draft");

    expect((await s.release(id)).status).toBe(200);
    expect((await s.act(id, "withdraw")).json.status).toBe("draft");
    const requests = await db.select().from(taskApprovalRequestTable);
    expect(requests.map((row) => row.status).sort()).toEqual([
      "cancelled",
      "changes_requested",
    ]);
    // One task carries every round.
    expect(new Set(requests.map((row) => row.taskId)).size).toBe(1);
  });

  it("stays a draft when nobody can be asked", async () => {
    const s = await scene();
    await withPolicy(s);
    const id = await s.draft(steel("250"));
    // A viewer can't decide on tasks, so nobody named is able to.
    await db
      .update(approvalPolicyTable)
      .set({ approverUserIds: [s.viewer.id] });
    expect((await s.release(id)).status).toBe(409);
    expect((await s.get(id)).status).toBe("draft");

    await db.update(purchasingSettingsTable).set({ approvalProjectId: null });
    const res = await s.release(id);
    expect(res.status).toBe(422);
    expect(res.json.problems[0].code).toBe("approval_project_missing");
    expect((await s.get(id)).status).toBe("draft");
  });
});

describe("one person who may approve", () => {
  const steel = [{ description: "Steel", quantity: "1", unitPrice: "250" }];

  it("approves alone, on record, only while the policy names nobody else", async () => {
    const s = await scene();
    const { approver } = await withPolicy(s);
    const onlyMe = () =>
      db.update(approvalPolicyTable).set({ approverUserIds: [s.owner.id] });
    const decideMyself = async () => {
      const [request] = await db
        .select()
        .from(taskApprovalRequestTable)
        .where(eq(taskApprovalRequestTable.status, "pending"));
      return s.request(
        s.owner,
        "POST",
        `/task-approval/task/${request?.taskId}/decision`,
        { requestId: request?.id, decision: "approved" },
      );
    };
    await onlyMe();
    const id = await s.draft(steel);
    expect((await s.release(id)).json.outcome).toBe("in_approval");

    // A second person got the right meanwhile: today's rule is back.
    await db
      .update(approvalPolicyTable)
      .set({ approverUserIds: [s.owner.id, approver.id] });
    const refused = await decideMyself();
    expect(refused.status, refused.text).toBe(403);
    expect(refused.text).toContain("Someone else can approve this now");
    expect((await s.get(id)).status).toBe("in_approval");

    // The policy is gone: nobody can say who may approve, so ask again.
    const [policy] = await db.select().from(approvalPolicyTable);
    await db.delete(approvalPolicyTable);
    const gone = await decideMyself();
    expect(gone.status, gone.text).toBe(403);
    expect(gone.text).toContain("was changed or deleted");
    if (!policy) throw new Error("no policy");
    await db.insert(approvalPolicyTable).values(policy);
    await db
      .update(taskApprovalRequestTable)
      .set({ policyId: policy.id })
      .where(eq(taskApprovalRequestTable.status, "pending"));

    await onlyMe();
    const done = await decideMyself();
    expect(done.status, done.text).toBe(200);
    await expect
      .poll(async () => (await s.get(id)).status, { timeout: 20_000 })
      .toBe("released");
    const actions = (await historyOf(id)).map((row) => row.action);
    expect(actions).toContain("self_approved");
    await settleAuditWrites();
    const audit = await db
      .select()
      .from(auditLogTable)
      .where(eq(auditLogTable.action, "approval_policy.self_approved"));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ targetId: id, actorUserId: s.owner.id });
    // Asked next time, with a second person named, it is that person.
    await db
      .update(approvalPolicyTable)
      .set({ approverUserIds: [s.owner.id, approver.id] });
    const next = await s.draft(steel);
    await s.release(next);
    const { approval } = await s.get(next);
    expect(approval.approvers).toHaveLength(1);
  });
});

describe("changing a released order", () => {
  const steel = { description: "Steel", quantity: "10", unitPrice: "15" };

  it("needs approval again only above the approved total", async () => {
    const s = await scene();
    const { decide } = await withPolicy(s);
    const id = await s.draft([steel]);
    await s.release(id);
    await decide(id, "approved");
    const line = `${s.orders}/${id}/lines/${(await s.get(id)).lines[0].id}`;

    expect((await s.act(id, "amend")).status).toBe(400);
    await s.act(id, "amend", { reason: "Fewer" });
    await s.ok(s.owner, "PATCH", line, { quantity: "8" });
    expect((await s.release(id)).json.outcome).toBe("released");
    expect(await s.get(id)).toMatchObject({
      revision: 2,
      total: "120",
      approvedTotal: "150",
    });

    await s.act(id, "amend", { reason: "More" });
    await s.ok(s.owner, "PATCH", line, { quantity: "11" });
    expect((await s.release(id)).json.outcome).toBe("in_approval");
    await decide(id, "rejected");
    // Open again, still with its unfinished change.
    expect(await s.get(id)).toMatchObject({
      status: "released",
      amending: true,
      revision: 2,
    });
    const back = await s.act(id, "discard-change");
    expect(back.json).toMatchObject({ amending: false, total: "120" });
    const { revisions } = await s.ok(
      s.owner,
      "GET",
      `${s.orders}/${id}/revisions`,
    );
    expect(revisions).toHaveLength(2);
    expect(revisions[0]).toMatchObject({
      reason: "Fewer",
      changes: { quantities: [{ line: "Steel", from: "10", to: "8" }] },
    });
  });

  it("holds receipts, keeps the supplier and what arrived", async () => {
    const s = await scene();
    const id = await s.released();
    expect((await s.receive(id, "4")).status).toBe(200);
    const [line] = (await s.get(id)).lines;
    const path = `${s.orders}/${id}/lines/${line.id}`;
    const patch = async (body: Json, to = path) =>
      (await s.request(s.owner, "PATCH", to, body)).status;
    // Not while it isn't open for changes; a promised date is fine.
    expect(await patch({ quantity: "9" })).toBe(409);
    expect(await patch({ promisedDate: "2030-05-01" })).toBe(200);

    await s.act(id, "amend", { reason: "Change" });
    expect((await s.receive(id, "1")).status).toBe(409);
    expect((await s.act(id, "close")).status).toBe(409);
    expect(await patch({ currency: "EUR" }, `${s.orders}/${id}`)).toBe(400);
    expect(await patch({ quantity: "3" })).toBe(409);
    expect(await patch({ unitId: s.unitId })).toBe(409);
    expect((await s.request(s.owner, "DELETE", path)).status).toBe(409);
    expect(await patch({ quantity: "4" })).toBe(200);
    await s.release(id);
    expect((await s.get(id)).status).toBe("received");
  });

  it("brings a removed line back when the change is dropped", async () => {
    const s = await scene();
    const id = await s.released([steel, { ...steel, description: "Brass" }]);
    const before = await s.get(id);
    await s.act(id, "amend", { reason: "Change" });
    const path = `${s.orders}/${id}`;
    await s.ok(s.owner, "DELETE", `${path}/lines/${before.lines[1].id}`);
    await s.ok(s.owner, "POST", `${path}/lines`, {
      lines: [{ description: "Copper", quantity: "1", unitPrice: "1" }],
    });
    await s.ok(s.owner, "PATCH", path, { shippingCost: "9" });
    const { json: after } = await s.act(id, "discard-change");
    const named = (order: Json) =>
      order.lines.map((line: Json) => [line.id, line.description]);
    expect(named(after)).toEqual(named(before));
    expect(after.total).toBe(before.total);
  });
});

describe("receiving", () => {
  it("receives in parts, in the purchase unit, with stock and cost", async () => {
    const s = await scene();
    const id = await s.released();
    const first = await s.receive(id, "4");
    expect(first.status, first.text).toBe(200);
    expect(await s.onHand()).toBe(48);
    let order = await s.get(id);
    expect(order.status).toBe("partially_received");
    expect(order.lines[0]).toMatchObject({
      receivedQuantity: "4",
      outstandingQuantity: "6",
    });
    await s.receive(id, "6");
    order = await s.get(id);
    expect(order.status).toBe("received");
    expect(order.receipts).toHaveLength(2);
    expect(await s.onHand()).toBe(120);
    const [cost] = await db.select().from(itemCostTable);
    // 6.00 a box of 12.
    expect(Number(cost?.unitCost)).toBe(0.5);
  });

  it("averages another price into the item's cost, and out again", async () => {
    const s = await scene();
    const unitCost = async () => {
      const [cost] = await db.select().from(itemCostTable);
      return Number(cost?.unitCost);
    };
    await s.receive(await s.released(), "10");
    expect(await unitCost()).toBe(0.5);
    // 120 on hand at 0.50, then 120 at 1.00 on two lines of one order.
    const dearer = await s.released([
      { itemId: s.itemId, quantity: "5", unitPrice: "9" },
      { itemId: s.itemId, quantity: "5", unitPrice: "15" },
    ]);
    const { lines } = await s.get(dearer);
    const receipt = await s.act(dearer, "receive", {
      siteId: s.siteId,
      lines: lines.map((line: Json) => ({
        lineId: line.id,
        quantity: "5",
        binId: s.binId,
      })),
    });
    expect(receipt.status, receipt.text).toBe(200);
    expect(await unitCost()).toBe(0.75);
    await s.takeBack(receipt.json.documentId);
    expect(await unitCost()).toBe(0.5);
  });

  it("takes a price in another currency at the day's exchange rate, and out again", async () => {
    const s = await scene();
    const unitCost = async () => {
      const [cost] = await db.select().from(itemCostTable);
      return cost ? [Number(cost.unitCost), cost.currency] : null;
    };
    const buy = async (extra: Json = {}) => {
      const id = await s.released(
        [{ itemId: s.itemId, quantity: "10", unitPrice: "6" }],
        { currency: "EUR" },
      );
      const receipt = await s.receive(id, "10", extra);
      expect(receipt.status, receipt.text).toBe(200);
      return receipt.json.documentId as string;
    };
    // No rate yet: the cost is not known, and nothing is made up.
    await buy();
    expect(await unitCost()).toBeNull();
    await db.insert(exchangeRateTable).values([
      {
        workspaceId: s.workspaceId,
        currency: "EUR",
        rate: "1.2",
        validFrom: "2020-01-01",
        createdBy: s.owner.id,
      },
    ]);
    // 6.00 EUR a box of 12 is 0.50 EUR a piece.
    const documentId = await buy();
    expect(await unitCost()).toEqual([0.6, "USD"]);
    await s.takeBack(documentId);
    expect(await unitCost()).toBeNull();
  });

  it("never books more than ordered plus the tolerance", async () => {
    const s = await scene();
    const id = await s.released();
    const over = await s.receive(id, "11");
    expect(over.status).toBe(422);
    expect(over.json.problems[0]).toMatchObject({ code: "over_receipt" });
    expect(await s.onHand()).toBe(0);

    await db.insert(purchasingSettingsTable).values({
      workspaceId: s.workspaceId,
      overReceiptTolerancePct: "10",
    });
    expect((await s.receive(id, "11")).status).toBe(409);
    expect((await s.receive(id, "12")).status).toBe(422);
    const accepted = await s.receive(id, "11", {
      acknowledgedWarnings: ["over_receipt"],
    });
    expect(accepted.status, accepted.text).toBe(200);
    expect(await s.onHand()).toBe(132);
  });

  it("lets people at once book no more than was ordered", async () => {
    const s = await scene();
    const id = await s.released();
    const results = await Promise.all([
      s.receive(id, "6"),
      s.receive(id, "6"),
      s.receive(id, "6"),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 422, 422]);
    const [line] = (await s.get(id)).lines;
    expect(line.receivedQuantity).toBe("6");
    expect(await s.onHand()).toBe(72);
  });

  it("books one receipt for one key", async () => {
    const s = await scene();
    const id = await s.released();
    const extra = { idempotencyKey: "receive-dialog-1" };
    const [one, two] = await Promise.all([
      s.receive(id, "2", extra),
      s.receive(id, "2", extra),
    ]);
    expect(one.json.documentId, one.text).toBeTruthy();
    expect(two.json.documentId).toBe(one.json.documentId);
    expect((await s.get(id)).lines[0].receivedQuantity).toBe("2");
  });

  it("takes a voided receipt off the order, and keeps a closed line", async () => {
    const s = await scene();
    const id = await s.released();
    const { json: first } = await s.receive(id, "4");
    const [line] = (await s.get(id)).lines;
    const shortClose = (shortClosed: boolean) =>
      s.act(id, `lines/${line.id}/short-close`, { shortClosed });
    expect((await shortClose(true)).json).toMatchObject({
      status: "received",
      total: "24",
    });
    // Closed short: nothing more comes in.
    expect((await s.receive(id, "1")).status).toBe(409);

    await s.takeBack(first.documentId);
    const order = await s.get(id);
    expect(order.lines[0].receivedQuantity).toBe("0");
    expect(order.lines[0].shortClosedAt).not.toBeNull();
    expect(order.status).toBe("received");
    expect(await s.onHand()).toBe(0);
    await expect(s.takeBack(first.documentId)).rejects.toThrow();

    expect((await shortClose(false)).json).toMatchObject({
      status: "released",
      total: "60",
    });
  });

  it("follows a corrected receipt line, back to exactly what was typed", async () => {
    const s = await scene();
    const id = await s.released();
    const { json: receipt } = await s.receive(id, "3");
    const [posted] = await db
      .select()
      .from(inventoryDocumentLineTable)
      .where(eq(inventoryDocumentLineTable.documentId, receipt.documentId));
    await correctLine({
      workspaceId: s.workspaceId,
      userId: s.owner.id,
      documentId: receipt.documentId,
      lineId: posted?.id ?? "",
      quantity: "24",
      note: "Counted again",
    });
    const order = await s.get(id);
    expect(order).toMatchObject({ status: "partially_received" });
    expect(order.lines[0].receivedQuantity).toBe("2");
    expect(await s.onHand()).toBe(24);
    await s.takeBack(receipt.documentId);
    expect(await s.get(id)).toMatchObject({ status: "released" });
  });

  it("only counts quantities while Inventory is off", async () => {
    const s = await scene({ inventory: false });
    const id = await s.released();
    const [line] = (await s.get(id)).lines;
    const res = await s.act(id, "receive", {
      siteId: s.siteId,
      lines: [{ lineId: line.id, quantity: "10" }],
    });
    expect(res.status, res.text).toBe(200);
    expect((await s.get(id)).status).toBe("received");
    expect(await s.onHand()).toBe(0);
  });

  it("refuses a site elsewhere, a wrong line and parts of a piece", async () => {
    const s = await scene();
    const other = await scene();
    const id = await s.released();
    const [line] = (await s.get(id)).lines;
    const elsewhere = await s.act(id, "receive", {
      siteId: other.siteId,
      lines: [{ lineId: line.id, quantity: "1" }],
    });
    expect(elsewhere.status).toBeGreaterThanOrEqual(400);
    const wrong = await s.act(id, "receive", {
      siteId: s.siteId,
      lines: [{ lineId: "nope", quantity: "1" }],
    });
    expect(wrong.status).toBe(404);
    expect((await s.receive(id, "0.01")).status).toBe(400);
    expect((await s.receive(id, "-1")).status).toBe(400);
    expect((await s.get(id)).receipts).toHaveLength(0);
  });
});

describe("receiving batches", () => {
  it("names the batches in the item's own unit, and takes them back on a void", async () => {
    const s = await scene();
    await db
      .insert(workspaceAppTable)
      .values({ workspaceId: s.workspaceId, appKey: "lots", enabled: true });
    await db
      .update(itemTable)
      .set({ tracking: "batch" })
      .where(eq(itemTable.id, s.itemId));
    const id = await s.released([{ itemId: s.itemId, quantity: "2" }]);
    const [line] = (await s.get(id)).lines;
    const pieces = line.unitCode === "BOX" ? 24 : 2;
    const arrive = (lots: Json[] | undefined) =>
      s.act(id, "receive", {
        siteId: s.siteId,
        lines: [{ lineId: line.id, quantity: "2", binId: s.binId, lots }],
      });
    const unnamed = await arrive(undefined);
    expect(unnamed.status, unnamed.text).toBeGreaterThanOrEqual(400);
    const short = await arrive([{ number: "B-1", quantity: "1" }]);
    expect(short.status, short.text).toBeGreaterThanOrEqual(400);
    expect(await s.onHand()).toBe(0);

    const receipt = await arrive([
      { number: "B-1", quantity: String(pieces - 1), expiresOn: "2030-01-31" },
      { quantity: "1" },
    ]);
    expect(receipt.status, receipt.text).toBe(200);
    const lots = await db
      .select()
      .from(lotTable)
      .where(eq(lotTable.itemId, s.itemId));
    expect(lots).toHaveLength(2);
    expect(lots.find((lot) => lot.number === "B-1")).toMatchObject({
      expiresOn: "2030-01-31",
      supplierName: "Acme",
    });
    expect(await s.onHand()).toBe(pieces);
    expect((await s.get(id)).lines[0]).toMatchObject({ complete: true });

    await s.takeBack(receipt.json.documentId);
    expect(await s.onHand()).toBe(0);
    expect((await s.get(id)).lines[0]).toMatchObject({ receivedQuantity: "0" });
  });
});

describe("a line closed short", () => {
  const steel = (quantity: string) => ({
    description: "Steel",
    quantity,
    unitPrice: "15",
  });

  it("makes no room above the approved total", async () => {
    const s = await scene();
    const { decide } = await withPolicy(s);
    const id = await s.draft([steel("6"), steel("4")]);
    await s.release(id);
    await decide(id, "approved");
    const [first, second] = (await s.get(id)).lines;
    const shortClose = (shortClosed: boolean) =>
      s.act(id, `lines/${second.id}/short-close`, { shortClosed });
    expect((await shortClose(true)).json.total).toBe("90");
    // Opened again within what was approved.
    expect((await shortClose(false)).json.total).toBe("150");
    await shortClose(true);

    await s.act(id, "amend", { reason: "More" });
    const path = (line: Json) => `${s.orders}/${id}/lines/${line.id}`;
    for (const patch of [{ quantity: "40" }, { unitPrice: "99" }]) {
      const res = await s.request(s.owner, "PATCH", path(second), patch);
      expect(res.status, res.text).toBe(409);
    }
    await s.ok(s.owner, "PATCH", path(second), { note: "Not coming" });
    await s.ok(s.owner, "PATCH", path(first), { quantity: "10" });
    // Still the 150 that was approved, so nobody is asked again.
    expect((await s.release(id)).json.outcome).toBe("released");
    expect(await s.get(id)).toMatchObject({
      total: "150",
      approvedTotal: "150",
    });
    const reopened = await shortClose(false);
    expect(reopened.status).toBe(409);
    expect(reopened.json.message).toContain("Change the order instead");
    expect((await s.get(id)).total).toBe("150");
  });

  it("stays closed when a change is dropped", async () => {
    const s = await scene();
    const id = await s.released([steel("6"), steel("1")]);
    const line = (await s.get(id)).lines[1];
    await s.act(id, `lines/${line.id}/short-close`, { shortClosed: true });
    await s.act(id, "amend", { reason: "Tidy up" });
    const path = `${s.orders}/${id}/lines/${line.id}`;
    expect((await s.request(s.owner, "DELETE", path)).status).toBe(409);
    await s.act(id, "discard-change");
    const after = await s.get(id);
    expect(after.lines[1].shortClosedAt).not.toBeNull();
    expect(after.total).toBe("90");
  });
});

describe("parts of a box", () => {
  const corrected = async (
    s: Awaited<ReturnType<typeof scene>>,
    documentId: string,
    quantity: string,
  ) => {
    const [posted] = await db
      .select()
      .from(inventoryDocumentLineTable)
      .where(eq(inventoryDocumentLineTable.documentId, documentId));
    await correctLine({
      workspaceId: s.workspaceId,
      userId: s.owner.id,
      documentId,
      lineId: posted?.id ?? "",
      quantity,
      note: "Counted again",
    });
  };

  it("leaves nothing behind after corrections down to zero", async () => {
    const s = await scene();
    const id = await s.released([{ itemId: s.itemId, quantity: "1" }]);
    const { json: receipt } = await s.receive(id, "1");
    const received = [];
    for (const pieces of ["8", "4", "0"]) {
      await corrected(s, receipt.documentId, pieces);
      received.push((await s.get(id)).lines[0].receivedQuantity);
    }
    expect(received).toEqual(["0.666667", "0.333333", "0"]);
    expect((await s.get(id)).status).toBe("released");
  });

  it("takes in exactly the rest", async () => {
    const s = await scene();
    const id = await s.released([{ itemId: s.itemId, quantity: "1" }]);
    const { json: receipt } = await s.receive(id, "1");
    await corrected(s, receipt.documentId, "8");
    const [line] = (await s.get(id)).lines;
    expect(line.outstandingQuantity).toBe("0.333333");
    // Any other part of a piece is still refused.
    expect((await s.receive(id, "0.3")).status).toBe(400);
    const rest = await s.receive(id, line.outstandingQuantity);
    expect(rest.status, rest.text).toBe(200);
    const order = await s.get(id);
    expect(order.status).toBe("received");
    expect(order.lines[0].receivedQuantity).toBe("1");
    expect(await s.onHand()).toBe(12);
    await s.takeBack(rest.json.documentId);
    expect((await s.get(id)).lines[0].receivedQuantity).toBe("0.666667");
  });
});

describe("a line that got more than ordered", () => {
  it("can change its price and note, but not go lower", async () => {
    const s = await scene();
    await db.insert(purchasingSettingsTable).values({
      workspaceId: s.workspaceId,
      overReceiptTolerancePct: "10",
      overReceiptWithinTolerance: "silent",
    });
    const id = await s.released([{ itemId: s.itemId, quantity: "20" }]);
    const over = await s.receive(id, "22");
    expect(over.status, over.text).toBe(200);
    await s.act(id, "amend", { reason: "New price" });
    const path = `${s.orders}/${id}/lines/${(await s.get(id)).lines[0].id}`;
    await s.ok(s.owner, "PATCH", path, { unitPrice: "5", note: "As agreed" });
    await s.ok(s.owner, "PATCH", path, { quantity: "21" });
    const lower = await s.request(s.owner, "PATCH", path, { quantity: "20" });
    expect(lower.status).toBe(409);
  });
});

describe("saving prices", () => {
  it("lets two orders of the same items save at once", async () => {
    const s = await scene();
    const items = [s.itemId, await s.item("NUT"), await s.item("PIN")];
    const lines = items.map((itemId) => ({
      itemId,
      quantity: "1",
      unitPrice: "2",
    }));
    const ids = [
      await s.released(lines),
      await s.released([...lines].reverse()),
    ];
    for (let round = 0; round < 5; round += 1) {
      const saved = await Promise.all(
        ids.map((id) => s.act(id, "save-prices")),
      );
      expect(saved.map((res) => [res.status, res.json.saved])).toEqual([
        [200, 3],
        [200, 3],
      ]);
    }
  });
});

describe("closing", () => {
  it("warns about open lines, closes and opens again", async () => {
    const s = await scene();
    const id = await s.released();
    const { json: receipt } = await s.receive(id, "4");
    const asked = await s.act(id, "close");
    expect(asked.status).toBe(409);
    expect(asked.json.problems[0].code).toBe("lines_outstanding");
    const closed = await s.act(id, "close", {
      acknowledgedWarnings: ["lines_outstanding"],
      reason: "Enough",
    });
    expect(closed.json.status).toBe("closed");
    expect((await s.receive(id, "1")).status).toBe(409);
    // A void corrects the count and leaves it closed.
    await s.takeBack(receipt.documentId);
    expect((await s.get(id)).status).toBe("closed");
    expect((await s.act(id, "reopen")).json.status).toBe("released");
  });

  it("cancels only what has not arrived", async () => {
    const s = await scene();
    const id = await s.released();
    await s.receive(id, "1");
    expect((await s.act(id, "cancel")).status).toBe(409);
    const untouched = await s.released();
    expect((await s.act(untouched, "cancel")).json.status).toBe("cancelled");
    expect((await s.act(untouched, "reopen")).json).toMatchObject({
      status: "draft",
      revision: 1,
    });
  });
});

describe("prices and permissions", () => {
  it("hides every price from a viewer, in every answer", async () => {
    const s = await scene();
    const id = await s.released(
      [{ itemId: s.itemId, quantity: "10", unitPrice: "77.77" }],
      { shippingCost: "33.33", taxAmount: "44.44" },
    );
    const order = await s.get(id, s.viewer);
    const csv = await s.request(s.viewer, "GET", `${s.orders}/export`);
    const seen = JSON.stringify([
      order,
      csv.text,
      await s.ok(s.viewer, "GET", s.orders),
      await s.ok(s.viewer, "GET", `${s.orders}/${id}/revisions`),
      await s.ok(s.viewer, "GET", `${s.p}/dashboard`),
    ]);
    const secrets = ["77.77", "777.7", "33.33", "44.44", "855.47"];
    for (const secret of secrets) expect(seen).not.toContain(secret);
    expect(order).toMatchObject({ total: null, pricesHidden: true });
    expect(order.lines[0].unitPrice).toBeNull();
    expect((await s.get(id, s.member)).total).toBe("855.47");
    const full = await s.request(s.owner, "GET", `${s.orders}/export`);
    expect(full.text).toContain("855.47");

    const kept = JSON.stringify([
      await historyOf(id),
      await db.select().from(auditLogTable),
      await db.select().from(notificationTable),
    ]);
    for (const secret of secrets) expect(kept).not.toContain(secret);
  });

  it("lets each role do its part", async () => {
    const s = await scene();
    const id = await s.released();
    const see = async (as: User) =>
      (await s.request(as, "GET", `${s.orders}/${id}`)).status;
    expect(await see(s.viewer)).toBe(200);
    expect(await see(s.stranger)).toBe(403);
    expect(
      await see(await addWorkspaceMember(s.workspaceId, "guest")),
    ).toBeGreaterThanOrEqual(403);

    const refused: [User, string, Json][] = [
      [s.viewer, "release", {}],
      [
        s.viewer,
        "receive",
        { siteId: s.siteId, lines: [{ lineId: "x", quantity: "1" }] },
      ],
      [s.member, "release", {}],
      [s.member, "close", {}],
      [
        s.member,
        "email",
        {
          to: ["a@b.example"],
          subject: "x",
          message: "y",
          idempotencyKey: "member-email-1",
        },
      ],
    ];
    for (const [as, action, body] of refused) {
      const res = await s.act(id, action, body, as);
      expect(res.status, `${action} ${res.text}`).toBe(403);
    }
    const [line] = (await s.get(id)).lines;
    const received = await s.act(
      id,
      "receive",
      {
        siteId: s.siteId,
        lines: [{ lineId: line.id, quantity: "1", binId: s.binId }],
      },
      s.member,
    );
    expect(received.status, received.text).toBe(200);
    // Ids of another workspace's order are simply not found.
    const other = await scene();
    const foreign = await other.request(
      other.owner,
      "GET",
      `${other.orders}/${id}`,
    );
    expect(foreign.status).toBe(404);
  });

  it("refuses a price from somebody who can't see prices", async () => {
    const s = await scene();
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "drafter",
      permission: JSON.stringify({ purchase_order: ["create", "read"] }),
    });
    const drafter = await addWorkspaceMember(s.workspaceId, "drafter");
    const supplierId = s.supplierId;
    const priced = await s.request(drafter, "POST", s.orders, {
      supplierId,
      lines: [{ description: "x", quantity: "1", unitPrice: "3" }],
    });
    expect(priced.status).toBe(403);
    const { id } = await s.ok(drafter, "POST", s.orders, {
      supplierId,
      lines: [{ itemId: s.itemId, quantity: "1" }],
    });
    // The list price was used, and stays hidden from them.
    expect((await s.get(id, drafter)).total).toBeNull();
    expect((await s.get(id)).total).toBe("6");
  });

  it("answers 403 while the app is off, and hides other projects", async () => {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    const id = await s.draft(undefined, { projectId: project.id });
    const hidden = await s.request(s.member, "GET", `${s.orders}/${id}`);
    expect(hidden.status).toBe(404);
    expect((await s.ok(s.member, "GET", s.orders)).total).toBe(0);
    const csv = await s.request(s.member, "GET", `${s.orders}/export`);
    expect(csv.text).not.toContain("PO-00001");
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.appKey, "purchasing"));
    const off = await s.request(s.owner, "GET", s.orders);
    expect(off.status).toBe(403);
    expect(off.json.code).toBe("APP_DISABLED");
  });
});

describe("the supplier", () => {
  const mail = (key: string, extra: Json = {}) => ({
    to: ["sales@acme.example"],
    subject: "Our order",
    message: "Please confirm.",
    idempotencyKey: key,
    ...extra,
  });

  it("gets the order once for a double click", async () => {
    const s = await scene();
    const id = await s.released();
    const draft = await s.ok(s.owner, "GET", `${s.orders}/${id}/email`);
    expect(draft.available).toBe(true);
    expect(withoutIds(JSON.stringify(draft))).not.toContain("60");

    const results = await Promise.all([
      s.act(id, "email", mail("email-dialog-1", { includeLink: true })),
      s.act(id, "email", mail("email-dialog-1", { includeLink: true })),
    ]);
    expect(results.map((res) => res.status)).toEqual([200, 200]);
    // Another dialog to the same people, moments later, is asked about.
    const again = await s.act(id, "email", mail("email-dialog-2"));
    expect(again.status).toBe(409);
    expect(again.json.problems[0].code).toBe("recently_sent");
    expect(sentSupplierOrderEmails).toHaveLength(1);
    const [sent] = sentSupplierOrderEmails;
    expect(sent?.attachments[0]?.content.subarray(0, 5).toString()).toBe(
      "%PDF-",
    );
    expect((await s.get(id)).sentTo).toBe("sales@acme.example");
    // The link is in the mail and nowhere else.
    const token = String((sent?.data as Json | undefined)?.link.url)
      .split("/")
      .at(-1);
    expect(token).toMatch(/^[\w-]{43}$/);
    const stored = JSON.stringify([
      results.map((res) => res.json),
      await historyOf(id),
      await db.select().from(postingKeyTable),
    ]);
    expect(stored).not.toContain(token);
  });

  it("can be tried again when the mail server refused", async () => {
    const s = await scene();
    const id = await s.released();
    setSupplierOrderEmailFails(true);
    const failed = await s.act(id, "email", mail("email-dialog-1"));
    expect(failed.status).toBe(502);
    expect((await s.get(id)).sentAt).toBeNull();
    setSupplierOrderEmailFails(false);
    expect((await s.act(id, "email", mail("email-dialog-1"))).status).toBe(200);
    expect(sentSupplierOrderEmails).toHaveLength(1);
    setSmtpConfiguredForTests(false);
    expect((await s.act(id, "email", mail("email-dialog-3"))).status).toBe(422);
  });

  it("confirms with dates; the next revision asks again", async () => {
    const s = await scene();
    const id = await s.released();
    const { json } = await s.act(id, "confirm", {
      name: "Dana",
      promisedDate: "2030-02-01",
    });
    expect(json).toMatchObject({
      acknowledgedBy: "Dana",
      promisedDate: "2030-02-01",
    });
    expect(json.lines[0].dueDate).toBe("2030-02-01");
    await s.act(id, "amend", { reason: "Change" });
    expect((await s.act(id, "confirm", { name: "Dana" })).status).toBe(409);
    await s.release(id);
    expect((await s.get(id)).acknowledgedAt).toBeNull();
  });

  it("keeps the order's prices when asked", async () => {
    const s = await scene();
    const id = await s.released([
      { itemId: s.itemId, quantity: "5", unitPrice: "4.5" },
    ]);
    expect((await s.act(id, "save-prices")).json).toEqual({ saved: 1 });
    const defaults = await s.ok(
      s.owner,
      "GET",
      `${s.orders}/${id}/line-defaults?itemId=${s.itemId}&quantity=5`,
    );
    expect(defaults).toMatchObject({ unitPrice: "4.5", unitCode: "BOX" });
  });

  it("prints a PDF for each reader", async () => {
    const s = await scene();
    const id = await s.released();
    const pdf = (as: User, query = "") =>
      s.request(as, "GET", `${s.orders}/${id}/pdf${query}`);
    for (const as of [s.owner, s.viewer]) {
      const res = await pdf(as);
      expect(res.status).toBe(200);
      expect(res.text.startsWith("%PDF-")).toBe(true);
      expect(res.headers.get("content-disposition")).toContain(
        "PO-00001-rev-1.pdf",
      );
    }
    expect((await pdf(s.owner, "?revision=9")).status).toBe(404);
    expect((await pdf(s.owner, "?revision=current")).status).toBe(200);
  });
});

describe("what is late", () => {
  it("tells the buyer once per date and shows on the dashboard", async () => {
    const s = await scene();
    const id = await s.released(undefined, { requiredDate: "2026-01-05" });
    await s.released(undefined, { requiredDate: "2035-01-05" });
    // Everything arrived, so it isn't open any more.
    const done = await s.released(undefined, { requiredDate: "2035-01-05" });
    await s.receive(done, "10");
    expect((await s.get(done)).status).toBe("received");
    expect(await runOrderWatch()).toMatchObject({
      degraded: false,
      notified: 1,
    });
    await runOrderWatch(new Date(Date.now() + 2 * 60 * 60 * 1000));
    const notices = await db
      .select()
      .from(notificationTable)
      .where(
        and(
          eq(notificationTable.type, "purchase_order_late"),
          eq(notificationTable.userId, s.owner.id),
        ),
      );
    expect(notices).toHaveLength(1);

    const board = await s.ok(s.owner, "GET", `${s.p}/dashboard`);
    expect(board.counts).toMatchObject({ open: 2, late: 1, unconfirmed: 2 });
    expect(board.lateLines).toHaveLength(1);
    expect(board.openValue).toEqual([{ currency: "USD", total: "120" }]);
    expect(board.spendBySupplier[0]).toMatchObject({
      name: "Acme",
      total: "180",
      orders: 3,
    });
    const open = await s.ok(s.owner, "GET", `${s.orders}?status=open`);
    expect(open.orders).toHaveLength(2);
    const late = await s.ok(s.owner, "GET", `${s.orders}?status=late&q=acme`);
    expect(late.orders.map((order: Json) => order.id)).toEqual([id]);
    expect(late.orders[0]).toMatchObject({ late: true, dueDate: "2026-01-05" });
  });

  it("settles an approval whose end nobody heard", async () => {
    const s = await scene();
    await withPolicy(s);
    const id = await s.draft([
      { description: "Steel", quantity: "1", unitPrice: "250" },
    ]);
    await s.release(id);
    await db
      .update(taskApprovalRequestTable)
      .set({ status: "approved", resolvedAt: new Date() });
    await db
      .update(purchaseOrderTable)
      .set({ updatedAt: new Date(Date.now() - 60 * 60 * 1000) })
      .where(eq(purchaseOrderTable.id, id));
    expect(await runOrderWatch()).toMatchObject({ settled: 1 });
    expect((await s.get(id)).status).toBe("released");
  });
});
