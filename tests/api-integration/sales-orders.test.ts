import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { settleAuditWrites } from "../../apps/api/src/audit-log/record";
import db from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  auditLogTable,
  customerTable,
  inventoryBalanceTable,
  itemTable,
  jobLeaseTable,
  lotTable,
  notificationTable,
  priceListItemTable,
  priceListTable,
  productionSettingsTable,
  projectMemberTable,
  projectTable,
  recordEventTable,
  recordTaskLinkTable,
  salesOrderLineTable,
  salesOrderTable,
  salesSettingsTable,
  serviceUnitTable,
  shareLinkTable,
  siteTable,
  taskTemplateTable,
  workspaceAppTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { runSalesOrderWatch } from "../../apps/api/src/sales-order/jobs";
import decideApproval from "../../apps/api/src/task-approval/controllers/decide-approval";
import { shiftDate } from "../../apps/api/src/utils/calendar-date";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import { type Json, tokenOf, type User } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";
import {
  sentSupplierOrderEmails,
  setSmtpConfiguredForTests,
  setSupplierOrderEmailFails,
} from "./mocks/email";

// Sales orders end to end through the HTTP API: who may do what, confirming
// and its approval, shipping with and without stock, work made for a line,
// the customer's page, papers and email, the dashboard and the late notice.

beforeEach(async () => {
  await resetTestDatabase();
  sentSupplierOrderEmails.length = 0;
  setSmtpConfiguredForTests(true);
  setSupplierOrderEmailFails(false);
});

let keys = 0;
const key = () => `order-test-${++keys}`;
const DAY = 24 * 60 * 60 * 1000;

async function scene(apps = ["items", "sales"]) {
  const s = await sellingScene({ apps });
  const { workspaceId, owner } = s;
  const customerId = await s.customer("Northwind", { taxPercent: "10" });
  // Released, so that a draft revision is not one more thing to confirm.
  const item = async (number: string) => {
    const id = await s.item(number);
    await db
      .update(itemTable)
      .set({ revisionStatus: "released" })
      .where(eq(itemTable.id, id));
    return id;
  };
  const boltId = await item("BOLT");
  const plateId = await item("PLATE");
  const [list] = await db
    .insert(priceListTable)
    .values({ workspaceId, name: "Standard", currency: "USD", isDefault: true })
    .returning();
  await db.insert(priceListItemTable).values({
    workspaceId,
    priceListId: list?.id ?? "",
    itemId: boltId,
    minQuantity: "1",
    unitPrice: "2",
  });
  const orders = `/sales/${workspaceId}/orders`;
  const draft = async (
    lines: Json[] = [{ itemId: boltId, quantity: "10" }],
    body: Json = {},
  ): Promise<string> =>
    (await s.ok(owner, "POST", orders, { customerId, lines, ...body })).id;
  const get = (id: string, as: User = owner) =>
    s.ok(as, "GET", `${orders}/${id}`);
  const act = (
    id: string,
    action: string,
    body: Json = {},
    as: User = owner,
    method = "POST",
  ) => s.request(as, method, `${orders}/${id}/${action}`, body);
  const confirm = async (id: string, body: Json = {}) => {
    const res = await act(id, "confirm", body);
    expect(res.status, res.text).toBe(200);
    return res.json.outcome as string;
  };
  const open = async (...args: Parameters<typeof draft>) => {
    const id = await draft(...args);
    expect(await confirm(id)).toBe("confirmed");
    const order = await get(id);
    return {
      id,
      order,
      lineIds: order.lines.map((line: Json) => line.id) as string[],
    };
  };
  const ship = (id: string, lines: Json[], body: Json = {}, as: User = owner) =>
    act(id, "ship", { lines, ...body }, as);
  const takeBack = (documentId: string) =>
    s.request(
      owner,
      "POST",
      `/inventory/${workspaceId}/documents/${documentId}/void`,
      { reason: "Wrong box" },
    );
  const site = async () => {
    const [row] = await db
      .insert(siteTable)
      .values({ workspaceId, code: "MAIN", name: "Main" })
      .returning();
    return row?.id ?? "";
  };
  /** Receives stock; batch and serial items name their lots. */
  const receive = (siteId: string, lines: Json[]) =>
    s
      .ok(owner, "POST", `/inventory/${workspaceId}/documents`, {
        kind: "receipt",
        siteId,
        lines,
      })
      .then((made) =>
        s.ok(
          owner,
          "POST",
          `/inventory/${workspaceId}/documents/${made.id}/post`,
          {},
        ),
      );
  const onHand = async (itemId: string) =>
    (
      await db
        .select({ onHand: inventoryBalanceTable.onHand })
        .from(inventoryBalanceTable)
        .where(eq(inventoryBalanceTable.itemId, itemId))
    ).reduce((sum, row) => sum + Number(row.onHand), 0);
  const policy = async (minAmount = "100") => {
    const approver = await addWorkspaceMember(workspaceId, "owner");
    const { project } = await createProjectFixture({ workspaceId });
    await db
      .insert(salesSettingsTable)
      .values({ workspaceId, approvalProjectId: project.id })
      .onConflictDoUpdate({
        target: salesSettingsTable.workspaceId,
        set: { approvalProjectId: project.id },
      });
    await db.insert(approvalPolicyTable).values({
      workspaceId,
      recordType: "sales_order",
      name: "Large orders",
      minAmount,
      currency: "USD",
      approverUserIds: [approver.id],
      approverRoles: [],
      requiredCount: 1,
      createdBy: owner.id,
    });
    return async (id: string, decision: "approved" | "rejected") => {
      const [order] = await db
        .select()
        .from(salesOrderTable)
        .where(eq(salesOrderTable.id, id));
      await decideApproval({
        taskId: order?.taskId ?? "",
        requestId: order?.approvalRequestId ?? "",
        userId: approver.id,
        decision,
        comment: "Looked at it",
      });
      await expect
        .poll(async () => (await get(id)).status, { timeout: 20_000 })
        .not.toBe("in_approval");
    };
  };
  const links = `/workspace/${workspaceId}/share-links`;
  const link = async (recordId: string, body: Json = {}) => {
    const made = await s.ok(owner, "POST", links, {
      recordType: "sales_order",
      recordId,
      ...body,
    });
    return { id: made.id as string, token: tokenOf(made.url) };
  };
  const page = (token: string | null, rest = "") =>
    s.request(null, "GET", `/public-customer/order${rest}`, undefined, {
      ...(token ? { "x-share-token": token } : {}),
      "x-forwarded-for": "203.0.113.9",
    });
  const actions = async (id: string) =>
    (
      await db
        .select({ action: recordEventTable.action })
        .from(recordEventTable)
        .where(eq(recordEventTable.recordId, id))
        .orderBy(recordEventTable.createdAt)
    ).map((row) => row.action);
  return {
    ...s,
    item,
    customerId,
    boltId,
    plateId,
    orders,
    draft,
    get,
    act,
    confirm,
    open,
    ship,
    takeBack,
    site,
    receive,
    onHand,
    policy,
    links,
    link,
    page,
    actions,
  };
}

const codesOf = (res: { json: Json }) =>
  (res.json.problems as Json[] | undefined)?.map((problem) => problem.code);

describe("a draft", () => {
  it("starts from the customer, its price list and its tax", async () => {
    const s = await scene();
    const id = await s.draft();
    const order = await s.get(id);
    expect(order).toMatchObject({
      status: "draft",
      customer: { id: s.customerId, name: "Northwind" },
      contact: { name: "Bo Buyer" },
      currency: "USD",
      subtotal: "20",
      tax: "2",
      total: "22",
      pricesHidden: false,
    });
    expect(order.number).toMatch(/\d/);
    expect(order.lines).toMatchObject([
      {
        item: { number: "BOLT" },
        quantity: "10",
        unitPrice: "2",
        amount: "20",
        toShipQuantity: "10",
        toInvoiceQuantity: "10",
      },
    ]);
    expect(order.allowedActions).toEqual(
      expect.arrayContaining(["edit", "confirm", "delete"]),
    );
    expect(order.allowedActions).not.toContain("ship");
    const listed = await s.ok(s.owner, "GET", `${s.orders}?q=north`);
    expect(listed).toMatchObject({ total: 1, orders: [{ id, total: "22" }] });
  });

  it("is created once for one key", async () => {
    const s = await scene();
    const body = {
      customerId: s.customerId,
      lines: [{ itemId: s.boltId, quantity: "1" }],
      idempotencyKey: key(),
    };
    const first = await s.ok(s.owner, "POST", s.orders, body);
    const again = await s.ok(s.owner, "POST", s.orders, body);
    expect(again).toEqual(first);
    expect((await s.ok(s.owner, "GET", s.orders)).total).toBe(1);
  });

  it("changes, sorts, copies and deletes, and forgets nothing it should keep", async () => {
    const s = await scene();
    const id = await s.draft([
      { itemId: s.boltId, quantity: "1" },
      { description: "Setup", kind: "charge", unitPrice: "50" },
    ]);
    const before = await s.get(id);
    const [a, b] = before.lines.map((line: Json) => line.id);
    const sorted = await s.act(
      id,
      "lines/order",
      { lineIds: [b, a] },
      s.owner,
      "PUT",
    );
    expect(sorted.json.lines.map((line: Json) => line.id)).toEqual([b, a]);
    const changed = await s.request(
      s.owner,
      "PATCH",
      `${s.orders}/${id}/lines/${a}`,
      { quantity: "3", unitPrice: "4.5" },
    );
    expect(changed.json).toMatchObject({ subtotal: "63.5" });
    const copy = await s.act(id, "duplicate", {});
    expect(copy.status, copy.text).toBe(200);
    expect(await s.get(copy.json.id)).toMatchObject({
      status: "draft",
      subtotal: "63.5",
      customerPo: null,
    });
    const gone = await s.request(s.owner, "DELETE", `${s.orders}/${id}`);
    expect(gone.status).toBe(204);
    expect((await s.request(s.owner, "GET", `${s.orders}/${id}`)).status).toBe(
      404,
    );
  });
});

describe("who may do what", () => {
  it("follows the role, the app and the workspace", async () => {
    const s = await scene();
    const id = await s.draft();
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    const body = { customerId: s.customerId, lines: [] };
    const status = async (as: User | null, method: string, path: string) =>
      (await s.request(as, method, path, method === "GET" ? undefined : body))
        .status;

    // A viewer reads without prices, and changes nothing.
    const seen = await s.get(id, s.viewer);
    expect(seen).toMatchObject({
      pricesHidden: true,
      total: null,
      subtotal: null,
      tax: null,
      invoices: null,
      allowedActions: [],
    });
    expect(seen.lines[0]).toMatchObject({ unitPrice: null, amount: null });
    expect((await s.ok(s.viewer, "GET", s.orders)).orders[0].total).toBeNull();
    const csv = await s.request(s.viewer, "GET", `${s.orders}/export`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("BOLT");
    expect(csv.text).not.toMatch(/,2,|,20,/);
    expect(await status(s.viewer, "POST", s.orders)).toBe(403);
    for (const action of ["confirm", "ship", "close", "cancel", "reopen"]) {
      expect(
        (
          await s.act(
            id,
            action,
            { lines: [{ lineId: "x", quantity: "1" }] },
            s.viewer,
          )
        ).status,
        action,
      ).toBe(403);
    }

    // A member sells, but does not close or delete.
    expect(await status(s.member, "POST", s.orders)).toBe(200);
    expect((await s.act(id, "close", {}, s.member)).status).toBe(403);
    expect((await s.act(id, "cancel", {}, s.member)).status).toBe(403);
    expect(
      (await s.request(s.member, "DELETE", `${s.orders}/${id}`)).status,
    ).toBe(403);

    // Guests, other workspaces and nobody see nothing.
    for (const as of [guest, s.stranger]) {
      for (const path of [s.orders, `${s.orders}/${id}`, `${s.orders}/export`])
        expect([403, 404]).toContain(await status(as, "GET", path));
    }
    expect(await status(null, "GET", s.orders)).toBe(401);
    const other = await scene();
    expect(
      (await other.request(other.owner, "GET", `${other.orders}/${id}`)).status,
    ).toBe(404);
    expect((await other.act(id, "confirm", {})).status).toBe(404);

    await s.appOff("sales");
    expect(await status(s.owner, "GET", s.orders)).toBe(403);
    expect(await status(s.owner, "POST", s.orders)).toBe(403);
  });

  it("lets somebody sell who never sees or sets a price", async () => {
    const s = await scene();
    const blind = await s.role("blind", {
      sales_order: ["create", "read", "update", "confirm"],
      customer: ["read"],
    });
    const priced = await s.request(blind, "POST", s.orders, {
      customerId: s.customerId,
      lines: [{ itemId: s.boltId, quantity: "2", unitPrice: "1" }],
    });
    expect(priced.status).toBe(403);
    const made = await s.ok(blind, "POST", s.orders, {
      customerId: s.customerId,
      lines: [{ itemId: s.boltId, quantity: "2" }],
    });
    expect(await s.get(made.id, blind)).toMatchObject({ total: null });
    // The list price is there for who may see it.
    expect(await s.get(made.id)).toMatchObject({ subtotal: "4" });
    const paper = await s.request(
      blind,
      "POST",
      `${s.orders}/${made.id}/email`,
      {
        to: ["a@example.test"],
        subject: "x",
        message: "y",
        idempotencyKey: key(),
      },
    );
    expect(paper.status).toBe(403);
  });
});

describe("confirming", () => {
  it("checks everything at once, then locks the lines", async () => {
    const s = await scene();
    const empty = await s.draft([]);
    const none = await s.act(empty, "confirm", {});
    expect(none.status).toBe(422);
    expect(codesOf(none)).toEqual(["no_lines"]);

    const id = await s.draft([{ itemId: s.plateId, quantity: "2" }]);
    const check = await s.ok(s.owner, "GET", `${s.orders}/${id}/confirm`);
    expect(check).toMatchObject({
      approval: null,
      problems: [{ code: "price_missing", severity: "warn" }],
    });
    const warned = await s.act(id, "confirm", {});
    expect(warned.status).toBe(409);
    expect((await s.get(id)).status).toBe("draft");
    await s.confirm(id, { acknowledgedWarnings: ["price_missing"] });
    const order = await s.get(id);
    expect(order.status).toBe("open");
    expect(order.orderDate).toBe(await workspaceToday(s.workspaceId));
    const lineId = order.lines[0].id;

    const line = (body: Json) =>
      s.request(s.owner, "PATCH", `${s.orders}/${id}/lines/${lineId}`, body);
    expect((await line({ quantity: "5" })).status).toBe(409);
    expect((await line({ unitPrice: "5" })).status).toBe(409);
    expect((await line({ promisedDate: "2031-05-01" })).status).toBe(200);
    expect(
      (await s.request(s.owner, "DELETE", `${s.orders}/${id}/lines/${lineId}`))
        .status,
    ).toBe(409);
    expect(
      (await s.request(s.owner, "DELETE", `${s.orders}/${id}`)).status,
    ).toBe(409);
    expect((await s.act(id, "confirm", {})).status).toBe(409);
    const more = await s.act(id, "lines", {
      lines: [{ itemId: s.boltId, quantity: "1" }],
    });
    expect(more.status, more.text).toBe(200);
    expect(more.json.lines).toHaveLength(2);
    expect(await s.actions(id)).toEqual(
      expect.arrayContaining(["created", "warnings_acknowledged", "confirmed"]),
    );
  });

  it("follows the settings and the customer's status", async () => {
    const s = await scene();
    await db.insert(salesSettingsTable).values({
      workspaceId: s.workspaceId,
      requireCustomerPo: true,
      requirePromisedDate: true,
    });
    const id = await s.draft();
    const refused = await s.act(id, "confirm", {});
    expect(refused.status).toBe(422);
    expect(codesOf(refused)).toEqual([
      "customer_po_missing",
      "promised_date_missing",
    ]);
    await s.ok(s.owner, "PATCH", `${s.orders}/${id}`, {
      customerPo: "PO-9",
      promisedDate: "2031-01-01",
    });
    await db
      .update(customerTable)
      .set({ status: "on_hold" })
      .where(eq(customerTable.id, s.customerId));
    const held = await s.act(id, "confirm", {});
    expect(held.status).toBeGreaterThanOrEqual(409);
    expect((await s.get(id)).status).toBe("draft");
    await db
      .update(customerTable)
      .set({ status: "active" })
      .where(eq(customerTable.id, s.customerId));
    await s.confirm(id);
    // The same number of theirs again is worth a question.
    const second = await s.draft(undefined, {
      customerPo: "po-9",
      promisedDate: "2031-01-01",
    });
    expect(codesOf(await s.act(second, "confirm", {}))).toEqual([
      "customer_po_used",
    ]);
  });

  it("happens once when two people confirm together", async () => {
    const s = await scene();
    const id = await s.draft();
    const both = await Promise.all([
      s.act(id, "confirm", {}),
      s.act(id, "confirm", {}),
    ]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(
      (await s.actions(id)).filter((action) => action === "confirmed"),
    ).toHaveLength(1);
  });
});

describe("approval", () => {
  it("asks before a large order opens, and again when it grows", async () => {
    const s = await scene();
    const decide = await s.policy("100");
    const id = await s.draft([{ itemId: s.boltId, quantity: "100" }]);
    expect(await s.confirm(id)).toBe("in_approval");
    const waiting = await s.get(id);
    expect(waiting).toMatchObject({
      status: "in_approval",
      approval: { status: "pending" },
    });
    expect(
      (await s.ship(id, [{ lineId: waiting.lines[0].id, quantity: "1" }]))
        .status,
    ).toBe(409);
    await decide(id, "approved");
    expect(await s.get(id)).toMatchObject({
      status: "open",
      needsApproval: false,
    });

    // More lines cost more than was approved: the order waits again.
    const more = await s.act(id, "lines", {
      lines: [{ itemId: s.boltId, quantity: "50" }],
    });
    expect(more.status, more.text).toBe(200);
    expect(more.json.status).toBe("in_approval");
    await decide(id, "rejected");
    const back = await s.get(id);
    expect(back).toMatchObject({ status: "open", needsApproval: true });
    expect(back.allowedActions).not.toContain("ship");
    expect(
      (await s.ship(id, [{ lineId: back.lines[0].id, quantity: "1" }])).status,
    ).toBe(409);
    // Dropping the new line is the way out without another question.
    const dropped = await s.act(id, `lines/${back.lines[1].id}/close-short`, {
      closedShort: true,
      reason: "Not now",
    });
    expect(dropped.json).toMatchObject({
      status: "open",
      needsApproval: false,
    });
    expect(
      (await s.ship(id, [{ lineId: back.lines[0].id, quantity: "1" }])).status,
    ).toBe(200);
  });

  it("goes back to a draft when refused or taken back, and asks the only approver", async () => {
    const s = await scene();
    const decide = await s.policy("0");
    const id = await s.draft();
    await s.confirm(id);
    await decide(id, "rejected");
    expect((await s.get(id)).status).toBe("draft");
    await s.confirm(id);
    const taken = await s.act(id, "withdraw", {});
    expect(taken.json).toMatchObject({ status: "draft" });

    // The only person the policy names may ask themselves; it is recorded.
    await db.update(approvalPolicyTable).set({ approverUserIds: [s.owner.id] });
    expect((await s.act(id, "confirm", {})).status).toBe(200);
    expect((await s.get(id)).status).toBe("in_approval");
    await s.act(id, "withdraw", {});
    expect((await s.get(id)).status).toBe("draft");

    await db.update(salesSettingsTable).set({ approvalProjectId: null });
    const none = await s.act(id, "confirm", {});
    expect(none.status).toBe(422);
    expect(codesOf(none)).toEqual(["approval_project_missing"]);
  });

  it("says no amount in the task, the notice or the audit log", async () => {
    const s = await scene();
    await s.policy("100");
    const id = await s.draft([
      { itemId: s.boltId, quantity: "1", unitPrice: "98765" },
    ]);
    await s.confirm(id);
    await settleAuditWrites();
    const tasks = await db.query.taskTable.findMany();
    const told = await db.select().from(notificationTable);
    const audit = await db.select().from(auditLogTable);
    const history = await db.select().from(recordEventTable);
    for (const rows of [tasks, told, audit, history]) {
      expect(withoutIds(JSON.stringify(rows))).not.toContain("98765");
    }
    expect(audit.map((row) => row.action)).toContain(
      "sales_order.status_changed",
    );
  });
});

describe("shipping", () => {
  it("ships in parts, counts, and takes a shipment back", async () => {
    const s = await scene();
    const { id, lineIds } = await s.open([
      { itemId: s.boltId, quantity: "10" },
      { description: "Advice", quantity: "2", unitPrice: "5" },
      { description: "Setup", kind: "charge", unitPrice: "50" },
    ]);
    const [bolts, advice, charge] = lineIds;
    const first = await s.ship(id, [{ lineId: bolts, quantity: "4" }], {
      carrier: "Post",
      trackingNumber: "T-1",
    });
    expect(first.status, first.text).toBe(200);
    expect(await s.get(id)).toMatchObject({
      status: "partly_shipped",
      lines: [
        { shippedQuantity: "4", toShipQuantity: "6", toInvoiceQuantity: "10" },
        { shippedQuantity: "0" },
        // A charge never ships, so nothing waits for it.
        { shipped: true },
      ],
      shipments: [{ carrier: "Post", trackingNumber: "T-1" }],
    });
    expect((await s.ship(id, [{ lineId: charge, quantity: "1" }])).status).toBe(
      400,
    );
    const over = await s.ship(id, [{ lineId: bolts, quantity: "7" }]);
    expect(over.status).toBe(422);
    expect(codesOf(over)).toEqual(["over_shipment"]);
    expect((await s.act(id, "cancel", {})).status).toBe(409);

    await s.ship(id, [
      { lineId: bolts, quantity: "6" },
      { lineId: advice, quantity: "2" },
    ]);
    expect((await s.get(id)).status).toBe("shipped");

    const taken = await s.takeBack(first.json.documentId);
    expect(taken.status, taken.text).toBe(200);
    const after = await s.get(id);
    expect(after).toMatchObject({
      status: "partly_shipped",
      lines: [{ shippedQuantity: "6" }, { shippedQuantity: "2" }, {}],
    });
    expect((await s.takeBack(first.json.documentId)).status).toBe(409);
    expect((await s.get(id)).lines[0].shippedQuantity).toBe("6");
    expect(await s.actions(id)).toEqual(
      expect.arrayContaining(["shipped", "shipment_taken_back"]),
    );
  });

  it("never ships too much when two people ship together, nor twice for one key", async () => {
    const s = await scene();
    const { id, lineIds } = await s.open();
    const lines = [{ lineId: lineIds[0], quantity: "6" }];
    const both = await Promise.all([s.ship(id, lines), s.ship(id, lines)]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 422]);
    expect((await s.get(id)).lines[0].shippedQuantity).toBe("6");

    const body = { idempotencyKey: key() };
    const rest = [{ lineId: lineIds[0], quantity: "4" }];
    const one = await s.ship(id, rest, body);
    const again = await s.ship(id, rest, body);
    expect(again.json).toEqual(one.json);
    expect(again.status).toBe(200);
    expect((await s.get(id)).shipments).toHaveLength(2);
  });

  it("moves stock, batches and serials with Inventory on, and units with Service", async () => {
    const s = await scene(["items", "sales", "inventory", "lots", "service"]);
    const siteId = await s.site();
    const tracked = async (id: string, tracking: "batch" | "serial") =>
      db.update(itemTable).set({ tracking }).where(eq(itemTable.id, id));
    await tracked(s.boltId, "batch");
    await tracked(s.plateId, "serial");
    await s.receive(siteId, [
      {
        itemId: s.boltId,
        quantity: "8",
        lots: [{ number: "B1", quantity: "8" }],
      },
      {
        itemId: s.plateId,
        quantity: "2",
        lots: ["S1", "S2"].map((number) => ({ number, quantity: "1" })),
      },
    ]);
    const lots = new Map(
      (await db.select().from(lotTable)).map((lot) => [lot.number, lot.id]),
    );
    const id = await s.draft([
      { itemId: s.boltId, quantity: "10" },
      { itemId: s.plateId, quantity: "2", unitPrice: "9" },
    ]);
    const short = await s.act(id, "confirm", {});
    expect(codesOf(short)).toEqual(["short_stock"]);
    await s.confirm(id, { acknowledgedWarnings: ["short_stock"] });
    const order = await s.get(id);
    expect(order).toMatchObject({
      inventoryOn: true,
      site: { id: siteId },
      lines: [{ availableQuantity: "8" }, { availableQuantity: "2" }],
    });
    const [bolts, plates] = order.lines.map((line: Json) => line.id);

    // Without its batch the line can't leave.
    expect(
      (await s.ship(id, [{ lineId: bolts, quantity: "3" }])).status,
    ).toBeGreaterThanOrEqual(400);
    expect(await s.onHand(s.boltId)).toBe(8);
    const done = await s.ship(id, [
      {
        lineId: bolts,
        quantity: "3",
        lots: [{ lotId: lots.get("B1"), quantity: "3" }],
      },
      {
        lineId: plates,
        quantity: "1",
        lots: [{ lotId: lots.get("S1"), quantity: "1" }],
      },
    ]);
    expect(done.status, done.text).toBe(200);
    expect(await s.onHand(s.boltId)).toBe(5);
    const units = await db.select().from(serviceUnitTable);
    expect(units).toMatchObject([
      { customerId: s.customerId, serialNumber: "S1" },
    ]);

    // Somebody who sells but may not move stock is told so.
    const seller = await s.role("seller", {
      sales_order: ["read", "update", "confirm"],
    });
    const refused = await s.ship(
      id,
      [{ lineId: bolts, quantity: "1" }],
      {},
      seller,
    );
    expect(refused.status).toBe(403);

    const taken = await s.takeBack(done.json.documentId);
    expect(taken.status, taken.text).toBe(200);
    expect(await s.onHand(s.boltId)).toBe(8);
    expect(await db.select().from(serviceUnitTable)).toHaveLength(0);
    expect((await s.get(id)).status).toBe("open");
  });

  it("closes a line short, closes, opens again and keeps its counts", async () => {
    const s = await scene();
    const { id, lineIds } = await s.open();
    await s.ship(id, [{ lineId: lineIds[0], quantity: "4" }]);
    const warned = await s.act(id, "close", {});
    expect(warned.status).toBe(409);
    expect(codesOf(warned)).toEqual(["lines_to_ship"]);
    const short = await s.act(id, `lines/${lineIds[0]}/close-short`, {
      closedShort: true,
      reason: "Out of stock",
    });
    expect(short.json).toMatchObject({
      status: "shipped",
      subtotal: "8",
      lines: [{ closedShortReason: "Out of stock", toShipQuantity: "0" }],
    });
    const stopped = await s.ship(id, [{ lineId: lineIds[0], quantity: "1" }]);
    expect(stopped.status).toBeGreaterThanOrEqual(409);
    expect((await s.act(id, "close", {})).json.status).toBe("closed");
    expect(
      (await s.act(id, "lines", { lines: [{ itemId: s.boltId }] })).status,
    ).toBe(409);
    expect((await s.act(id, "reopen", {})).json.status).toBe("shipped");
    const opened = await s.act(id, `lines/${lineIds[0]}/close-short`, {
      closedShort: false,
    });
    expect(opened.json).toMatchObject({ status: "partly_shipped" });
  });
});

describe("cancelling", () => {
  it("is refused once something is invoiced, and frees the links", async () => {
    const s = await scene();
    const { id, lineIds } = await s.open();
    const { token } = await s.link(id);
    expect((await s.page(token)).status).toBe(200);
    await db
      .update(salesOrderLineTable)
      .set({ invoicedQuantity: "1" })
      .where(eq(salesOrderLineTable.id, lineIds[0] ?? ""));
    expect((await s.act(id, "cancel", {})).status).toBe(409);
    await db
      .update(salesOrderLineTable)
      .set({ invoicedQuantity: "0" })
      .where(eq(salesOrderLineTable.id, lineIds[0] ?? ""));
    const done = await s.act(id, "cancel", { reason: "Changed their mind" });
    expect(done.json).toMatchObject({
      status: "cancelled",
      cancelReason: "Changed their mind",
    });
    expect((await s.page(token)).status).toBe(404);
    expect((await s.act(id, "reopen", {})).json.status).toBe("open");
    expect((await s.page(token)).status).toBe(404);
  });
});

describe("work for a line", () => {
  it("makes a task from a template, linked both ways, and hides it with its project", async () => {
    const s = await scene();
    const { id, lineIds } = await s.open();
    const { project, columns } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const [template] = await db
      .insert(taskTemplateTable)
      .values({
        projectId: project.id,
        name: "Prepare",
        description: "Check the drawing",
        columnId: columns[0]?.id,
      })
      .returning();
    const make = (body: Json) => s.act(id, `lines/${lineIds[0]}/make`, body);
    expect((await make({ as: "task" })).status).toBe(422);
    const body = {
      as: "task",
      projectId: project.id,
      templateId: template?.id,
      quantity: "10",
      idempotencyKey: key(),
    };
    const made = await make(body);
    expect(made.status, made.text).toBe(200);
    expect((await make(body)).json).toEqual(made.json);
    const more = await make({
      as: "task",
      projectId: project.id,
      quantity: "1",
    });
    expect(more.status).toBe(409);
    expect(codesOf(more)).toEqual(["work_over_order"]);

    const order = await s.get(id);
    expect(order.lines[0].work).toMatchObject([
      { quantity: "10", done: false, task: { id: made.json.taskId } },
    ]);
    const links = await db
      .select()
      .from(recordTaskLinkTable)
      .where(eq(recordTaskLinkTable.taskId, made.json.taskId));
    expect(links).toMatchObject([{ recordType: "sales_order", recordId: id }]);
    const warned = await s.act(id, "cancel", {});
    expect(codesOf(warned)).toEqual(["work_open"]);

    // In a project they can't see, the work stays unnamed.
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    await db
      .delete(projectMemberTable)
      .where(eq(projectMemberTable.userId, s.member.id));
    const seen = await s.get(id, s.member);
    expect(seen.lines[0].work).toMatchObject([{ quantity: "10", task: null }]);
    expect(JSON.stringify(seen)).not.toContain(made.json.taskId);
    expect(
      (
        await s.act(
          id,
          `lines/${lineIds[0]}/make`,
          { as: "task", projectId: project.id },
          s.member,
        )
      ).status,
    ).toBeGreaterThanOrEqual(403);
  });

  it("makes a work order or a purchase request only where those apps are on", async () => {
    const off = await scene();
    const plain = await off.open();
    for (const as of ["work_order", "purchase_request"]) {
      const { project } = await createProjectFixture({
        workspaceId: off.workspaceId,
      });
      const res = await off.act(plain.id, `lines/${plain.lineIds[0]}/make`, {
        as,
        ...(as === "work_order" ? { projectId: project.id } : {}),
      });
      expect(res.status, res.text).toBe(409);
    }

    const s = await scene(["items", "sales", "production", "purchasing"]);
    const siteId = await s.site();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db.insert(productionSettingsTable).values({
      workspaceId: s.workspaceId,
      defaultProjectId: project.id,
      defaultSiteId: siteId,
    });
    const { id, lineIds } = await s.open([
      { itemId: s.boltId, quantity: "10" },
      { itemId: s.boltId, quantity: "5" },
    ]);
    const wo = await s.act(id, `lines/${lineIds[0]}/make`, {
      as: "work_order",
      projectId: project.id,
    });
    expect(wo.status, wo.text).toBe(200);
    expect(wo.json.workOrderId).toBeTruthy();
    const order = await s.get(id);
    expect(order.lines[0]).toMatchObject({
      fulfilment: "make",
      work: [{ workOrder: { id: wo.json.workOrderId }, quantity: "10" }],
    });
  });
});

describe("the customer's page", () => {
  it("shows the order without prices, unless the link says so", async () => {
    const s = await scene();
    const { id, lineIds } = await s.open(undefined, {
      customerPo: "PO-5",
      internalNotes: "INTERNAL-ORDER-NOTE",
      customerNotes: "Ring the bell",
    });
    await s.ship(id, [{ lineId: lineIds[0], quantity: "4" }], {
      carrier: "Post",
    });
    const plain = await s.link(id);
    const seen = await s.page(plain.token);
    expect(seen.status, seen.text).toBe(200);
    expect(seen.json).toMatchObject({
      customerName: "Northwind",
      customerPo: "PO-5",
      status: "partly_shipped",
      pricesShown: false,
      customerNotes: "Ring the bell",
    });
    expect(seen.text).not.toContain("INTERNAL");
    expect(seen.text).not.toContain(s.owner.email);
    expect(seen.text).not.toContain(id);
    expect(seen.text).not.toContain(s.workspaceId);
    expect(seen.text).not.toMatch(/"(20|22|2)"/);

    const priced = await s.page((await s.link(id, { showPrices: true })).token);
    expect(priced.json).toMatchObject({ pricesShown: true });
    expect(priced.text).toMatch(/22/);
  });

  it("rechecks its maker's rights at every open", async () => {
    const s = await scene();
    const { id } = await s.open();
    const seller = await s.role("seller", {
      customer: ["read"],
      sales_order: ["read", "confirm"],
      sales_price: ["read"],
    });
    const made = await s.ok(seller, "POST", s.links, {
      recordType: "sales_order",
      recordId: id,
      showPrices: true,
    });
    const token = tokenOf(made.url);
    const missing = await s.page("not-a-token-not-a-token-not-a-token");
    expect((await s.page(token)).json.pricesShown).toBe(true);
    const grant = (permission: Json) =>
      db
        .update(workspaceRoleTable)
        .set({ permission: JSON.stringify(permission) })
        .where(eq(workspaceRoleTable.role, "seller"));
    // No longer sees prices: the page stays, without them.
    await grant({ customer: ["read"], sales_order: ["read", "confirm"] });
    const plain = await s.page(token);
    expect(plain.status).toBe(200);
    expect(plain.json).toMatchObject({ pricesShown: false, total: null });
    // No longer may share orders: the one neutral 404.
    await grant({ customer: ["read"], sales_order: ["read"] });
    const gone = await s.page(token);
    expect(gone.status).toBe(404);
    expect(gone.text).toBe(missing.text);
    // The right back, the link works again; out of the workspace, it stops.
    await grant({ customer: ["read"], sales_order: ["read", "confirm"] });
    expect((await s.page(token)).status).toBe(200);
    await db
      .delete(workspaceUserTable)
      .where(eq(workspaceUserTable.userId, seller.id));
    expect((await s.page(token)).status).toBe(404);
  });

  it("says the same 404 for every token that doesn't open it", async () => {
    const s = await scene();
    const draft = await s.draft();
    expect(
      (
        await s.request(s.owner, "POST", s.links, {
          recordType: "sales_order",
          recordId: draft,
        })
      ).status,
    ).toBe(422);
    const { id } = await s.open();
    const { id: linkId, token } = await s.link(id);
    const missing = await s.page("not-a-token-not-a-token-not-a-token");
    expect(missing.status).toBe(404);
    const same = async (given: string | null) => {
      const res = await s.page(given);
      expect(res.status).toBe(404);
      expect(res.text).toBe(missing.text);
    };
    await same(null);
    const portal = await s.ok(s.owner, "POST", s.links, {
      recordType: "customer",
      recordId: s.customerId,
    });
    await same(tokenOf(portal.url));
    const expires = (at: Date) =>
      db
        .update(shareLinkTable)
        .set({ expiresAt: at })
        .where(eq(shareLinkTable.id, linkId));
    await expires(new Date(Date.now() - 1000));
    await same(token);
    await expires(new Date(Date.now() + DAY));
    expect((await s.page(token)).status).toBe(200);
    await s.appOff("sales");
    await same(token);
    await db
      .update(workspaceAppTable)
      .set({ enabled: true })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "sales"),
        ),
      );
    await s.ok(s.owner, "DELETE", `${s.links}/${linkId}`);
    await same(token);
  });

  it("is shared by who may confirm, with prices only by who sees them", async () => {
    const s = await scene();
    const { id } = await s.open();
    const blind = await s.role("blind", { sales_order: ["read", "confirm"] });
    const make = (as: User, body: Json = {}) =>
      s.request(as, "POST", s.links, {
        recordType: "sales_order",
        recordId: id,
        ...body,
      });
    expect((await make(s.viewer)).status).toBe(403);
    expect((await make(s.stranger)).status).toBe(403);
    expect((await make(blind)).status).toBe(201);
    expect((await make(blind, { showPrices: true })).status).toBe(403);
    expect((await make(s.owner, { showPrices: true })).status).toBe(201);
  });
});

describe("papers and email", () => {
  it("prints the confirmation and the packing slip", async () => {
    const s = await scene();
    const { id, lineIds } = await s.open();
    const shipped = await s.ship(id, [{ lineId: lineIds[0], quantity: "4" }]);
    for (const path of [
      "pdf",
      "pdf?locale=de-DE&paper=letter",
      `shipments/${shipped.json.documentId}/packing-slip`,
    ]) {
      const res = await s.request(s.viewer, "GET", `${s.orders}/${id}/${path}`);
      expect(res.status, res.text.slice(0, 300)).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/pdf");
      expect(res.text.startsWith("%PDF")).toBe(true);
    }
    const other = await s.open();
    const wrong = await s.request(
      s.owner,
      "GET",
      `${s.orders}/${other.id}/shipments/${shipped.json.documentId}/packing-slip`,
    );
    expect(wrong.status).toBe(404);
  });

  it("emails the order once per key, and again only when asked", async () => {
    const s = await scene();
    const draft = await s.draft();
    const { id } = await s.open();
    const mail = await s.ok(s.owner, "GET", `${s.orders}/${id}/email`);
    expect(mail).toMatchObject({
      available: true,
      to: ["bo@customer.example"],
    });
    expect(`${mail.subject} ${mail.message}`).not.toMatch(/sales:|22/);
    const body = {
      to: ["bo@customer.example"],
      subject: mail.subject,
      message: mail.message,
      includeLink: true,
      idempotencyKey: key(),
    };
    expect((await s.act(draft, "email", body)).status).toBeGreaterThanOrEqual(
      409,
    );
    expect(sentSupplierOrderEmails).toHaveLength(0);
    const first = await s.act(id, "email", body);
    expect(first.status, first.text).toBe(200);
    expect(first.json).toEqual({ sent: true, replayed: false });
    expect((await s.act(id, "email", body)).json).toMatchObject({
      replayed: true,
    });
    expect(sentSupplierOrderEmails).toHaveLength(1);
    const soon = await s.act(id, "email", { ...body, idempotencyKey: key() });
    expect(soon.status).toBe(409);
    expect((await s.get(id)).emailedTo).toContain("bo@customer.example");

    setSupplierOrderEmailFails(true);
    const failed = await s.act(id, "email", {
      ...body,
      to: ["ann@customer.example"],
      idempotencyKey: key(),
    });
    expect(failed.status).toBe(502);
    expect((await s.get(id)).emailedTo).toContain("bo@customer.example");
  });
});

describe("the dashboard", () => {
  it("counts the orders the To invoice filter lists", async () => {
    const s = await scene();
    const { id, lineIds } = await s.open([
      { itemId: s.boltId, quantity: "10" },
    ]);
    const dashboard = `/sales/${s.workspaceId}/dashboard`;
    const waiting = async () => [
      (await s.ok(s.owner, "GET", dashboard)).counts.toInvoice,
      (
        await s.ok(
          s.owner,
          "GET",
          `/sales/${s.workspaceId}/orders?status=to_invoice`,
        )
      ).orders.map((row: Json) => row.id),
    ];
    expect(await waiting()).toEqual([0, []]);
    const shipped = await s.ship(id, [{ lineId: lineIds[0], quantity: "4" }]);
    expect(shipped.status, shipped.text).toBe(200);
    expect(await waiting()).toEqual([1, [id]]);
  });

  it("counts for everybody who reads orders, and adds up only for who sees prices", async () => {
    const s = await scene();
    const yesterday = shiftDate(await workspaceToday(s.workspaceId), -1);
    const { id, lineIds } = await s.open(undefined, {
      promisedDate: yesterday,
    });
    await s.ship(id, [{ lineId: lineIds[0], quantity: "4" }]);
    await s.draft();
    const dashboard = `/sales/${s.workspaceId}/dashboard`;
    expect(await s.ok(s.owner, "GET", dashboard)).toMatchObject({
      counts: {
        toShip: 1,
        lateLines: 1,
        draft: 1,
        inApproval: 0,
        toInvoice: 1,
      },
      pricesHidden: false,
      openValue: [{ currency: "USD", total: "12" }],
      shippedByMonth: [{ currency: "USD", total: "8" }],
      funnel: { orders: 1 },
      lateLines: [{ order: { id }, dueDate: yesterday, toShipQuantity: "6" }],
    });
    expect(await s.ok(s.viewer, "GET", dashboard)).toMatchObject({
      counts: { toShip: 1, toInvoice: null },
      pricesHidden: true,
      openValue: null,
      shippedByMonth: null,
      invoicedByMonth: null,
    });
    const guest = await addWorkspaceMember(s.workspaceId, "guest");
    const demand = `/sales/${s.workspaceId}/items/${s.boltId}/demand`;
    expect(await s.ok(s.viewer, "GET", demand)).toEqual({
      total: "6",
      orders: [
        {
          id,
          number: expect.any(String),
          status: "partly_shipped",
          customerName: "Northwind",
          quantity: "6",
          dueDate: yesterday,
          late: true,
        },
      ],
      more: 0,
    });
    for (const path of [dashboard, demand])
      for (const as of [guest, s.stranger])
        expect([403, 404]).toContain((await s.request(as, "GET", path)).status);
    expect(
      (await s.ok(s.owner, "GET", `${s.orders}?status=late`)).orders,
    ).toMatchObject([{ id, late: true, dueDate: yesterday }]);
  });
});

describe("the late notice", () => {
  it("tells the owner once per promised day", async () => {
    const s = await scene();
    const today = await workspaceToday(s.workspaceId);
    const { id } = await s.open(undefined, {
      promisedDate: shiftDate(today, -1),
      ownerId: s.member.id,
    });
    const told = () =>
      db
        .select()
        .from(notificationTable)
        .where(eq(notificationTable.type, "sales_order_late"));
    // Each run an hour later, past the lease the one before holds.
    const run = (hours: number) =>
      runSalesOrderWatch(new Date(Date.now() + hours * 60 * 60 * 1000));
    await run(0);
    expect(await told()).toMatchObject([{ userId: s.member.id }]);
    expect(JSON.stringify(await told())).not.toMatch(/"(20|22)"/);
    await db.delete(jobLeaseTable);
    await run(2);
    expect(await told()).toHaveLength(1);
    await s.ok(s.owner, "PATCH", `${s.orders}/${id}`, {
      promisedDate: shiftDate(today, -2),
    });
    await db.delete(jobLeaseTable);
    await run(4);
    expect(await told()).toHaveLength(2);
  });
});

describe("search and history", () => {
  it("finds an order by its number, theirs and the customer, and keeps the trail", async () => {
    const s = await scene();
    const { id, order } = await s.open(undefined, { customerPo: "THEIR-77" });
    for (const q of [order.number, "THEIR-77", "Northwind"]) {
      const found = await s.ok(
        s.owner,
        "GET",
        `/search?type=records&workspaceId=${s.workspaceId}&q=${encodeURIComponent(q)}`,
      );
      expect(JSON.stringify(found), q).toContain(id);
    }
    await settleAuditWrites();
    const audit = await db
      .select({ action: auditLogTable.action })
      .from(auditLogTable);
    expect(audit.map((row) => row.action)).toContain("sales_order.confirmed");
  });
});
