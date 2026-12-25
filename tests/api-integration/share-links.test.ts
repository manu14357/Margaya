import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db from "../../apps/api/src/database";
import {
  notificationTable,
  purchaseOrderRevisionTable,
  purchaseOrderTable,
  recordEventTable,
  shareLinkTable,
  supplierQuoteTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import {
  loadOrder,
  loadOrderLines,
} from "../../apps/api/src/purchase-order/core";
import { createPurchaseOrder } from "../../apps/api/src/purchase-order/create";
import { buildSnapshot } from "../../apps/api/src/purchase-order/snapshot";
import { runWrite } from "../../apps/api/src/rfq/run";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import { withoutIds } from "./helpers/leaks";
import {
  type Json,
  type PurchasingScene,
  purchasingScene,
  tokenOf,
} from "./helpers/purchasing";

// What someone with, or without, a link can see and do. Nobody is signed in
// below unless the call names a person.

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
});

const QUOTE = "/public-supplier/quote";
const ORDER = "/public-supplier/order";
const UNAVAILABLE = "This link isn't available";

async function scene() {
  const s = await purchasingScene();
  const itemId = await s.item("BOLT");
  const alpha = await s.supplier("Alpha");
  const beta = await s.supplier("Beta");
  const rfq = await s.ok(s.owner, "POST", `${s.p}/rfqs`, {
    title: "Fasteners",
    internalNotes: "INTERNAL-TARGET",
    supplierNotes: "For everyone",
    lines: [{ itemId, quantities: ["10", "100"], note: "Zinc" }],
    supplierIds: [alpha, beta],
  });
  const { sent } = await s.ok(s.owner, "POST", `${s.p}/rfqs/${rfq.id}/send`, {
    email: false,
  });
  const of = (name: string): Json =>
    sent.find((row: Json) => row.supplierName === name);
  return { ...s, itemId, alpha, rfq, of };
}

const open = (s: PurchasingScene, token: string | null, path = QUOTE) =>
  s.request(
    null,
    "GET",
    path,
    undefined,
    token === null ? {} : { "X-Share-Token": token },
  );

const send = (s: PurchasingScene, token: string, body: unknown, path = QUOTE) =>
  s.request(null, "POST", path, body, { "X-Share-Token": token });

async function answerBody(s: PurchasingScene, token: string, price = "2.50") {
  const { json } = await open(s, token);
  return {
    name: "Sam Seller",
    currency: json.currency,
    lines: json.lines.map((line: Json) => ({
      lineId: line.id,
      noBid: false,
      prices: line.prices.map(({ quantity }: Json) => ({
        quantity,
        unitPrice: price,
      })),
    })),
  };
}

describe("share links", () => {
  it("stores a hash, shows the link once and keeps it out of everything", async () => {
    const logs = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
    ];
    const s = await scene();
    const { url, quoteId } = s.of("Alpha");
    const token = tokenOf(url);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await send(s, token, await answerBody(s, token, "2.53"));
    const rows = await db.select().from(shareLinkTable);
    expect(rows).toHaveLength(2);
    const links = await s.ok(
      s.owner,
      "GET",
      `/workspace/${s.workspaceId}/share-links?recordType=supplier_quote&recordId=${quoteId}`,
    );
    const events = await db.select().from(recordEventTable);
    const notices = await db.select().from(notificationTable);
    const everything = JSON.stringify([
      rows,
      links,
      events,
      notices,
      logs.flatMap((spy) => spy.mock.calls),
    ]);
    expect(everything).not.toContain(token);
    expect(links.links[0]).toMatchObject({ openCount: 1 });
    expect(links.links[0].answeredAt).not.toBeNull();
    for (const row of rows) {
      expect(JSON.stringify(links)).not.toContain(row.tokenHash);
    }
    // No price in history or notices either.
    expect(withoutIds(JSON.stringify([events, notices]))).not.toContain("2.53");
    expect(notices.map((row) => row.type)).toContain(
      "supplier_quote_submitted",
    );
  });

  it("answers the same 404 for every link that can't be used", async () => {
    const s = await scene();
    const { url, quoteId } = s.of("Alpha");
    const token = tokenOf(url);
    const refused = async (value: string | null, path = QUOTE) => {
      const res = await open(s, value, path);
      expect(res.status, res.text).toBe(404);
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      expect(res.headers.get("cache-control")).toContain("no-store");
      return res.text;
    };
    const texts = [
      await refused(null),
      await refused(""),
      await refused("short"),
      await refused("x".repeat(5000)),
      await refused("A".repeat(43)),
      // A quote link on the order page.
      await refused(token, ORDER),
    ];
    const [link] = await db
      .select()
      .from(shareLinkTable)
      .where(eq(shareLinkTable.recordId, quoteId));
    const expires = (inMs: number) =>
      db
        .update(shareLinkTable)
        .set({ expiresAt: new Date(Date.now() + inMs) })
        .where(eq(shareLinkTable.id, link?.id ?? ""));
    await expires(-1000);
    texts.push(await refused(token));
    await expires(100_000);
    expect((await open(s, token)).status).toBe(200);
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(eq(workspaceAppTable.appKey, "purchasing"));
    texts.push(await refused(token));
    await db.update(workspaceAppTable).set({ enabled: true });
    const status = (value: "cancelled" | "requested") =>
      db
        .update(supplierQuoteTable)
        .set({ status: value })
        .where(eq(supplierQuoteTable.id, quoteId));
    await status("cancelled");
    texts.push(await refused(token));
    await status("requested");
    expect((await open(s, token)).status).toBe(200);
    await s.ok(
      s.owner,
      "DELETE",
      `/workspace/${s.workspaceId}/share-links/${link?.id}`,
    );
    texts.push(await refused(token));
    expect(new Set(texts).size).toBe(1);
    expect(texts[0]).toContain(UNAVAILABLE);
    const write = await send(s, token, {
      name: "Sam",
      currency: "USD",
      lines: [
        {
          lineId: "x",
          noBid: false,
          prices: [{ quantity: "1", unitPrice: "1" }],
        },
      ],
    });
    expect(write.status).toBe(404);
  });

  it("shows one supplier nothing about us or the others", async () => {
    const s = await scene();
    const beta = tokenOf(s.of("Beta").url);
    await send(s, beta, await answerBody(s, beta, "7.77"));
    const { json, text } = await open(s, tokenOf(s.of("Alpha").url));
    for (const secret of [
      "INTERNAL-TARGET",
      "Beta",
      "7.77",
      s.workspaceId,
      s.owner.id,
      s.owner.email,
      s.itemId,
      s.alpha,
      s.rfq.id,
      s.of("Alpha").quoteId,
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(Object.keys(json).sort()).toEqual([
      "answer",
      // Their name only, so the supplier knows whom to ask.
      "buyerName",
      "canAnswer",
      "company",
      "currency",
      "currencyDigits",
      "dueDate",
      "lines",
      "note",
      "number",
      "requiredDate",
      "status",
      "supplierName",
      "title",
    ]);
    expect(json.lines[0]).toMatchObject({ itemNumber: "BOLT", note: "Zinc" });
  });

  it("checks what a stranger sends", async () => {
    const s = await scene();
    const token = tokenOf(s.of("Alpha").url);
    const body = await answerBody(s, token);
    const [line] = body.lines;
    const priced = (unitPrice: string | null) => ({
      ...body,
      lines: [
        {
          ...line,
          prices: line.prices.map((price: Json) => ({ ...price, unitPrice })),
        },
      ],
    });
    const otherQuantity = {
      ...line,
      prices: [
        { quantity: "10", unitPrice: "1" },
        { quantity: "11", unitPrice: "1" },
      ],
    };
    const bad: [string, unknown, number][] = [
      ["unknown field", { ...body, status: "active" }, 400],
      ["no name", { ...body, name: "  " }, 400],
      ["no lines", { ...body, lines: [] }, 400],
      ["another line", { ...body, lines: [{ ...line, lineId: "nope" }] }, 409],
      ["a line twice", { ...body, lines: [line, line] }, 409],
      ["another quantity", { ...body, lines: [otherQuantity] }, 409],
      ["minus", priced("-1"), 400],
      ["exponent", priced("1e5"), 400],
      ["not a number", priced("NaN"), 400],
      ["too fine", priced("1.1234567"), 400],
      ["too large", priced("9".repeat(20)), 400],
      ["empty", priced(""), 400],
      ["no price at all", priced(null), 422],
      ["part of a cent", { ...body, shippingCost: "1.234" }, 400],
      ["an old date", { ...body, validUntil: "2020-01-01" }, 400],
    ];
    for (const [what, sent, status] of bad) {
      resetRateLimitMemory();
      const res = await send(s, token, sent);
      expect(res.status, `${what}: ${res.text}`).toBe(status);
    }
    const huge = { ...body, note: "x".repeat(600 * 1024) };
    expect((await send(s, token, huge)).status).toBe(413);
    // Nothing of it was written.
    const [quote] = await db
      .select()
      .from(supplierQuoteTable)
      .where(eq(supplierQuoteTable.id, s.of("Alpha").quoteId));
    expect(quote?.status).toBe("requested");
  });

  it("lets a supplier correct the answer until it is settled", async () => {
    const s = await scene();
    const { url, quoteId } = s.of("Alpha");
    const token = tokenOf(url);
    expect((await send(s, token, await answerBody(s, token))).status).toBe(200);
    const again = await send(s, token, await answerBody(s, token, "3"));
    expect(again.json.lines[0].prices[0].unitPrice).toBe("3");
    const decline = { name: "Sam", reason: "No steel" };
    const declined = await send(s, token, decline, `${QUOTE}/decline`);
    expect(declined.json.status).toBe("declined");
    const back = await send(s, token, await answerBody(s, token));
    expect(back.json.status).toBe("submitted");

    const late = await answerBody(s, token, "9");
    await s.ok(s.owner, "POST", `${s.p}/quotes/${quoteId}/action`, {
      action: "accept",
    });
    expect((await open(s, token)).json).toMatchObject({
      status: "closed",
      canAnswer: false,
    });
    expect((await send(s, token, late)).status).toBe(409);
    expect((await send(s, token, decline, `${QUOTE}/decline`)).status).toBe(
      409,
    );

    // The other supplier, after the request closed.
    const other = tokenOf(s.of("Beta").url);
    const tooLate = await answerBody(s, other);
    await s.ok(s.owner, "POST", `${s.p}/rfqs/${s.rfq.id}/action`, {
      action: "close",
    });
    expect((await send(s, other, tooLate)).status).toBe(409);
    expect((await open(s, other)).json.canAnswer).toBe(false);
  });

  it("never mixes a settled quote with an answer sent at the same time", async () => {
    const s = await scene();
    const { url, quoteId } = s.of("Alpha");
    const token = tokenOf(url);
    await send(s, token, await answerBody(s, token, "5"));
    const body = await answerBody(s, token, "500");
    const [accepted, resent] = await Promise.all([
      s.request(s.owner, "POST", `${s.p}/quotes/${quoteId}/action`, {
        action: "accept",
      }),
      // One mocked session serves both calls; this route never reads it.
      s.request(s.owner, "POST", QUOTE, body, { "X-Share-Token": token }),
    ]);
    expect(accepted.status).toBe(200);
    const quote = await s.ok(s.owner, "GET", `${s.p}/quotes/${quoteId}`);
    expect(quote.status).toBe("active");
    expect(quote.lines[0].prices.map((price: Json) => price.unitPrice)).toEqual(
      resent.status === 200 ? ["500", "500"] : ["5", "5"],
    );
  });

  it("drops a choice whose price the supplier changed", async () => {
    const s = await scene();
    const token = tokenOf(s.of("Alpha").url);
    await send(s, token, await answerBody(s, token, "5"));
    const base = `${s.p}/rfqs/${s.rfq.id}`;
    const [line] = (await s.ok(s.owner, "GET", `${base}/compare`)).lines;
    await s.ok(s.owner, "PUT", `${base}/winners`, {
      picks: [{ rfqLineId: line.id, priceId: line.cells[0].priceId }],
    });
    await send(s, token, await answerBody(s, token, "6"));
    const after = await s.ok(s.owner, "GET", `${base}/compare`);
    expect(after.lines[0].cells.some((cell: Json) => cell.selected)).toBe(
      false,
    );
  });

  it("limits how often one link writes and one address guesses", async () => {
    const s = await scene();
    const token = tokenOf(s.of("Alpha").url);
    const writes: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await send(s, token, { name: "Sam" }, `${QUOTE}/decline`);
      writes.push(res.status);
    }
    expect(writes).toEqual([...Array(10).fill(200), 429, 429]);
    let last = 0;
    for (let i = 0; i < 305; i++) {
      last = (await open(s, "B".repeat(43))).status;
    }
    expect(last).toBe(429);
  });

  it("needs rfq:send to make or turn off a link, in this workspace only", async () => {
    const s = await scene();
    const path = `/workspace/${s.workspaceId}/share-links`;
    const body = {
      recordType: "supplier_quote",
      recordId: s.of("Alpha").quoteId,
    };
    for (const person of [s.member, s.viewer, s.stranger]) {
      expect((await s.request(person, "POST", path, body)).status).toBe(403);
    }
    const other = await purchasingScene();
    const theirs = `/workspace/${other.workspaceId}/share-links`;
    expect(
      (await other.request(other.owner, "POST", theirs, body)).status,
    ).toBe(404);
    const made = await s.ok(s.owner, "POST", path, {
      ...body,
      expiresInDays: 2,
    });
    expect((await open(s, tokenOf(made.url))).status).toBe(200);
    expect(
      (await other.request(other.owner, "DELETE", `${theirs}/${made.id}`))
        .status,
    ).toBe(404);
  });
});

describe("the order page", () => {
  async function released() {
    const s = await purchasingScene();
    const itemId = await s.item("ROD");
    const supplierId = await s.supplier("Gamma");
    const order = await runWrite("test", (context) =>
      createPurchaseOrder(context, {
        workspaceId: s.workspaceId,
        userId: s.owner.id,
        supplierId,
        supplierNotes: "Deliver to the back door",
        lines: [{ itemId, quantity: "4", unitPrice: "2.5" }],
      }),
    );
    await db
      .update(purchaseOrderTable)
      .set({ status: "released", internalNotes: "INTERNAL-ONLY" })
      .where(eq(purchaseOrderTable.id, order.id));
    const row = await loadOrder(db, s.workspaceId, order.id);
    const lines = await loadOrderLines(db, order.id);
    await db.insert(purchaseOrderRevisionTable).values({
      workspaceId: s.workspaceId,
      orderId: order.id,
      revision: row.revision,
      snapshot: await buildSnapshot(db, row, lines),
      total: "10",
    });
    const link = await s.ok(
      s.owner,
      "POST",
      `/workspace/${s.workspaceId}/share-links`,
      { recordType: "purchase_order", recordId: order.id },
    );
    return { ...s, order, token: tokenOf(link.url) };
  }

  it("shows the released order and takes its confirmation", async () => {
    const s = await released();
    const page = await open(s, s.token, ORDER);
    expect(page.status, page.text).toBe(200);
    expect(page.json).toMatchObject({
      number: s.order.number,
      total: "10",
      canConfirm: true,
      confirmedAt: null,
    });
    for (const secret of [
      "INTERNAL-ONLY",
      s.workspaceId,
      s.order.id,
      s.owner.email,
    ]) {
      expect(page.text).not.toContain(secret);
    }
    const confirm = (body: unknown) =>
      send(s, s.token, body, `${ORDER}/confirm`);
    expect(
      (
        await confirm({
          name: "Sam",
          revision: page.json.revision,
          promisedDate: "2026-02-31",
        })
      ).status,
    ).toBe(400);
    const confirmed = await confirm({
      name: "Sam",
      revision: page.json.revision,
      promisedDate: "2027-01-15",
    });
    expect(confirmed.status, confirmed.text).toBe(200);
    expect(confirmed.json).toMatchObject({
      confirmedBy: "Sam",
      promisedDate: "2027-01-15",
    });
    const notices = await db.select().from(notificationTable);
    expect(notices.map((row) => row.type)).toContain(
      "purchase_order_confirmed",
    );
  });

  it("asks for no confirmation once everything has arrived", async () => {
    const s = await released();
    await db
      .update(purchaseOrderTable)
      .set({ status: "received" })
      .where(eq(purchaseOrderTable.id, s.order.id));
    const page = await open(s, s.token, ORDER);
    expect(page.json).toMatchObject({ canConfirm: false });
    const late = await send(
      s,
      s.token,
      { name: "Sam", revision: page.json.revision },
      `${ORDER}/confirm`,
    );
    expect(late.status, late.text).toBe(409);
  });

  it("is gone once the order is cancelled, for reading and confirming", async () => {
    const s = await released();
    await db
      .update(purchaseOrderTable)
      .set({ status: "cancelled" })
      .where(eq(purchaseOrderTable.id, s.order.id));
    expect((await open(s, s.token, ORDER)).status).toBe(404);
    const late = await send(
      s,
      s.token,
      { name: "Sam", revision: 0 },
      `${ORDER}/confirm`,
    );
    expect(late.status).toBe(404);
    expect(late.text).toContain(UNAVAILABLE);
  });
});
