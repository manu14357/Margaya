import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  approvalPolicyTable,
  columnTable,
  inventoryLocationTable,
  itemTable,
  notificationTable,
  purchaseOrderTable,
  registerItemTable,
  shareLinkTable,
  siteTable,
  supplierItemPriceTable,
  supplierItemTable,
  taskTable,
  workspaceRoleTable,
} from "../../apps/api/src/database/schema";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import {
  type Json,
  type PurchasingScene,
  purchasingScene,
  tokenOf,
} from "./helpers/purchasing";
import { setSmtpConfiguredForTests } from "./mocks/email";

// Owner decisions of wave 7 on the purchasing side: P3-2 (a request reads as
// done once ordered, by setting), P3-3 (approvers hear of a supplier sent for
// approval without a policy), P3-8 (the supplier's page names the buyer;
// links last 30 days) and P3-10 (receiving may keep the prices, if asked).

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  setSmtpConfiguredForTests(false);
});

const DAY = 24 * 60 * 60 * 1000;

async function requestScene() {
  const s = await purchasingScene();
  const project = await s.ok(s.owner, "POST", `${s.p}/requests/setup`);
  const supplier = await s.supplier("Acme");
  const ask = (title: string) =>
    s.ok(s.member, "POST", `${s.p}/requests`, { title });
  const order = (taskId: string) =>
    s.request(s.member, "POST", `${s.p}/requests/${taskId}/purchase-order`, {
      supplierId: supplier,
    });
  const columnOf = async (taskId: string) => {
    const [row] = await db
      .select({ group: columnTable.group, slug: columnTable.slug })
      .from(taskTable)
      .innerJoin(columnTable, eq(columnTable.id, taskTable.columnId))
      .where(eq(taskTable.id, taskId));
    return row;
  };
  return { ...s, project, supplier, ask, order, columnOf };
}

describe("P3-2: a request after ordering", () => {
  it("stays where it is by default, and moves to done when the setting says so", async () => {
    const s = await requestScene();
    const settings = await s.ok(s.viewer, "GET", `${s.p}/settings`);
    expect(settings.requestDoneOnOrder).toBe(false);

    const first = await s.ask("Cutting oil");
    const before = await s.columnOf(first.taskId);
    const made = await s.order(first.taskId);
    expect(made.status, made.text).toBe(200);
    expect(await s.columnOf(first.taskId)).toEqual(before);

    // Only who manages settings turns it on.
    for (const person of [s.member, s.viewer]) {
      const res = await s.request(person, "PATCH", `${s.p}/settings`, {
        requestDoneOnOrder: true,
      });
      expect(res.status).toBe(403);
    }
    const other = await purchasingScene();
    expect(
      (
        await other.request(other.owner, "PATCH", `${s.p}/settings`, {
          requestDoneOnOrder: true,
        })
      ).status,
    ).toBe(403);
    const saved = await s.ok(s.owner, "PATCH", `${s.p}/settings`, {
      requestDoneOnOrder: true,
    });
    expect(saved.requestDoneOnOrder).toBe(true);

    const second = await s.ask("Gloves");
    const res = await s.order(second.taskId);
    expect(res.status, res.text).toBe(200);
    expect((await s.columnOf(second.taskId))?.group).toBe("completed");
    // Still linked to its order, and listed as ordered, not closed.
    const [row] = await db
      .select({ requestTaskId: purchaseOrderTable.requestTaskId })
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, res.json.id));
    expect(row?.requestTaskId).toBe(second.taskId);
    const listed = await s.ok(
      s.member,
      "GET",
      `${s.p}/requests/${second.taskId}`,
    );
    expect(listed).toMatchObject({
      order: { id: res.json.id },
      blockedBy: "ordered",
    });
    // The earlier request was not touched by turning the setting on.
    expect(await s.columnOf(first.taskId)).toEqual(before);
  });

  it("never enters a done column that asks for approval", async () => {
    const s = await requestScene();
    await s.ok(s.owner, "PATCH", `${s.p}/settings`, {
      requestDoneOnOrder: true,
    });
    await db
      .update(columnTable)
      .set({ requiresApproval: true })
      .where(
        and(
          eq(columnTable.projectId, s.project.id),
          eq(columnTable.group, "completed"),
        ),
      );
    const request = await s.ask("Drill bits");
    const before = await s.columnOf(request.taskId);
    expect((await s.order(request.taskId)).status).toBe(200);
    expect(await s.columnOf(request.taskId)).toEqual(before);
  });
});

describe("P3-3: a supplier sent for approval without a policy", () => {
  const notices = (userId: string) =>
    db
      .select()
      .from(notificationTable)
      .where(
        and(
          eq(notificationTable.userId, userId),
          eq(notificationTable.type, "supplier_approval_requested"),
        ),
      );

  it("tells everyone who may approve, never the sender or others", async () => {
    const s = await purchasingScene();
    const admin = await addWorkspaceMember(s.workspaceId, "admin");
    const other = await purchasingScene();
    const supplier = await s.supplier("Acme");
    const res = await s.request(
      s.member,
      "POST",
      `${s.p}/suppliers/${supplier}/status`,
      { action: "submit" },
    );
    expect(res.status, res.text).toBe(200);
    expect(res.json.status).toBe("pending");
    for (const approver of [s.owner, admin]) {
      const [notice] = await notices(approver.id);
      expect(notice, approver.email).toBeTruthy();
      expect(notice?.eventData).toMatchObject({
        supplierId: supplier,
        supplierNumber: "SU-Acme",
      });
      // No money and no contact details.
      expect(JSON.stringify(notice)).not.toMatch(/@supplier\.example/);
    }
    for (const person of [s.member, s.viewer, other.owner]) {
      expect(await notices(person.id)).toHaveLength(0);
    }
    // A viewer can't send one at all.
    const again = await s.supplier("Beta");
    expect(
      (
        await s.request(s.viewer, "POST", `${s.p}/suppliers/${again}/status`, {
          action: "submit",
        })
      ).status,
    ).toBe(403);
  });

  it("leaves the asking to the policy when there is one", async () => {
    const s = await purchasingScene();
    const approver = await addWorkspaceMember(s.workspaceId, "owner");
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await s.ok(s.owner, "PATCH", `${s.p}/settings`, {
      approvalProjectId: project.id,
    });
    await db.insert(approvalPolicyTable).values({
      workspaceId: s.workspaceId,
      recordType: "supplier",
      name: "Suppliers",
      approverUserIds: [approver.id],
      approverRoles: [],
      requiredCount: 1,
      createdBy: s.owner.id,
    });
    const supplier = await s.supplier("Acme");
    const res = await s.request(
      s.member,
      "POST",
      `${s.p}/suppliers/${supplier}/status`,
      { action: "submit" },
    );
    expect(res.status, res.text).toBe(200);
    expect(await notices(s.owner.id)).toHaveLength(0);
    expect(await notices(approver.id)).toHaveLength(0);
  });
});

describe("P3-8: the supplier's page", () => {
  it("names the buyer, never their email, and its link lasts 30 days", async () => {
    const s = await purchasingScene();
    const itemId = await s.item("BOLT");
    const alpha = await s.supplier("Alpha");
    const rfq = await s.ok(s.owner, "POST", `${s.p}/rfqs`, {
      title: "Bolts",
      lines: [{ itemId, quantities: ["100"] }],
      supplierIds: [alpha],
    });
    const sentAt = Date.now();
    const { sent } = await s.ok(s.owner, "POST", `${s.p}/rfqs/${rfq.id}/send`, {
      email: false,
    });
    const token = tokenOf(sent[0].url);
    const page = await s.request(
      null,
      "GET",
      "/public-supplier/quote",
      undefined,
      { "X-Share-Token": token },
    );
    expect(page.status, page.text).toBe(200);
    expect(page.json.buyerName).toBe(s.owner.name);
    expect(page.text).not.toContain(s.owner.email);

    const [link] = await db.select().from(shareLinkTable);
    const days = ((link?.expiresAt.getTime() ?? 0) - sentAt) / DAY;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });
});

async function receivingScene() {
  const s = await purchasingScene({
    apps: ["items", "purchasing", "inventory"],
  });
  const { workspaceId } = s;
  const supplierId = await s.supplier("Acme");
  const itemId = await s.item("BOLT");
  await db
    .update(itemTable)
    .set({ tracking: "quantity" })
    .where(eq(itemTable.id, itemId));
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const [bin] = await db
    .insert(registerItemTable)
    .values({ workspaceId, kind: "location", name: "A-1", code: "A-1" })
    .returning();
  await db.insert(inventoryLocationTable).values({
    registerItemId: bin?.id ?? "",
    workspaceId,
    siteId: site?.id ?? "",
  });
  const [link] = await db
    .insert(supplierItemTable)
    .values({ workspaceId, supplierId, itemId })
    .returning();
  await db.insert(supplierItemPriceTable).values({
    workspaceId,
    supplierItemId: link?.id ?? "",
    minQuantity: "1",
    unitPrice: "6",
    currency: "USD",
    source: "manual",
  });
  const released = async (unitPrice: string) => {
    const { id } = await s.ok(s.owner, "POST", `${s.p}/orders`, {
      supplierId,
      lines: [{ itemId, quantity: "10", unitPrice }],
    });
    const res = await s.request(
      s.owner,
      "POST",
      `${s.p}/orders/${id}/release`,
      { acknowledgedWarnings: ["item_draft", "price_missing"] },
    );
    expect(res.status, res.text).toBe(200);
    return id as string;
  };
  const receive = async (
    as: PurchasingScene["owner"],
    id: string,
    extra: Json = {},
  ) => {
    const order = await s.ok(s.owner, "GET", `${s.p}/orders/${id}`);
    return s.request(as, "POST", `${s.p}/orders/${id}/receive`, {
      siteId: site?.id,
      lines: [{ lineId: order.lines[0].id, quantity: "2", binId: bin?.id }],
      ...extra,
    });
  };
  // Every price tier of the supplier item, smallest quantity first.
  const listPrices = async () => {
    const rows = await db
      .select({
        minQuantity: supplierItemPriceTable.minQuantity,
        unitPrice: supplierItemPriceTable.unitPrice,
        source: supplierItemPriceTable.source,
      })
      .from(supplierItemPriceTable)
      .where(eq(supplierItemPriceTable.supplierItemId, link?.id ?? ""));
    return rows
      .map((row) => ({
        minQuantity: Number(row.minQuantity),
        unitPrice: Number(row.unitPrice),
        source: row.source,
      }))
      .sort((a, b) => a.minQuantity - b.minQuantity);
  };
  return { ...s, released, receive, listPrices };
}

describe("P3-10: saving prices on receiving", () => {
  it("changes no price unless asked, and saves the order's price when asked", async () => {
    const s = await receivingScene();
    const id = await s.released("7.5");
    const plain = await s.receive(s.member, id);
    expect(plain.status, plain.text).toBe(200);
    const manual = { minQuantity: 1, unitPrice: 6, source: "manual" };
    expect(await s.listPrices()).toEqual([manual]);

    // Saved as the tier for the ordered quantity, as order prices are.
    const saved = await s.receive(s.member, id, { savePrices: true });
    expect(saved.status, saved.text).toBe(200);
    expect(await s.listPrices()).toEqual([
      manual,
      { minQuantity: 10, unitPrice: 7.5, source: "order" },
    ]);
  });

  it("refuses to save for who may receive but not change the price list", async () => {
    const s = await receivingScene();
    await db.insert(workspaceRoleTable).values({
      workspaceId: s.workspaceId,
      role: "receiver",
      permission: JSON.stringify({
        purchase_order: ["read", "receive"],
        supplier: ["read"],
        stock: ["read", "move"],
      }),
    });
    const receiver = await addWorkspaceMember(s.workspaceId, "receiver");
    const id = await s.released("9");
    const refused = await s.receive(receiver, id, { savePrices: true });
    expect(refused.status).toBe(403);
    // Nothing was booked by the refused call.
    const order = await s.ok(s.owner, "GET", `${s.p}/orders/${id}`);
    expect(Number(order.lines[0].receivedQuantity)).toBe(0);
    expect(await s.listPrices()).toEqual([
      { minQuantity: 1, unitPrice: 6, source: "manual" },
    ]);
    // Without the box ticked they receive as before.
    expect((await s.receive(receiver, id)).status).toBe(200);
    expect((await s.receive(s.viewer, id)).status).toBe(403);
    const other = await purchasingScene();
    expect(
      (await s.receive(other.owner, id, { savePrices: true })).status,
    ).toBe(403);
  });
});
