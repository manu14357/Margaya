import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  inventoryDocumentTable,
  itemCostTable,
  notificationTable,
  projectMemberTable,
  projectTable,
  purchaseOrderTable,
  shareLinkTable,
  supplierTable,
  workspaceAppTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { limitSupplierEmails } from "../../apps/api/src/purchasing/platform";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { broadcastToUser } from "../../apps/api/src/ws";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import {
  type Json,
  type PurchasingScene,
  purchasingScene,
  tokenOf,
  type User,
} from "./helpers/purchasing";
import {
  sentSupplierOrderEmails,
  sentSupplierQuoteRequestEmails,
  setSmtpConfiguredForTests,
  setSupplierOrderEmailFails,
} from "./mocks/email";

// Who must not hear of an order or a price through a side door: share links,
// realtime hints, emails, purchase requests, stock documents and item costs.

vi.mock("../../apps/api/src/ws", async (original) => ({
  ...(await original<typeof import("../../apps/api/src/ws")>()),
  broadcastToUser: vi.fn(),
}));

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  setSmtpConfiguredForTests(true);
  setSupplierOrderEmailFails(false);
  sentSupplierOrderEmails.length = 0;
  sentSupplierQuoteRequestEmails.length = 0;
  vi.mocked(broadcastToUser).mockClear();
});

const READS = { item: ["read"], cost: ["read"], stock: ["read"] };

async function scene() {
  const s = await purchasingScene({
    apps: ["items", "purchasing", "inventory"],
  });
  const { workspaceId } = s;
  const person = async (role: string, permission: Json) => {
    await db.insert(workspaceRoleTable).values({
      workspaceId,
      role,
      permission: JSON.stringify(permission),
    });
    return addWorkspaceMember(workspaceId, role);
  };
  const purchasing = {
    purchase_order: ["read", "create", "update", "release"],
    rfq: ["read", "send"],
  };
  const buyer = await person("buyer", { ...READS, ...purchasing });
  // Sends and releases, but sees no price.
  const sender = await person("sender", {
    purchase_order: ["read", "release"],
    rfq: ["read", "send"],
  });
  const keeper = await person("keeper", READS);
  const supplierId = await s.supplier("Acme");
  const itemId = await s.item("BOLT");
  const links = `/workspace/${workspaceId}/share-links`;

  const released = async (body: Json = {}) => {
    const { id } = await s.ok(s.owner, "POST", `${s.p}/orders`, {
      supplierId,
      lines: [{ description: "Bolts", quantity: "2", unitPrice: "3" }],
      ...body,
    });
    await s.ok(s.owner, "POST", `${s.p}/orders/${id}/release`, {});
    return s.ok(s.owner, "GET", `${s.p}/orders/${id}`);
  };
  /** An order of a restricted project that the buyer is no member of. */
  const hidden = async () => {
    const { project } = await createProjectFixture({ workspaceId });
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    return {
      projectId: project.id,
      order: await released({ projectId: project.id }),
    };
  };
  const link = (as: User, recordId: string, recordType = "purchase_order") =>
    s.request(as, "POST", links, { recordType, recordId });
  return {
    ...s,
    buyer,
    sender,
    keeper,
    supplierId,
    itemId,
    links,
    released,
    hidden,
    link,
  };
}

async function draftRfq(s: PurchasingScene & { supplierId: string }) {
  return s.ok(s.owner, "POST", `${s.p}/rfqs`, {
    title: "Pins",
    lines: [{ itemId: await s.item("PIN"), quantities: ["5"] }],
    supplierIds: [s.supplierId],
  });
}

const told = () =>
  vi
    .mocked(broadcastToUser)
    .mock.calls.filter(
      ([, hint]) => (hint as Json).type === "PURCHASING_CHANGED",
    )
    .map(([userId]) => userId);

describe("an order of a project the caller can't see", () => {
  it("has no links to list, make or turn off", async () => {
    const s = await scene();
    const { order, projectId } = await s.hidden();
    const made = await s.link(s.owner, order.id);
    expect(made.status, made.text).toBe(201);
    const list = `${s.links}?recordType=purchase_order&recordId=${order.id}`;
    const asBuyer = async () => [
      (await s.request(s.buyer, "GET", list)).status,
      (await s.link(s.buyer, order.id)).status,
      (await s.request(s.buyer, "DELETE", `${s.links}/${made.json.id}`)).status,
    ];
    expect(await asBuyer()).toEqual([404, 404, 404]);
    const [row] = await db.select().from(shareLinkTable);
    expect(row?.revokedAt).toBeNull();

    await db
      .insert(projectMemberTable)
      .values({ projectId, userId: s.buyer.id, role: "buyer" });
    expect(await asBuyer()).toEqual([200, 201, 200]);
  });

  it("sends its realtime hint only to people who see the project", async () => {
    const s = await scene();
    const { order } = await s.hidden();
    vi.mocked(broadcastToUser).mockClear();
    await s.link(s.owner, order.id);
    await s.ok(s.owner, "POST", `${s.p}/orders/${order.id}/amend`, {
      reason: "Change",
    });
    await expect.poll(told).toContain(s.owner.id);
    expect(new Set(told())).toEqual(new Set([s.owner.id]));
    // One without a project reaches every reader.
    await s.released();
    await expect.poll(told).toContain(s.buyer.id);
  });

  it("is not named by the request it was made from", async () => {
    const s = await scene();
    await s.ok(s.owner, "POST", `${s.p}/requests/setup`);
    const request = await s.ok(s.owner, "POST", `${s.p}/requests`, {
      title: "Oil",
    });
    const path = `${s.p}/requests/${request.taskId}`;
    const again = { supplierId: s.supplierId };
    const order = await s.ok(s.owner, "POST", `${path}/purchase-order`, again);
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    await db
      .update(purchaseOrderTable)
      .set({ projectId: project.id })
      .where(eq(purchaseOrderTable.id, order.id));
    const open = await s.ok(s.buyer, "GET", path);
    expect(open.order).toEqual({
      id: order.id,
      number: order.number,
      status: "draft",
    });

    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, project.id));
    const list = await s.request(s.buyer, "GET", `${s.p}/requests`);
    const one = await s.request(s.buyer, "GET", path);
    const twice = await s.request(
      s.buyer,
      "POST",
      `${path}/purchase-order`,
      again,
    );
    expect(list.json.requests).toMatchObject([
      { order: null, blockedBy: "ordered" },
    ]);
    expect(one.json).toMatchObject({ order: null, blockedBy: "ordered" });
    expect(twice.status).toBe(409);
    expect(list.text + one.text + twice.text).not.toContain(order.number);
    const owner = await s.request(
      s.owner,
      "POST",
      `${path}/purchase-order`,
      again,
    );
    expect(owner.text).toContain(order.number);
  });
});

describe("the order behind something else", () => {
  async function withOrder() {
    const s = await scene();
    const { order, projectId } = await s.hidden();
    const shown = () =>
      db
        .update(projectTable)
        .set({ visibility: "open" })
        .where(eq(projectTable.id, projectId));
    return { ...s, order, shown };
  }

  it("shows on a stock document only to its readers", async () => {
    const s = await withOrder();
    const [document] = await db
      .insert(inventoryDocumentTable)
      .values({
        workspaceId: s.workspaceId,
        number: "RC-1",
        kind: "receipt",
        sourceType: "purchase_order",
        sourceId: s.order.id,
      })
      .returning();
    const base = `/inventory/${s.workspaceId}/documents`;
    const records = `/workspace/${s.workspaceId}/records/inventory_document`;
    const sources = async (as: User) => {
      const list = await s.ok(as, "GET", base);
      const one = await s.ok(as, "GET", `${base}/${document?.id}`);
      const csv = await s.request(as, "GET", `${records}/export`);
      expect(csv.status, csv.text).toBe(200);
      return [
        list.documents[0].source,
        one.source,
        csv.text.includes(s.order.number),
      ];
    };
    const source = {
      type: "purchase_order",
      id: s.order.id,
      number: s.order.number,
    };
    expect(await sources(s.owner)).toEqual([source, source, true]);
    expect(await sources(s.buyer)).toEqual([null, null, false]);
    await s.shown();
    expect(await sources(s.buyer)).toEqual([source, source, true]);
    expect(await sources(s.keeper)).toEqual([null, null, false]);
  });

  it("shows on an item's cost only to its readers, while Purchasing is on", async () => {
    const s = await withOrder();
    await db.insert(itemCostTable).values({
      workspaceId: s.workspaceId,
      itemId: s.itemId,
      unitCost: "3",
      currency: "USD",
      source: "purchase",
      sourceId: s.order.id,
    });
    const orderFor = async (as: User) =>
      (await s.ok(as, "GET", `/items/item/${s.itemId}/cost`)).cost.order;
    const order = { id: s.order.id, number: s.order.number };
    expect(await orderFor(s.owner)).toEqual(order);
    expect(await orderFor(s.buyer)).toBeNull();
    await s.shown();
    expect(await orderFor(s.buyer)).toEqual(order);
    expect(await orderFor(s.keeper)).toBeNull();
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.appKey, "purchasing"));
    expect(await orderFor(s.owner)).toBeNull();
  });
});

describe("links and prices", () => {
  it("gives no link to somebody who can't see prices, but still emails it", async () => {
    const s = await scene();
    const order = await s.released();
    expect((await s.link(s.sender, order.id)).status).toBe(403);
    expect((await s.link(s.buyer, order.id)).status).toBe(201);

    const rfq = await draftRfq(s);
    const send = (as: User, path: string) =>
      s.request(as, "POST", `${s.p}/${path}/send`, { email: true });
    const first = await send(s.sender, `rfqs/${rfq.id}`);
    expect(first.json.sent, first.text).toMatchObject([
      { supplierName: "Acme", url: null, email: { status: "sent" } },
    ]);
    const [sent] = first.json.sent;
    const second = await send(s.sender, `quotes/${sent.quoteId}`);
    expect(second.json.sent, second.text).toMatchObject([{ url: null }]);
    expect(first.text + second.text).not.toContain("/supplier-quote/");
    expect(sentSupplierQuoteRequestEmails).toHaveLength(2);
    for (const { data } of sentSupplierQuoteRequestEmails) {
      expect(String(data.url)).toContain("/supplier-quote/");
    }
    expect(
      (await s.link(s.sender, sent.quoteId, "supplier_quote")).status,
    ).toBe(403);
    const third = await send(s.buyer, `quotes/${sent.quoteId}`);
    expect(third.json.sent[0].url).toContain("/supplier-quote/");
  });

  it("refuses a link for a quote of a supplier not in use", async () => {
    const s = await scene();
    const rfq = await draftRfq(s);
    const { sent } = await s.ok(s.owner, "POST", `${s.p}/rfqs/${rfq.id}/send`, {
      email: false,
    });
    for (const status of ["inactive", "rejected"] as const) {
      await db
        .update(supplierTable)
        .set({ status })
        .where(eq(supplierTable.id, s.supplierId));
      const res = await s.link(s.owner, sent[0].quoteId, "supplier_quote");
      expect(res.status, status).toBe(422);
    }
    expect(await db.$count(shareLinkTable)).toBe(1);
  });

  it("stops every link of an order that is cancelled, also once reopened", async () => {
    const s = await scene();
    const order = await s.released();
    const { json } = await s.link(s.owner, order.id);
    const open = () =>
      s.request(null, "GET", "/public-supplier/order", undefined, {
        "X-Share-Token": tokenOf(json.url),
      });
    expect((await open()).status).toBe(200);
    const act = (action: string) =>
      s.ok(s.owner, "POST", `${s.p}/orders/${order.id}/${action}`, {});
    await act("cancel");
    await act("reopen");
    await act("release");
    expect((await open()).status).toBe(404);
  });

  it("confirms only the revision the supplier read", async () => {
    const s = await scene();
    const order = await s.released();
    const { json } = await s.link(s.owner, order.id);
    const headers = { "X-Share-Token": tokenOf(json.url) };
    const page = () =>
      s.ok(null, "GET", "/public-supplier/order", undefined, headers);
    const confirm = (revision?: number) =>
      s.request(
        null,
        "POST",
        "/public-supplier/order/confirm",
        { name: "Dana", revision },
        headers,
      );
    const read = (await page()).revision;
    await s.ok(s.owner, "POST", `${s.p}/orders/${order.id}/amend`, {
      reason: "More",
    });
    await s.ok(s.owner, "POST", `${s.p}/orders/${order.id}/release`, {});
    expect((await confirm()).status).toBe(400);
    expect((await confirm(read)).status).toBe(409);
    const now = await page();
    expect(now).toMatchObject({ revision: read + 1, confirmedAt: null });
    expect((await confirm(now.revision)).status).toBe(200);
  });
});

describe("mail", () => {
  it("shares one hourly budget between orders and quote requests", async () => {
    const s = await scene();
    const order = await s.released();
    const rfq = await draftRfq(s);
    const mail = (key: string, to: string) =>
      s.request(s.owner, "POST", `${s.p}/orders/${order.id}/email`, {
        to: [to],
        subject: "Our order",
        message: "Please confirm.",
        idempotencyKey: key,
      });
    for (let i = 0; i < 198; i++) await limitSupplierEmails(s.workspaceId);
    expect((await mail("budget-mail-1", "a@acme.example")).status).toBe(200);
    // The same key again sends nothing and costs nothing.
    expect((await mail("budget-mail-1", "a@acme.example")).status).toBe(200);
    const asked = await s.ok(s.owner, "POST", `${s.p}/rfqs/${rfq.id}/send`, {
      email: true,
    });
    expect(asked.sent[0].email.status).toBe("sent");

    const over = await mail("budget-mail-2", "b@acme.example");
    expect(over.status).toBe(429);
    expect(over.headers.get("retry-after")).toBeTruthy();
    const quote = await s.ok(
      s.owner,
      "POST",
      `${s.p}/quotes/${asked.sent[0].quoteId}/send`,
      { email: true },
    );
    expect(quote.sent[0].email.status).toBe("failed");
    expect(sentSupplierOrderEmails).toHaveLength(1);
    const after = await s.ok(s.owner, "GET", `${s.p}/orders/${order.id}`);
    expect(after.sentTo).toBe("a@acme.example");
  });
});

describe("a supplier's answer", () => {
  it("is told only to a buyer who still reads quotes", async () => {
    const s = await scene();
    const rfq = await draftRfq(s);
    const { sent } = await s.ok(s.owner, "POST", `${s.p}/rfqs/${rfq.id}/send`, {
      email: false,
    });
    const decline = () =>
      s.ok(
        null,
        "POST",
        "/public-supplier/quote/decline",
        { name: "Sam" },
        { "X-Share-Token": tokenOf(sent[0].url) },
      );
    await decline();
    expect(await db.$count(notificationTable)).toBe(1);
    await db
      .update(workspaceUserTable)
      .set({ role: "viewer" })
      .where(eq(workspaceUserTable.userId, s.owner.id));
    await db.delete(notificationTable);
    await decline();
    expect(await db.$count(notificationTable)).toBe(0);
  });
});
