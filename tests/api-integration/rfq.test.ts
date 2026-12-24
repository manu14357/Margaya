import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { RecordViewer } from "../../apps/api/src/app-record/registry";
import db from "../../apps/api/src/database";
import {
  exchangeRateTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  recordEventTable,
  rfqTable,
  shareLinkTable,
  supplierItemPriceTable,
  supplierQuoteTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { findRecordPdfDocument } from "../../apps/api/src/pdf/service";
import { resetRateLimitMemory } from "../../apps/api/src/utils/rate-limit";
import { resetTestDatabase } from "./helpers/database";
import {
  type Json,
  type PurchasingScene,
  purchasingScene,
  tokenOf,
} from "./helpers/purchasing";
import {
  sentSupplierQuoteRequestEmails,
  setSmtpConfiguredForTests,
} from "./mocks/email";

// Requests for quote end to end: lines and suppliers, sending, the
// supplier's page with no account, comparing, choosing, and orders made once.

beforeEach(async () => {
  await resetTestDatabase();
  resetRateLimitMemory();
  setSmtpConfiguredForTests(false);
  sentSupplierQuoteRequestEmails.length = 0;
});

async function sentRequest(s: PurchasingScene, currencies = ["USD", "USD"]) {
  const bolt = await s.item("BOLT");
  const nut = await s.item("NUT");
  const alpha = await s.supplier("Alpha", { currency: currencies[0] });
  const beta = await s.supplier("Beta", { currency: currencies[1] });
  const rfq = await s.ok(s.owner, "POST", `${s.p}/rfqs`, {
    title: "Fasteners",
    supplierNotes: "Please quote both",
    lines: [
      { itemId: bolt, quantities: ["100", "1000"], note: "Zinc plated" },
      { itemId: nut, quantities: ["100"] },
    ],
    supplierIds: [alpha, beta],
  });
  const { sent } = await s.ok(s.owner, "POST", `${s.p}/rfqs/${rfq.id}/send`, {
    email: false,
  });
  const token = (name: string) =>
    tokenOf(sent.find((row: Json) => row.supplierName === name).url);
  return { rfq, alpha, beta, token };
}

const asSupplier = (token: string) => ({ "X-Share-Token": token });

/** The supplier's answer to the page as it is now. */
async function typedAnswer(
  s: PurchasingScene,
  token: string,
  prices: (string | null)[][],
  extra: Json = {},
) {
  const page = await s.ok(
    null,
    "GET",
    "/public-supplier/quote",
    undefined,
    asSupplier(token),
  );
  return {
    name: "Sam Seller",
    currency: page.currency,
    ...extra,
    lines: page.lines.map((line: Json, index: number) => ({
      lineId: line.id,
      noBid: prices[index]?.every((price) => price === null) ?? false,
      prices: line.prices.map((price: Json, tier: number) => ({
        quantity: price.quantity,
        unitPrice: prices[index]?.[tier] ?? null,
        leadTimeDays: 7,
      })),
    })),
  };
}

/** Answers as the supplier; a line of nulls is "not offered". */
async function answer(
  s: PurchasingScene,
  token: string,
  prices: (string | null)[][],
  extra: Json = {},
) {
  return s.ok(
    null,
    "POST",
    "/public-supplier/quote",
    await typedAnswer(s, token, prices, extra),
    asSupplier(token),
  );
}

describe("requests for quote", () => {
  it("compares a foreign quote at the workspace's exchange rate", async () => {
    const s = await purchasingScene();
    await db.insert(exchangeRateTable).values({
      workspaceId: s.workspaceId,
      currency: "EUR",
      rate: "1.25",
      validFrom: "2026-01-01",
    });
    const { rfq, token } = await sentRequest(s, ["EUR", "USD"]);
    await answer(s, token("Alpha"), [["1.00", "0.80"], ["0.50"]]);
    await answer(s, token("Beta"), [["1.10", "0.95"], ["0.70"]]);
    const compared = await s.ok(
      s.owner,
      "GET",
      `${s.p}/rfqs/${rfq.id}/compare`,
    );
    const euros = compared.quotes.find((row: Json) => row.currency === "EUR");
    expect(euros).toMatchObject({ exchangeRate: "1.25", rateMissing: false });
    // 100 at 1.00 EUR is 125 USD, so the 110 USD of the other one is lower.
    expect(
      compared.lines[0].cells
        .filter((cell: Json) => cell.quantity === "100")
        .map((cell: Json) => [cell.comparable, cell.best])
        .sort(),
    ).toEqual([
      ["110", true],
      ["125", false],
    ]);
  });

  it("goes from a draft to one order per chosen supplier, once", async () => {
    const s = await purchasingScene();
    const { rfq, alpha, beta, token } = await sentRequest(s);
    await answer(s, token("Alpha"), [["1.20", "0.90"], ["0.50"]]);
    await answer(s, token("Beta"), [["1.10", "0.95"], [null]], {
      shippingCost: "12.50",
      reference: "B-77",
    });
    const base = `${s.p}/rfqs/${rfq.id}`;
    const compared = await s.ok(s.owner, "GET", `${base}/compare`);
    const [boltLine, nutLine] = compared.lines;
    const best = (quantity: string) =>
      boltLine.cells
        .filter((cell: Json) => cell.quantity === quantity && cell.best)
        .map((cell: Json) => cell.amount);
    expect(best("100")).toEqual(["110"]);
    expect(best("1000")).toEqual(["900"]);
    expect(nutLine.noBidQuoteIds).toHaveLength(1);

    const cell = (line: Json, supplierName: string, quantity: string) => {
      const quote = compared.quotes.find(
        (row: Json) => row.supplier.name === supplierName,
      );
      return line.cells.find(
        (row: Json) => row.quoteId === quote.id && row.quantity === quantity,
      ).priceId;
    };
    const choose = (line: Json, supplierName: string, quantity: string) =>
      s.ok(s.owner, "PUT", `${base}/winners`, {
        picks: [
          {
            rfqLineId: line.id,
            priceId: cell(line, supplierName, quantity),
          },
        ],
      });
    const none = await s.request(s.owner, "POST", `${base}/orders`, {});
    expect(none.status).toBe(422);
    expect(none.json.problems[0].code).toBe("no_price_chosen");

    // Choosing another price replaces the earlier choice of the line.
    await choose(boltLine, "Alpha", "1000");
    const chosen = await choose(boltLine, "Beta", "100");
    expect(
      chosen.lines.flatMap((line: Json) =>
        line.cells.filter((row: Json) => row.selected),
      ),
    ).toHaveLength(1);

    const warned = await s.request(s.owner, "POST", `${base}/orders`, {});
    expect(warned.status).toBe(409);
    expect(warned.json.problems.map((row: Json) => row.code)).toEqual([
      "lines_without_price",
    ]);
    await choose(nutLine, "Alpha", "100");

    // A double click: one wins, the other finds the request closed.
    const both = await Promise.all(
      [0, 1].map(() =>
        s.request(s.owner, "POST", `${base}/orders`, { savePrices: true }),
      ),
    );
    expect(both.map((res) => res.status).sort(), both[0]?.text).toEqual([
      200, 409,
    ]);
    const orders = await db
      .select()
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.workspaceId, s.workspaceId));
    expect(orders.map((row) => row.supplierId).sort()).toEqual(
      [alpha, beta].sort(),
    );
    const betaOrder = orders.find((row) => row.supplierId === beta);
    expect(betaOrder).toMatchObject({
      status: "draft",
      supplierReference: "B-77",
      shippingCost: "12.5000",
    });
    const [line] = await db
      .select()
      .from(purchaseOrderLineTable)
      .where(eq(purchaseOrderLineTable.orderId, betaOrder?.id ?? ""));
    expect(line).toMatchObject({
      quantity: "100.000000",
      unitPrice: "1.100000",
      note: "Zinc plated",
    });
    expect(await db.select().from(supplierItemPriceTable)).toHaveLength(5);

    const after = await s.ok(s.owner, "GET", base);
    expect(after.status).toBe("closed");
    expect(after.allowedActions).toEqual([]);
    expect(after.suppliers.every((row: Json) => row.order)).toBe(true);
  });

  it("answers a repeated key with the first orders", async () => {
    const s = await purchasingScene();
    const { rfq, token } = await sentRequest(s);
    await answer(s, token("Alpha"), [["1", "1"], ["1"]]);
    const base = `${s.p}/rfqs/${rfq.id}`;
    const compared = await s.ok(s.owner, "GET", `${base}/compare`);
    await s.ok(s.owner, "PUT", `${base}/winners`, {
      picks: compared.lines.map((line: Json) => ({
        rfqLineId: line.id,
        priceId: line.cells[0].priceId,
      })),
    });
    const body = { idempotencyKey: "order-key-1" };
    const first = await s.ok(s.owner, "POST", `${base}/orders`, body);
    const second = await s.ok(s.owner, "POST", `${base}/orders`, body);
    expect(second).toEqual(first);
    expect(await db.select().from(purchaseOrderTable)).toHaveLength(1);
  });

  it("locks the lines once sent and emails each supplier its own link", async () => {
    const s = await purchasingScene();
    setSmtpConfiguredForTests(true);
    const itemId = await s.item("PIN");
    const alpha = await s.supplier("Alpha");
    const silent = await s.supplier("Silent", { email: null });
    const rfq = await s.ok(s.owner, "POST", `${s.p}/rfqs`, {
      title: "Pins",
      lines: [{ itemId, quantities: ["5"] }],
    });
    const base = `${s.p}/rfqs/${rfq.id}`;
    const post = (path: string, body: unknown) =>
      s.request(s.owner, "POST", `${base}/${path}`, body);
    expect((await post("send", { email: true })).status).toBe(422);
    expect((await post("suppliers", { supplierId: alpha })).status).toBe(200);
    expect((await post("suppliers", { supplierId: silent })).status).toBe(200);
    expect((await post("suppliers", { supplierId: alpha })).status).toBe(409);
    const sent = await post("send", { email: true });
    expect(sent.status, sent.text).toBe(200);
    expect(sent.headers.get("cache-control")).toContain("no-store");
    expect(
      Object.fromEntries(
        sent.json.sent.map((row: Json) => [row.supplierName, row.email.status]),
      ),
    ).toEqual({ Alpha: "sent", Silent: "no_address" });
    expect(sentSupplierQuoteRequestEmails.map((mail) => mail.to)).toEqual([
      "alpha@supplier.example",
    ]);
    const [attached] = sentSupplierQuoteRequestEmails[0]?.attachments ?? [];
    expect(attached?.filename).toBe(`${rfq.number}.pdf`);
    expect(attached?.content.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await post("lines", { itemId, quantities: ["9"] })).status).toBe(
      409,
    );
    // Sending twice would mail twice.
    expect((await post("send", { email: true })).status).toBe(409);
  });

  it("prints what is asked, and nothing a supplier must not read", async () => {
    const s = await purchasingScene();
    const { rfq, token } = await sentRequest(s);
    await answer(s, token("Alpha"), [["1.20", "0.90"], ["0.50"]]);
    await s.ok(s.owner, "PATCH", `${s.p}/rfqs/${rfq.id}`, {
      internalNotes: "Beta is our plan B",
    });
    const full = await s.ok(s.owner, "GET", `${s.p}/rfqs/${rfq.id}`);
    const quoteId = full.suppliers.find(
      (one: Json) => one.supplier.name === "Alpha",
    ).quoteId;
    const pdf = (as: PurchasingScene["owner"], type: string, id: string) =>
      s.request(
        as,
        "GET",
        `/workspace/${s.workspaceId}/records/${type}/${id}/pdf/request`,
      );
    for (const [type, id] of [
      ["rfq", rfq.id],
      ["supplier_quote", quoteId],
    ] as const) {
      const response = await pdf(s.member, type, id);
      expect(response.status, response.text).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/pdf");
      expect((await pdf(s.viewer, type, id)).status).toBe(403);
    }
    const spec = JSON.stringify(
      await Promise.all([
        findRecordPdfDocument("rfq", "request")?.build(
          { workspaceId: s.workspaceId } as RecordViewer,
          rfq.id,
        ),
        findRecordPdfDocument("supplier_quote", "request")?.build(
          { workspaceId: s.workspaceId } as RecordViewer,
          quoteId,
        ),
      ]),
    );
    expect(spec).toContain("Alpha");
    for (const secret of ["Beta", "plan B", "1.2", "0.9", "0.5"]) {
      expect(spec, secret).not.toContain(secret);
    }
  });

  it("keeps people without the right out", async () => {
    const s = await purchasingScene();
    const { rfq, token } = await sentRequest(s);
    await answer(s, token("Alpha"), [["1.20", "0.90"], ["0.50"]]);
    const base = `${s.p}/rfqs/${rfq.id}`;
    expect((await s.request(s.viewer, "GET", base)).status).toBe(403);
    expect((await s.request(s.stranger, "GET", base)).status).toBe(403);
    expect((await s.request(null, "GET", base)).status).toBe(401);
    // A request of another workspace, asked for through my own.
    const other = await purchasingScene();
    expect(
      (await other.request(other.owner, "GET", `${other.p}/rfqs/${rfq.id}`))
        .status,
    ).toBe(404);
    // Members write requests, but don't send them, order or delete.
    expect((await s.request(s.member, "GET", base)).status).toBe(200);
    for (const [path, body] of [
      ["orders", {}],
      ["send", { email: false }],
    ] as const) {
      expect(
        (await s.request(s.member, "POST", `${base}/${path}`, body)).status,
      ).toBe(403);
    }
    expect((await s.request(s.member, "DELETE", base)).status).toBe(403);
    await db
      .update(workspaceAppTable)
      .set({ enabled: false })
      .where(
        and(
          eq(workspaceAppTable.workspaceId, s.workspaceId),
          eq(workspaceAppTable.appKey, "purchasing"),
        ),
      );
    const off = await s.request(s.owner, "GET", base);
    expect(off.status).toBe(403);
    expect(off.json.code).toBe("APP_DISABLED");
  });

  it("compares another currency only after its rate is typed", async () => {
    const s = await purchasingScene();
    const { rfq, token } = await sentRequest(s, ["USD", "EUR"]);
    await answer(s, token("Alpha"), [["1.20", "1.20"], ["1"]]);
    await answer(s, token("Beta"), [["1.10", "1.10"], ["1"]]);
    const compare = () => s.ok(s.owner, "GET", `${s.p}/rfqs/${rfq.id}/compare`);
    const before = await compare();
    const beta = before.quotes.find((row: Json) => row.currency === "EUR");
    expect(beta.rateMissing).toBe(true);
    const best = (compared: Json) =>
      compared.lines[0].cells
        .filter((cell: Json) => cell.best && cell.quantity === "100")
        .map((cell: Json) => cell.quoteId);
    expect(best(before)).not.toContain(beta.id);
    const rate = (exchangeRate: string) =>
      s.ok(s.owner, "PATCH", `${s.p}/quotes/${beta.id}`, { exchangeRate });
    await rate("1.05");
    expect(best(await compare())).toEqual([beta.id]);
    await rate("1.2");
    expect(best(await compare())).not.toContain(beta.id);
  });

  it("orders a quote typed in by hand, once, and never changes it after", async () => {
    const s = await purchasingScene();
    const itemId = await s.item("ROD");
    const supplierId = await s.supplier("Gamma");
    const quote = await s.ok(s.owner, "POST", `${s.p}/quotes`, { supplierId });
    const base = `${s.p}/quotes/${quote.id}`;
    const accept = { action: "accept" };
    expect(
      (await s.request(s.owner, "POST", `${base}/action`, accept)).status,
    ).toBe(422);
    const line = {
      itemId,
      prices: [
        { quantity: "10", unitPrice: "3.333333", setupPrice: "25" },
        { quantity: "50", unitPrice: "3" },
      ],
    };
    const tooFine = {
      ...line,
      prices: [{ quantity: "10", unitPrice: "1.1234567" }],
    };
    expect(
      (await s.request(s.owner, "POST", `${base}/lines`, tooFine)).status,
    ).toBe(400);
    const withLine = await s.ok(s.owner, "POST", `${base}/lines`, line);
    expect(withLine.lines[0].prices[0].amount).toBe("58.33");
    expect((await s.ok(s.owner, "POST", `${base}/action`, accept)).status).toBe(
      "active",
    );
    const edit = `${base}/lines/${withLine.lines[0].id}`;
    expect((await s.request(s.owner, "PUT", edit, line)).status).toBe(409);
    const priceIds = [withLine.lines[0].prices[1].id];
    const both = await Promise.all(
      [0, 1].map(() =>
        s.request(s.owner, "POST", `${base}/orders`, { priceIds }),
      ),
    );
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await db.select().from(purchaseOrderTable)).toHaveLength(1);
    expect((await s.request(s.owner, "DELETE", base)).status).toBe(409);
    expect((await s.ok(s.owner, "POST", `${base}/prices`)).saved).toBe(2);
  });

  it("can order the quote again once its draft order is deleted", async () => {
    const s = await purchasingScene();
    const { rfq, token, alpha } = await sentRequest(s);
    await answer(s, token("Alpha"), [["1.20", "0.90"], ["0.50"]]);
    const base = `${s.p}/rfqs/${rfq.id}`;
    const quoteOfAlpha = async () => {
      const [quote] = await db
        .select()
        .from(supplierQuoteTable)
        .where(eq(supplierQuoteTable.supplierId, alpha));
      return quote;
    };
    const quotePath = `${s.p}/quotes/${(await quoteOfAlpha())?.id}`;
    const { lines } = await s.ok(s.owner, "GET", quotePath);
    const place = () =>
      s.request(s.owner, "POST", `${quotePath}/orders`, {
        priceIds: [lines[0].prices[0].id],
        acknowledgedWarnings: ["lines_without_price"],
      });
    const first = await place();
    expect(first.status, first.text).toBe(200);
    const reopen = () =>
      s.request(s.owner, "POST", `${base}/action`, { action: "reopen" });
    expect((await reopen()).status).toBe(409);

    await s.ok(s.owner, "DELETE", `${s.p}/orders/${first.json.orders[0].id}`);
    expect(await quoteOfAlpha()).toMatchObject({
      status: "active",
      purchaseOrderId: null,
    });
    expect((await reopen()).status).toBe(200);
    const again = await place();
    expect(again.status, again.text).toBe(200);
    expect(await db.select().from(purchaseOrderTable)).toHaveLength(1);
  });

  describe("when the order made from a quote is cancelled", () => {
    async function ordered() {
      const s = await purchasingScene();
      const { rfq, token, alpha } = await sentRequest(s);
      await answer(s, token("Alpha"), [["1.20", "0.90"], ["0.50"]]);
      const row = async () => {
        const [quote] = await db
          .select()
          .from(supplierQuoteTable)
          .where(eq(supplierQuoteTable.supplierId, alpha));
        if (!quote) throw new Error("no quote");
        return quote;
      };
      const quote = await row();
      const quotePath = `${s.p}/quotes/${quote.id}`;
      const { lines } = await s.ok(s.owner, "GET", quotePath);
      const place = async (): Promise<string> =>
        (
          await s.ok(s.owner, "POST", `${quotePath}/orders`, {
            priceIds: [lines[0].prices[0].id],
            acknowledgedWarnings: ["lines_without_price"],
          })
        ).orders[0].id;
      // Ordering closes the request; ordering again needs it open.
      const openRequest = () =>
        s.ok(s.owner, "POST", `${s.p}/rfqs/${rfq.id}/action`, {
          action: "reopen",
        });
      const placeAgain = async () => {
        await openRequest();
        return place();
      };
      const cancelQuote = async () => {
        await openRequest();
        await s.ok(s.owner, "POST", `${quotePath}/action`, {
          action: "cancel",
        });
      };
      const orderId = await place();
      const order = (id = orderId) =>
        s.ok(s.owner, "GET", `${s.p}/orders/${id}`);
      const act = (action: string, id = orderId) =>
        s.request(s.owner, "POST", `${s.p}/orders/${id}/${action}`, {
          reason: "Wrong supplier",
        });
      const history = async (id = orderId) =>
        (
          await db
            .select()
            .from(recordEventTable)
            .where(eq(recordEventTable.recordId, id))
        ).map((event) => [event.action, event.changes] as const);
      return {
        s,
        quote,
        quotePath,
        row,
        placeAgain,
        cancelQuote,
        orderId,
        order,
        act,
        history,
      };
    }

    it("gives the quote back, and takes it again when the order is reopened", async () => {
      const t = await ordered();
      expect(await t.row()).toMatchObject({
        status: "ordered",
        purchaseOrderId: t.orderId,
      });
      const cancelled = await t.act("cancel");
      expect(cancelled.status, cancelled.text).toBe(200);
      expect(await t.row()).toMatchObject({
        status: "active",
        purchaseOrderId: null,
      });
      // The order still says what it was made from; the quote and its
      // request no longer name the order.
      expect((await t.order()).supplierQuote).toMatchObject({
        id: t.quote.id,
      });
      const shown = await t.s.ok(t.s.owner, "GET", t.quotePath);
      expect(JSON.stringify(shown)).not.toContain(t.orderId);
      expect(await t.history(t.quote.id)).toContainEqual([
        "status_changed",
        expect.objectContaining({
          status: { from: "ordered", to: "active" },
        }),
      ]);

      const reopened = await t.act("reopen");
      expect(reopened.status, reopened.text).toBe(200);
      expect(await t.order()).toMatchObject({ status: "draft" });
      expect(await t.row()).toMatchObject({
        status: "ordered",
        purchaseOrderId: t.orderId,
      });
      expect((await t.history()).map(([action]) => action)).not.toContain(
        "quote_unlinked",
      );
      // Deleting the reopened draft gives it back once more.
      await t.s.ok(t.s.owner, "DELETE", `${t.s.p}/orders/${t.orderId}`);
      expect(await t.row()).toMatchObject({
        status: "active",
        purchaseOrderId: null,
      });
    });

    it("reopens without the quote, and says so, when it was ordered elsewhere since", async () => {
      const t = await ordered();
      await t.act("cancel");
      const second = await t.placeAgain();
      const reopened = await t.act("reopen");
      expect(reopened.status, reopened.text).toBe(200);
      expect(await t.row()).toMatchObject({
        status: "ordered",
        purchaseOrderId: second,
      });
      const first = await t.order();
      expect(first).toMatchObject({ status: "draft", supplierQuote: null });
      const other = await t.order(second);
      expect(await t.history()).toContainEqual([
        "quote_unlinked",
        { quote: t.quote.number, order: other.number },
      ]);
      // Neither cancelling nor deleting it touches the other order's quote.
      expect((await t.act("cancel")).status).toBe(200);
      expect((await t.act("reopen")).status).toBe(200);
      await t.s.ok(t.s.owner, "DELETE", `${t.s.p}/orders/${t.orderId}`);
      expect(await t.row()).toMatchObject({
        status: "ordered",
        purchaseOrderId: second,
      });
    });

    it("reopens without a quote that was cancelled since", async () => {
      const t = await ordered();
      await t.act("cancel");
      await t.cancelQuote();
      expect((await t.act("reopen")).status).toBe(200);
      expect(await t.order()).toMatchObject({ supplierQuote: null });
      expect(await t.history()).toContainEqual([
        "quote_unlinked",
        { quote: t.quote.number, order: null },
      ]);
      expect((await t.row()).purchaseOrderId).toBeNull();
    });

    it("reopens without a quote that was deleted since", async () => {
      const t = await ordered();
      await t.act("cancel");
      await t.cancelQuote();
      await t.s.ok(t.s.owner, "DELETE", t.quotePath);
      const reopened = await t.act("reopen");
      expect(reopened.status, reopened.text).toBe(200);
      expect(await t.order()).toMatchObject({ supplierQuote: null });
      expect(await t.history()).toContainEqual([
        "quote_unlinked",
        { quote: null, order: null },
      ]);
    });

    it("lets only one of two reopened orders have the quote", async () => {
      const t = await ordered();
      await t.act("cancel");
      const second = await t.placeAgain();
      expect((await t.act("cancel", second)).status).toBe(200);
      const both = await Promise.all([
        t.act("reopen"),
        t.act("reopen", second),
      ]);
      expect(both.map((answered) => answered.status)).toEqual([200, 200]);
      const holder = (await t.row()).purchaseOrderId;
      const links = await Promise.all([t.order(), t.order(second)]);
      expect(
        links.map((order) => [
          order.id === holder,
          Boolean(order.supplierQuote),
        ]),
      ).toEqual(
        links.map((order) => [order.id === holder, order.id === holder]),
      );
      expect([t.orderId, second]).toContain(holder);
    });
  });

  it("refuses prices typed in a currency the buyer has changed", async () => {
    const s = await purchasingScene();
    const { token, alpha } = await sentRequest(s);
    const prices = [["1.20", "0.90"], ["0.50"]];
    const typed = await typedAnswer(s, token("Alpha"), prices);
    const [quote] = await db
      .select()
      .from(supplierQuoteTable)
      .where(eq(supplierQuoteTable.supplierId, alpha));
    await s.ok(s.owner, "PATCH", `${s.p}/quotes/${quote?.id}`, {
      currency: "EUR",
    });
    const late = await s.request(
      null,
      "POST",
      "/public-supplier/quote",
      typed,
      asSupplier(token("Alpha")),
    );
    expect(late.status, late.text).toBe(409);
    expect((await answer(s, token("Alpha"), prices)).currency).toBe("EUR");
  });

  it("stops every link when cancelled, and deletes cleanly", async () => {
    const s = await purchasingScene();
    const { rfq, token } = await sentRequest(s);
    const base = `${s.p}/rfqs/${rfq.id}`;
    expect((await s.request(s.owner, "DELETE", base)).status).toBe(409);
    await s.ok(s.owner, "POST", `${base}/action`, { action: "cancel" });
    const page = await s.request(
      null,
      "GET",
      "/public-supplier/quote",
      undefined,
      asSupplier(token("Alpha")),
    );
    expect(page.status).toBe(404);
    await s.ok(s.owner, "DELETE", base);
    expect(await db.select().from(rfqTable)).toEqual([]);
    expect(await db.select().from(supplierQuoteTable)).toEqual([]);
    expect(await db.select().from(shareLinkTable)).toEqual([]);
    expect(
      await db
        .select()
        .from(recordEventTable)
        .where(eq(recordEventTable.workspaceId, s.workspaceId)),
    ).toEqual([]);
  });

  it("copies a request into a new draft", async () => {
    const s = await purchasingScene();
    const { rfq } = await sentRequest(s);
    const copy = await s.ok(s.owner, "POST", `${s.p}/rfqs/${rfq.id}/duplicate`);
    expect(copy).toMatchObject({ status: "draft", title: "Fasteners" });
    expect(copy.number).not.toBe(rfq.number);
    expect(copy.lines).toHaveLength(2);
    expect(copy.suppliers.map((row: Json) => row.status)).toEqual([
      "draft",
      "draft",
    ]);
  });
});
