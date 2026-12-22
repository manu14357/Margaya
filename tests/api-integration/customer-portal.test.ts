import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  assetTable,
  customerSharedFileTable,
  customerTable,
  inventoryDocumentTable,
  projectTable,
  recordAttachmentTable,
  salesInvoiceTable,
  type salesOrderTable,
  salesQuoteTable,
  serviceUnitTable,
  shareLinkTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import type { QuoteSnapshot } from "../../apps/api/src/sales-quote/snapshot";
import { putPrivateObject } from "../../apps/api/src/storage/s3";
import { shiftDate } from "../../apps/api/src/utils/calendar-date";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { resetTestDatabase } from "./helpers/database";
import { type Json, tokenOf } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// The portal is opened by people outside: what it shows of one customer, and
// everything that must never be on it.

let storageDir = "";

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  storageDir = await mkdtemp(path.join(tmpdir(), "margaya-portal-"));
  vi.stubEnv("MARGAYA_LOCAL_STORAGE", "true");
  vi.stubEnv("MARGAYA_STORAGE_DIR", storageDir);
  vi.stubEnv("S3_ENDPOINT", "");
  vi.stubEnv("S3_BUCKET", "");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(storageDir, { recursive: true, force: true });
});

const DAY = 24 * 60 * 60 * 1000;
const linksPath = (workspaceId: string) =>
  `/workspace/${workspaceId}/share-links`;

async function scene(options?: Parameters<typeof sellingScene>[0]) {
  const s = await sellingScene(options);
  const { workspaceId } = s;
  const customerId = await s.customer("Acme");
  const rivalId = await s.customer("Rival");
  const link = async (body: Json = {}) => {
    const made = await s.ok(s.owner, "POST", linksPath(workspaceId), {
      recordType: "customer",
      recordId: customerId,
      ...body,
    });
    return { id: made.id as string, token: tokenOf(made.url) };
  };
  const open = (token: string, rest = "") =>
    s.request(null, "GET", `/public-customer/portal${rest}`, undefined, {
      "x-share-token": token,
    });
  const file = async (
    recordType: string,
    recordId: string,
    name: string,
    {
      type = "application/pdf",
      owner = customerId,
      share = true,
      storedType = type,
    } = {},
  ) => {
    const objectKey = `test/${name}`;
    await putPrivateObject(
      objectKey,
      new TextEncoder().encode(name),
      storedType,
    );
    const [row] = await db
      .insert(recordAttachmentTable)
      .values({
        workspaceId,
        recordType,
        recordId,
        objectKey,
        fileName: name,
        mimeType: type,
        size: name.length,
      })
      .returning();
    if (!share) return { fileId: row?.id ?? "", sharedId: "" };
    const [mark] = await db
      .insert(customerSharedFileTable)
      .values({
        workspaceId,
        customerId: owner,
        recordType,
        recordId,
        fileKind: "record_file",
        fileId: row?.id ?? "",
      })
      .returning();
    return { fileId: row?.id ?? "", sharedId: mark?.id ?? "" };
  };
  const quote = async (
    number: string,
    values: Partial<typeof salesQuoteTable.$inferInsert> = {},
  ) => {
    const snapshot: QuoteSnapshot = {
      version: 1,
      number,
      revision: 1,
      quoteDate: "2026-12-01",
      expiresOn: null,
      reference: "RFQ-5",
      currency: "USD",
      taxPercent: "8.25",
      terms: null,
      customerNotes: null,
      customer: { id: customerId, number: "CU-Acme", name: "Acme" },
      contact: null,
      billTo: null,
      shipTo: null,
      owner: { name: "INTERNAL-OWNER", email: "internal@us.example" },
      lines: [
        {
          id: "INTERNAL-LINE-ID",
          kind: "item",
          itemId: "INTERNAL-ITEM-ID",
          itemNumber: "PN-1",
          description: "Quoted bracket",
          customerPartNumber: null,
          unitId: null,
          unitCode: "pcs",
          noQuote: false,
          note: null,
          breaks: [
            {
              id: "INTERNAL-BREAK-ID",
              quantity: "100",
              unitPrice: "77.77",
              discountPercent: "0",
              priceSource: "INTERNAL-PRICE-SOURCE",
              amount: "7777",
              leadTimeDays: 5,
            },
          ],
        },
      ],
    };
    await db.insert(salesQuoteTable).values({
      workspaceId,
      customerId,
      number,
      revision: 1,
      status: "sent",
      sentAt: new Date(),
      currency: "USD",
      internalNotes: "INTERNAL-QUOTE-NOTE",
      snapshot,
      ...values,
    });
  };
  return { ...s, customerId, rivalId, link, open, file, quote };
}

/** Every key anywhere in the answer. */
function keysOf(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const entry of value) keysOf(entry, found);
  else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      found.add(key);
      keysOf(entry, found);
    }
  }
  return found;
}

describe("what the portal shows", () => {
  it("lists this customer's business and nothing private, no price", async () => {
    const s = await scene();
    const order = await s.newOrder(
      s.customerId,
      [
        {
          description: "Bracket",
          quantity: "10",
          unitPrice: "33.33",
          shipped: "4",
        },
      ],
      { status: "partly_shipped", internalNotes: "INTERNAL-ORDER-NOTE" },
    );
    await db.insert(inventoryDocumentTable).values([
      {
        workspaceId: s.workspaceId,
        number: "SHP-1",
        kind: "shipment",
        status: "posted",
        sourceType: "sales_order",
        sourceId: order.id,
        postingDate: "2026-12-02",
        carrier: "Road Freight",
        trackingNumber: "TRACK-1",
        notes: "INTERNAL-SHIPMENT-NOTE",
      },
      {
        workspaceId: s.workspaceId,
        number: "SHP-DRAFT",
        kind: "shipment",
        status: "draft",
        sourceType: "sales_order",
        sourceId: order.id,
      },
    ]);
    await s.quote("QT-SENT");
    const project = await s.project();
    const [unit] = await db
      .insert(serviceUnitTable)
      .values({
        workspaceId: s.workspaceId,
        customerId: s.customerId,
        name: "Pump 3",
        serialNumber: "SN-9",
        notes: "INTERNAL-UNIT-NOTE",
      })
      .returning();
    const job = await s.job(s.customerId, project.id, {
      unitId: unit?.id,
      customerReference: "Their ref",
      customerMessage: "We start on Monday",
      problem: "INTERNAL-PROBLEM",
      findings: "INTERNAL-FINDINGS",
      resolution: "INTERNAL-RESOLUTION",
      holdReason: "INTERNAL-HOLD",
    });
    const shared = await s.file("sales_order", order.id, "drawing.pdf");
    await s.file("sales_order", order.id, "INTERNAL-FILE.pdf", {
      share: false,
    });

    const { token } = await s.link();
    const res = await s.open(token);
    expect(res.status, res.text).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const page = res.json;
    expect(page).toMatchObject({
      customerName: "Acme",
      pricesShown: false,
      orders: [
        {
          number: order.number,
          status: "partly_shipped",
          customerPo: "PO-77",
          currency: null,
          total: null,
          lines: [
            {
              description: "Bracket",
              quantity: "10",
              shippedQuantity: "4",
              amount: null,
            },
          ],
          shipments: [
            {
              number: "SHP-1",
              shippedOn: "2026-12-02",
              carrier: "Road Freight",
              trackingNumber: "TRACK-1",
            },
          ],
        },
      ],
      quotes: [
        {
          number: "QT-SENT",
          currency: null,
          lines: [
            {
              itemNumber: "PN-1",
              quantities: [{ quantity: "100", amount: null }],
            },
          ],
        },
      ],
      jobs: [
        {
          number: job.number,
          status: "open",
          message: "We start on Monday",
          unitName: "Pump 3",
          serialNumber: "SN-9",
        },
      ],
      files: [{ id: shared.sharedId, name: "drawing.pdf", type: "pdf" }],
    });
    for (const secret of [
      "INTERNAL",
      "TAX-OF-THE-CUSTOMER",
      "bo@customer.example",
      "33.33",
      "333.3",
      "77.77",
      "7777",
      "8.25",
      "SHP-DRAFT",
      s.owner.name,
      s.owner.email,
      s.workspaceId,
      s.customerId,
      order.id,
      job.id,
      shared.fileId,
    ]) {
      expect(res.text).not.toContain(secret);
    }
    // A new field on the page is a decision, not an accident.
    expect([...keysOf(page)].sort()).toEqual(
      [
        "about address amount carrier closedShort company completedAt currency",
        "customerName customerPartNumber customerPo",
        "customerReference description email estimateWaiting expiresOn files id",
        "invoices itemNumber jobs kind lines message name number openedAt orderDate",
        "orders phone pricesShown promisedDate quantities quantity quotes",
        "reference revision sentAt serialNumber sharedAt shipments shippedOn",
        "shippedQuantity size status total trackingNumber type unitCode",
        "unitName website",
      ]
        .join(" ")
        .split(" ")
        .sort(),
    );
  });

  it("shows prices only on a link made to show them", async () => {
    const s = await scene();
    await s.newOrder(s.customerId, [{ quantity: "2", unitPrice: "10" }]);
    await s.quote("QT-1");
    const page = (await s.open((await s.link({ showPrices: true })).token))
      .json;
    expect(page.pricesShown).toBe(true);
    expect(page.orders[0]).toMatchObject({
      currency: "USD",
      total: "21.65",
      lines: [{ amount: "20" }],
    });
    expect(page.quotes[0].lines[0].quantities[0].amount).toBe("7777");
  });

  it("lists sent and overdue invoices only on a link that shows prices", async () => {
    const s = await scene();
    const today = await workspaceToday(s.workspaceId);
    const line = { description: "Repair", quantity: "1", unitPrice: "100" };
    const late = await s.sent({ customerId: s.customerId, lines: [line] });
    await db
      .update(salesInvoiceTable)
      .set({
        invoiceDate: shiftDate(today, -40),
        dueDate: shiftDate(today, -10),
      })
      .where(eq(salesInvoiceTable.id, late));
    await s.sent({ customerId: s.customerId, lines: [line] });
    // Neither a draft, a paid one nor another customer's.
    await s.draft({ customerId: s.customerId, lines: [line] });
    const paid = await s.sent({ customerId: s.customerId, lines: [line] });
    expect((await s.act(paid, "pay", { paidOn: today })).status).toBe(200);
    await s.sent({ customerId: s.rivalId, lines: [line] });

    const plain = (await s.open((await s.link()).token)).json;
    expect(plain.invoices).toEqual([]);

    const page = (await s.open((await s.link({ showPrices: true })).token))
      .json;
    expect(page.invoices).toHaveLength(2);
    const [first, second] = page.invoices;
    const lateNumber = (await s.get(late)).number;
    expect(first).toMatchObject({
      number: lateNumber,
      overdue: true,
      currency: "USD",
    });
    expect(second.overdue).toBe(false);
    expect(Object.keys(first).sort()).toEqual(
      [
        "currency",
        "customerPo",
        "dueDate",
        "invoiceDate",
        "number",
        "orderNumber",
        "overdue",
        "total",
      ].sort(),
    );
    expect(JSON.stringify(page.invoices)).not.toContain(late);
  });

  it("shows no invoices when the link's maker may not read them", async () => {
    const s = await scene();
    await s.sent({
      customerId: s.customerId,
      lines: [{ description: "Repair", quantity: "1", unitPrice: "100" }],
    });
    const seller = await s.role("seller", {
      customer: ["read", "share"],
      sales_order: ["read"],
      sales_price: ["read"],
    });
    const made = await s.ok(seller, "POST", linksPath(s.workspaceId), {
      recordType: "customer",
      recordId: s.customerId,
      showPrices: true,
    });
    const page = (await s.open(tokenOf(made.url))).json;
    expect(page.pricesShown).toBe(true);
    expect(page.invoices).toEqual([]);
  });

  it("leaves out drafts, cancelled and old ones, and other customers", async () => {
    const s = await scene();
    const line = [{ quantity: "1", unitPrice: "1" }];
    const at = async (
      number: string,
      values: Partial<typeof salesOrderTable.$inferInsert>,
      customerId = s.customerId,
    ) => s.newOrder(customerId, line, { number, ...values });
    await at("SO-OPEN", { status: "open" });
    await at("SO-NEW", { status: "closed", closedAt: new Date() });
    await at("SO-DRAFT", { status: "draft", confirmedAt: null });
    await at("SO-CANCELLED", { status: "cancelled" });
    await at("SO-OLD", {
      status: "closed",
      closedAt: new Date(Date.now() - 200 * DAY),
    });
    await at("SO-RIVAL", { status: "open" }, s.rivalId);

    const today = await workspaceToday(s.workspaceId);
    await s.quote("QT-OPEN", { expiresOn: today });
    await s.quote("QT-DRAFT", { status: "draft" });
    await s.quote("QT-LOST", { status: "lost" });
    await s.quote("QT-OVER", { expiresOn: shiftDate(today, -1) });
    await s.quote("QT-RIVAL", { customerId: s.rivalId });

    const project = await s.project();
    const gone = await s.project();
    const mine = await s.job(s.customerId, project.id);
    await s.job(s.customerId, project.id, { status: "cancelled" });
    await s.job(s.rivalId, project.id);
    await s.job(s.customerId, gone.id);
    await db
      .update(projectTable)
      .set({ deletedAt: new Date() })
      .where(eq(projectTable.id, gone.id));

    const page = (await s.open((await s.link()).token)).json;
    const numbers = (rows: Json[]) => rows.map((row) => row.number).sort();
    expect(numbers(page.orders)).toEqual(["SO-NEW", "SO-OPEN"]);
    expect(numbers(page.quotes)).toEqual(["QT-OPEN"]);
    expect(numbers(page.jobs)).toEqual([mine.number]);
  });

  it("drops the part of an app that is off, and everything with both", async () => {
    const s = await scene();
    const order = await s.newOrder(s.customerId, [
      { quantity: "1", unitPrice: "1" },
    ]);
    const onOrder = await s.file("sales_order", order.id, "order.pdf");
    await s.job(s.customerId, (await s.project()).id);
    const { token } = await s.link();
    await s.appOff("sales");
    const page = (await s.open(token)).json;
    expect([page.orders, page.quotes, page.files]).toEqual([[], [], []]);
    expect(page.jobs).toHaveLength(1);
    expect((await s.open(token, `/files/${onOrder.sharedId}`)).status).toBe(
      404,
    );
    await s.appOff("service");
    expect((await s.open(token)).status).toBe(404);
  });
});

describe("what its maker may read", () => {
  it("shows only what the link's maker may still read, and nothing once they can't share", async () => {
    const s = await scene();
    const order = await s.newOrder(s.customerId, [
      { quantity: "1", unitPrice: "1" },
    ]);
    const onOrder = await s.file("sales_order", order.id, "order.pdf");
    await s.quote("QT-1");
    const open = await s.project();
    const restricted = await s.project();
    await db
      .update(projectTable)
      .set({ visibility: "restricted" })
      .where(eq(projectTable.id, restricted.id));
    const seen = await s.job(s.customerId, open.id);
    const unseen = await s.job(s.customerId, restricted.id);
    const onSeen = await s.file("service_job", seen.id, "seen.pdf");
    const onUnseen = await s.file("service_job", unseen.id, "unseen.pdf");
    const invoiceId = await s.draft({ customerId: s.customerId });
    const onInvoice = await s.file("sales_invoice", invoiceId, "invoice.pdf");
    const rights = {
      customer: ["read", "share"],
      sales_quote: ["read"],
      service_job: ["read"],
    };
    const sharer = await s.role("sharer", rights);
    const setRights = (permission: Record<string, string[]>) =>
      db
        .update(workspaceRoleTable)
        .set({ permission: JSON.stringify(permission) })
        .where(
          and(
            eq(workspaceRoleTable.workspaceId, s.workspaceId),
            eq(workspaceRoleTable.role, "sharer"),
          ),
        );
    const made = await s.ok(sharer, "POST", linksPath(s.workspaceId), {
      recordType: "customer",
      recordId: s.customerId,
    });
    const token = tokenOf(made.url);
    const numbers = (rows: Json[]) => rows.map((row) => row.number);
    const names = (rows: Json[]) => rows.map((row) => row.name);
    const fileStatus = async (id: string) =>
      (await s.open(token, `/files/${id}`)).status;

    // No orders, and no job or file in a project hidden from the maker.
    let page = (await s.open(token)).json;
    expect(numbers(page.orders)).toEqual([]);
    expect(numbers(page.quotes)).toEqual(["QT-1"]);
    expect(numbers(page.jobs)).toEqual([seen.number]);
    expect(names(page.files)).toEqual(["seen.pdf"]);
    expect(await fileStatus(onOrder.sharedId)).toBe(404);
    expect(await fileStatus(onUnseen.sharedId)).toBe(404);
    expect(await fileStatus(onInvoice.sharedId)).toBe(404);
    expect(await fileStatus(onSeen.sharedId)).toBe(200);
    // The owner's link has all of it.
    const everything = (await s.open((await s.link()).token)).json;
    expect(numbers(everything.orders)).toEqual([order.number]);
    expect(numbers(everything.jobs).sort()).toEqual(
      [seen.number, unseen.number].sort(),
    );
    expect(names(everything.files).sort()).toEqual(
      ["invoice.pdf", "order.pdf", "seen.pdf", "unseen.pdf"].sort(),
    );

    // Rights taken away later count at once.
    await setRights({ customer: ["read", "share"], sales_quote: ["read"] });
    page = (await s.open(token)).json;
    expect([page.orders, page.jobs, page.files]).toEqual([[], [], []]);
    expect(numbers(page.quotes)).toEqual(["QT-1"]);
    expect(await fileStatus(onSeen.sharedId)).toBe(404);

    // No longer allowed to share the customer, or gone: the neutral 404.
    const unknown = await s.open("A".repeat(43));
    const dead = async () => {
      const res = await s.open(token);
      expect([res.status, res.text]).toEqual([404, unknown.text]);
      expect(await fileStatus(onSeen.sharedId)).toBe(404);
    };
    await setRights({ customer: ["read"], sales_quote: ["read"] });
    await dead();
    await setRights(rights);
    expect((await s.open(token)).status).toBe(200);
    await db
      .delete(workspaceUserTable)
      .where(eq(workspaceUserTable.userId, sharer.id));
    await dead();
  });

  it("drops prices its maker may no longer see", async () => {
    const s = await scene();
    await s.newOrder(s.customerId, [{ quantity: "2", unitPrice: "10" }]);
    const pricer = await s.role("pricer", {
      customer: ["read", "share"],
      sales_order: ["read"],
      sales_price: ["read"],
    });
    const made = await s.ok(pricer, "POST", linksPath(s.workspaceId), {
      recordType: "customer",
      recordId: s.customerId,
      showPrices: true,
    });
    const token = tokenOf(made.url);
    expect((await s.open(token)).json.orders[0].total).toBe("21.65");
    await db
      .update(workspaceRoleTable)
      .set({
        permission: JSON.stringify({
          customer: ["read", "share"],
          sales_order: ["read"],
        }),
      })
      .where(eq(workspaceRoleTable.role, "pricer"));
    const page = (await s.open(token)).json;
    expect(page.pricesShown).toBe(false);
    expect(page.orders[0].total).toBeNull();
  });
});

describe("files", () => {
  it("answers 503 with Retry-After while storage is down, 404 when the file is gone (P5-14)", async () => {
    const s = await scene();
    const gone = await s.file("customer", s.customerId, "gone.pdf");
    const kept = await s.file("customer", s.customerId, "kept.pdf");
    const { token } = await s.link();
    await rm(path.join(storageDir, "test", "gone.pdf"));
    const missing = await s.open(token, `/files/${gone.sharedId}`);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("retry-after")).toBeNull();
    // Storage that doesn't answer: nothing listens on the discard port.
    vi.stubEnv("S3_ENDPOINT", "http://127.0.0.1:9");
    vi.stubEnv("S3_BUCKET", "a-down");
    vi.stubEnv("S3_ACCESS_KEY_ID", "a-key");
    vi.stubEnv("S3_SECRET_ACCESS_KEY", "a-secret");
    const down = await s.open(token, `/files/${kept.sharedId}`);
    expect(down.status).toBe(503);
    expect(down.headers.get("retry-after")).toBe("30");
    expect(down.text).toContain("try again");
    expect(down.text).not.toContain("127.0.0.1");
  });

  it("serves a shared file as a download that can't run", async () => {
    const s = await scene();
    const { sharedId } = await s.file("customer", s.customerId, "photo.png", {
      type: "image/png",
    });
    const { token } = await s.link();
    const res = await s.open(token, `/files/${sharedId}`);
    expect(res.status).toBe(200);
    expect(res.text).toBe("photo.png");
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const policy = res.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy.split(";").map((part) => part.trim())).toContain("sandbox");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("serves nothing that isn't shared with this customer, or isn't safe", async () => {
    const s = await scene();
    const { token } = await s.link();
    const refused = async (id: string) => {
      const res = await s.open(token, `/files/${id}`);
      expect(res.status, id).toBe(404);
    };
    const unshared = await s.file("customer", s.customerId, "secret.pdf", {
      share: false,
    });
    await refused(unshared.fileId);
    const rival = await s.file("customer", s.rivalId, "rival.pdf", {
      owner: s.rivalId,
    });
    await refused(rival.sharedId);
    // Marked for us by a bad row, yet the record is the other customer's.
    const crossed = await s.file("customer", s.rivalId, "crossed.pdf");
    await refused(crossed.sharedId);
    const html = await s.file("customer", s.customerId, "page.html", {
      type: "text/html",
    });
    await refused(html.sharedId);
    const svg = await s.file("customer", s.customerId, "draw.svg", {
      type: "image/svg+xml",
    });
    await refused(svg.sharedId);
    // Called a PDF at upload, but the store holds a page.
    const disguised = await s.file("customer", s.customerId, "fake.pdf", {
      storedType: "text/html",
    });
    await refused(disguised.sharedId);

    // A unit sold on to another customer takes its files along.
    const [unit] = await db
      .insert(serviceUnitTable)
      .values({
        workspaceId: s.workspaceId,
        customerId: s.customerId,
        name: "Pump",
      })
      .returning();
    const manual = await s.file("service_unit", unit?.id ?? "", "manual.pdf");
    expect((await s.open(token, `/files/${manual.sharedId}`)).status).toBe(200);
    await db
      .update(serviceUnitTable)
      .set({ customerId: s.rivalId })
      .where(eq(serviceUnitTable.id, unit?.id ?? ""));
    await refused(manual.sharedId);

    const names = (await s.open(token)).json.files.map((f: Json) => f.name);
    expect(names).toEqual(["fake.pdf"]);

    // No longer shared: gone at once.
    const shared = await s.file("customer", s.customerId, "terms.pdf");
    expect((await s.open(token, `/files/${shared.sharedId}`)).status).toBe(200);
    await db
      .delete(customerSharedFileTable)
      .where(eq(customerSharedFileTable.id, shared.sharedId));
    await refused(shared.sharedId);
  });

  it("serves a job's attachment only while the job's project is there", async () => {
    const s = await scene();
    const project = await s.project();
    const job = await s.job(s.customerId, project.id);
    await putPrivateObject(
      "test/report",
      new TextEncoder().encode("report"),
      "application/pdf",
    );
    const [asset] = await db
      .insert(assetTable)
      .values({
        workspaceId: s.workspaceId,
        projectId: project.id,
        taskId: job.taskId,
        objectKey: "test/report",
        filename: "report.pdf",
        mimeType: "application/pdf",
        size: 6,
        kind: "file",
        surface: "attachment",
        createdBy: s.owner.id,
      })
      .returning();
    const [mark] = await db
      .insert(customerSharedFileTable)
      .values({
        workspaceId: s.workspaceId,
        customerId: s.customerId,
        recordType: "service_job",
        recordId: job.id,
        fileKind: "task_attachment",
        fileId: asset?.id ?? "",
      })
      .returning();
    const { token } = await s.link();
    expect((await s.open(token, `/files/${mark?.id}`)).text).toBe("report");
    await db
      .update(projectTable)
      .set({ deletedAt: new Date() })
      .where(eq(projectTable.id, project.id));
    expect((await s.open(token, `/files/${mark?.id}`)).status).toBe(404);
  });
});

describe("sharing a file with the customer", () => {
  it("puts it on the portal and takes it off, for who may share", async () => {
    const s = await scene();
    const { token } = await s.link();
    const files = `/customers/${s.workspaceId}/shared-files`;
    const { fileId } = await s.file("customer", s.customerId, "terms.pdf", {
      share: false,
    });
    const body = {
      customerId: s.customerId,
      recordType: "customer",
      recordId: s.customerId,
      fileKind: "record_file",
      fileId,
    };
    const share = (as: typeof s.owner, change: Json = {}) =>
      s.request(as, "POST", files, { ...body, ...change });
    const listed = async (as: typeof s.owner, customerId = s.customerId) =>
      (await s.ok(as, "GET", `${files}?customerId=${customerId}`))
        .files as Json[];
    const onPortal = async () =>
      (await s.open(token)).json.files.map((file: Json) => file.name);

    // A member works with customers but gives nothing out.
    for (const person of [s.viewer, s.member]) {
      expect((await share(person)).status).toBe(403);
    }
    expect([403, 404]).toContain((await share(s.stranger)).status);
    expect(await onPortal()).toEqual([]);

    const shared = await share(s.owner);
    expect(shared.status, shared.text).toBe(200);
    const [mark] = shared.json.files as Json[];
    expect(shared.json.files).toHaveLength(1);
    expect(mark).toMatchObject({
      customerId: s.customerId,
      recordType: "customer",
      fileKind: "record_file",
      fileId,
      fileName: "terms.pdf",
      mimeType: "application/pdf",
      sharedBy: { id: s.owner.id },
    });
    // Twice is once.
    expect((await share(s.owner)).json.files).toHaveLength(1);
    expect((await listed(s.viewer)).map((file) => file.id)).toEqual([mark?.id]);
    expect(await listed(s.owner, s.rivalId)).toEqual([]);
    expect(await onPortal()).toEqual(["terms.pdf"]);

    const one = `${files}/${mark?.id}`;
    expect((await s.request(s.member, "DELETE", one)).status).toBe(403);
    for (const method of ["GET", "DELETE"]) {
      const path =
        method === "GET" ? `${files}?customerId=${s.customerId}` : one;
      expect([403, 404]).toContain(
        (await s.request(s.stranger, method, path)).status,
      );
    }
    expect(await s.ok(s.owner, "DELETE", one)).toEqual({
      id: mark?.id,
      deleted: true,
    });
    expect((await s.request(s.owner, "DELETE", one)).status).toBe(404);
    expect(await listed(s.owner)).toEqual([]);
    expect(await onPortal()).toEqual([]);
    // The file itself stays on its record.
    expect(
      await db
        .select()
        .from(recordAttachmentTable)
        .where(eq(recordAttachmentTable.id, fileId)),
    ).toHaveLength(1);
  });

  it("takes only a picture or PDF of the customer's own record", async () => {
    const s = await scene();
    const files = `/customers/${s.workspaceId}/shared-files`;
    const page = await s.file("customer", s.customerId, "page.html", {
      type: "text/html",
      share: false,
    });
    const theirs = await s.file("customer", s.rivalId, "rival.pdf", {
      share: false,
    });
    const order = await s.newOrder(s.rivalId, [
      { quantity: "1", unitPrice: "1" },
    ]);
    const own = { recordType: "customer", recordId: s.customerId };
    for (const [change, status] of [
      [{ ...own, fileId: page.fileId }, 400],
      [{ ...own, fileId: theirs.fileId }, 404],
      [{ ...own, recordId: s.rivalId, fileId: theirs.fileId }, 404],
      [
        {
          recordType: "sales_order",
          recordId: order.id,
          fileId: theirs.fileId,
        },
        404,
      ],
      [{ ...own, customerId: "nope", fileId: page.fileId }, 404],
      [{ ...own, recordType: "supplier", fileId: page.fileId }, 400],
    ] as const) {
      const res = await s.request(s.owner, "POST", files, {
        customerId: s.customerId,
        fileKind: "record_file",
        ...change,
      });
      expect(res.status, `${JSON.stringify(change)} ${res.text}`).toBe(status);
    }
    expect(await db.select().from(customerSharedFileTable)).toEqual([]);
  });
});

describe("the link", () => {
  it("answers one neutral 404 for anything but a live portal link", async () => {
    const s = await scene();
    const { token, id } = await s.link();
    const order = await s.newOrder(s.customerId, [
      { quantity: "1", unitPrice: "1" },
    ]);
    const wrongKind = await s.link({
      recordType: "sales_order",
      recordId: order.id,
    });
    const unknown = await s.open("A".repeat(43));
    expect(unknown.status).toBe(404);
    const same = async (asked: string) => {
      const res = await s.open(asked);
      expect([res.status, res.text]).toEqual([404, unknown.text]);
    };
    await same("");
    await same(wrongKind.token);

    const customer = (status: "active" | "inactive") =>
      db
        .update(customerTable)
        .set({ status })
        .where(eq(customerTable.id, s.customerId));
    await customer("inactive");
    await same(token);
    await customer("active");
    expect((await s.open(token)).status).toBe(200);

    const dates = (expiresAt: Date) =>
      db
        .update(shareLinkTable)
        .set({ expiresAt })
        .where(eq(shareLinkTable.id, id));
    await dates(new Date(Date.now() - 1000));
    await same(token);
    await dates(new Date(Date.now() + DAY));
    expect((await s.open(token)).status).toBe(200);

    await s.ok(s.owner, "DELETE", `${linksPath(s.workspaceId)}/${id}`);
    await same(token);
  });

  it("is made by who may share customers, with prices only by who sees them", async () => {
    const s = await scene();
    const seller = await s.role("seller", {
      customer: ["read", "share"],
      sales_order: ["read"],
    });
    const reader = await s.role("reader", { customer: ["read"] });
    const body = { recordType: "customer", recordId: s.customerId };
    const make = (as: typeof seller, more: Json = {}) =>
      s.request(as, "POST", linksPath(s.workspaceId), { ...body, ...more });
    expect((await make(reader)).status).toBe(403);
    expect((await make(s.viewer)).status).toBe(403);
    expect((await make(s.stranger)).status).toBe(403);
    expect((await make(seller, { showPrices: true })).status).toBe(403);
    expect((await make(seller)).status).toBe(201);
    expect((await make(s.owner, { showPrices: true })).status).toBe(201);

    await db
      .update(customerTable)
      .set({ status: "inactive" })
      .where(eq(customerTable.id, s.customerId));
    expect((await make(s.owner)).status).toBe(422);
  });

  it("counts visits, and never gives the link again", async () => {
    const s = await scene();
    const { token } = await s.link({ showPrices: true, expiresInDays: 7 });
    // Two looks within minutes are one visit.
    await s.open(token);
    await s.open(token);
    const list = await s.request(
      s.owner,
      "GET",
      `${linksPath(s.workspaceId)}?recordType=customer&recordId=${s.customerId}`,
    );
    expect(list.json.links).toMatchObject([
      {
        kind: "portal",
        openCount: 1,
        showPrices: true,
        recipientName: "Bo Buyer",
      },
    ]);
    expect(list.text).not.toContain(token);
  });
});
