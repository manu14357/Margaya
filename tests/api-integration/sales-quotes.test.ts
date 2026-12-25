import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  auditLogTable,
  customerContactTable,
  customerTable,
  guardRuleTable,
  itemCostRollupTable,
  itemCostTable,
  itemTable,
  notificationTable,
  postingKeyTable,
  priceListItemTable,
  priceListTable,
  recordEventTable,
  recordTaskLinkTable,
  salesOrderLineTable,
  salesOrderTable,
  salesQuoteLineTable,
  salesQuoteTable,
  salesReasonTable,
  salesSettingsTable,
  shareLinkTable,
  taskTable,
  workspaceTable,
} from "../../apps/api/src/database/schema";
import { runQuoteExpiry } from "../../apps/api/src/sales-quote/jobs";
import { createSalesQuote } from "../../apps/api/src/sales-quote/service";
import { shiftDate } from "../../apps/api/src/utils/calendar-date";
import { withSafePosting } from "../../apps/api/src/utils/posting";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import { type Json, tokenOf, type User } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";
import {
  sentSupplierOrderEmails,
  setSmtpConfiguredForTests,
  setSupplierOrderEmailFails,
} from "./mocks/email";

// Quotes end to end through the HTTP API: prices and costs of a draft,
// sending, the customer's page and its answer, revisions, expiry, the order
// made from it, and who sees a price.

beforeEach(async () => {
  await resetTestDatabase();
  sentSupplierOrderEmails.length = 0;
  setSmtpConfiguredForTests(true);
  setSupplierOrderEmailFails(false);
});

let keys = 0;
const key = () => `quote-test-${++keys}`;

async function scene() {
  const s = await sellingScene({ apps: ["items", "sales"] });
  const { workspaceId } = s;
  const customerId = await s.customer("Northwind", { taxPercent: "10" });
  const boltId = await s.item("BOLT");
  const plateId = await s.item("PLATE");
  const [list] = await db
    .insert(priceListTable)
    .values({ workspaceId, name: "Standard", currency: "USD", isDefault: true })
    .returning();
  await db.insert(priceListItemTable).values(
    [
      ["1", "2"],
      ["100", "1.5"],
    ].map(([minQuantity, unitPrice]) => ({
      workspaceId,
      priceListId: list?.id ?? "",
      itemId: boltId,
      minQuantity: minQuantity ?? "1",
      unitPrice: unitPrice ?? "0",
    })),
  );
  await db.insert(itemCostTable).values({
    itemId: boltId,
    workspaceId,
    unitCost: "1.2",
    currency: "USD",
    source: "manual",
  });
  const quotes = `/sales/${workspaceId}/quotes`;
  const draft = async (
    lines: Json[] = [
      { itemId: boltId, breaks: [{ quantity: "10" }, { quantity: "100" }] },
    ],
    body: Json = {},
  ): Promise<string> =>
    (await s.ok(s.owner, "POST", quotes, { customerId, lines, ...body })).id;
  const get = (id: string, as: User = s.owner) =>
    s.ok(as, "GET", `${quotes}/${id}`);
  const act = (
    id: string,
    action: string,
    body?: Json,
    as: User = s.owner,
    method = "POST",
  ) => s.request(as, method, `${quotes}/${id}/${action}`, body);
  const send = async (id: string, body: Json = {}) => {
    const res = await act(id, "send", {
      link: true,
      idempotencyKey: key(),
      ...body,
    });
    expect(res.status, res.text).toBe(200);
    return res.json;
  };
  /** A sent quote and the token of its link. */
  const sent = async (...args: Parameters<typeof draft>) => {
    const id = await draft(...args);
    const { link } = await send(id);
    return { id, token: tokenOf(link.url) };
  };
  const page = (
    token: string | null,
    path = "",
    body?: Json,
    ip = "203.0.113.5",
  ) =>
    s.request(
      null,
      body ? "POST" : "GET",
      `/public-customer/quote${path}`,
      body,
      {
        ...(token ? { "X-Share-Token": token } : {}),
        "x-forwarded-for": ip,
      },
    );
  /** The first quantity of every line of goods. */
  // As the customer's page names them.
  const firstOf = (quote: Json) =>
    quote.lines
      .filter((line: Json) => line.kind === "item" && !line.noQuote)
      .map((line: Json) => ({
        lineKey: line.key,
        breakKey: line.breaks[0].key,
      }));
  /** The same, by id: a yes written down by hand. */
  const firstIdsOf = (quote: Json) =>
    quote.lines
      .filter((line: Json) => line.kind === "item" && !line.noQuote)
      .map((line: Json) => ({ lineId: line.id, breakId: line.breaks[0].id }));
  const today = await workspaceToday(workspaceId);
  return {
    ...s,
    customerId,
    boltId,
    plateId,
    listId: list?.id ?? "",
    quotes,
    draft,
    get,
    act,
    send,
    sent,
    page,
    firstOf,
    firstIdsOf,
    today,
  };
}
const problemCodes = (res: { json: Json }) =>
  (res.json.problems as Json[] | undefined)?.map((problem) => problem.code);

describe("a draft quote", () => {
  it("starts with the customer's defaults, listed prices and costs", async () => {
    const s = await scene();
    const id = await s.draft([
      { itemId: s.boltId, breaks: [{ quantity: "100" }, { quantity: "10" }] },
      {
        kind: "charge",
        description: "Tooling",
        breaks: [{ quantity: "1", unitPrice: "250" }],
      },
      { itemId: s.plateId },
    ]);
    const quote = await s.get(id);
    expect(quote).toMatchObject({
      number: "QT-00001",
      revision: 0,
      status: "draft",
      customer: { name: "Northwind" },
      contact: { name: "Bo Buyer" },
      billTo: { name: "Head office" },
      currency: "USD",
      taxPercent: "10",
      expiresOn: null,
      owner: { id: s.owner.id },
      // 10 at 2.00 and the tooling; the plate has no price yet.
      subtotal: "270",
      taxAmount: "27",
      total: "297",
      totalFrom: true,
    });
    const [bolt, tooling, plate] = quote.lines;
    expect(bolt.unitCost).toBe("1.2");
    expect(
      bolt.breaks.map((entry: Json) => [
        entry.quantity,
        entry.unitPrice,
        entry.amount,
        entry.priceSource,
        entry.marginPercent,
      ]),
    ).toEqual([
      ["10", "2", "20", "Standard", "40"],
      ["100", "1.5", "150", "Standard", "20"],
    ]);
    expect(tooling.breaks).toHaveLength(1);
    expect(plate.breaks[0]).toMatchObject({ priced: false, unitPrice: null });
  });

  it("takes an item's last estimate as its cost, unless nothing in it was priced", async () => {
    const s = await scene();
    const estimate = (totalMinor: string, ranAt: string) =>
      db.insert(itemCostRollupTable).values({
        workspaceId: s.workspaceId,
        itemId: s.plateId,
        methodVersion: 1,
        lotSize: "1",
        currency: "USD",
        rateDate: ranAt,
        materialMinor: totalMinor,
        labourMinor: "0",
        machineMinor: "0",
        overheadMinor: "0",
        totalMinor,
        detail: {},
        ranAt: new Date(ranAt),
      });
    const costOfPlate = async () => {
      const id = await s.draft([
        {
          itemId: s.plateId,
          breaks: [{ quantity: "1", unitPrice: "10" }],
        },
      ]);
      const [line] = (await s.get(id)).lines;
      return [line.unitCost, line.breaks[0].marginPercent];
    };
    await estimate("400", "2026-01-01");
    expect(await costOfPlate()).toEqual(["4", "60"]);
    await estimate("0", "2026-02-01");
    expect(await costOfPlate()).toEqual([null, null]);
  });

  it("keeps a typed price and follows the list for the others", async () => {
    const s = await scene();
    const id = await s.draft([
      { itemId: s.boltId, breaks: [{ quantity: "10" }] },
      { itemId: s.boltId, breaks: [{ quantity: "10", unitPrice: "1.9" }] },
    ]);
    const [listed, typed] = (await s.get(id)).lines;
    for (const line of [listed, typed]) {
      await s.ok(s.owner, "PATCH", `${s.quotes}/${id}/lines/${line.id}`, {
        breaks: [{ id: line.breaks[0].id, quantity: "200" }],
      });
    }
    let lines = (await s.get(id)).lines;
    expect(lines[0].breaks[0].unitPrice).toBe("1.5");
    expect(lines[1].breaks[0].unitPrice).toBe("1.9");

    // A new list price reaches the draft only when asked for.
    await db
      .update(priceListItemTable)
      .set({ unitPrice: "1.4" })
      .where(eq(priceListItemTable.minQuantity, "100"));
    expect((await s.get(id)).lines[0].breaks[0].unitPrice).toBe("1.5");
    const { changed } = (await s.act(id, "reprice")).json;
    expect(changed).toBe(1);
    lines = (await s.get(id)).lines;
    expect(lines[0].breaks[0].unitPrice).toBe("1.4");
    expect(lines[1].breaks[0].unitPrice).toBe("1.9");

    // null goes back to the list.
    await s.ok(s.owner, "PATCH", `${s.quotes}/${id}/lines/${typed.id}`, {
      breaks: [{ id: typed.breaks[0].id, quantity: "200", unitPrice: null }],
    });
    expect((await s.get(id)).lines[1].breaks[0]).toMatchObject({
      unitPrice: "1.4",
      priceSource: "Standard",
    });
  });

  it("refuses bad lines and parts of other customers and workspaces", async () => {
    const s = await scene();
    const id = await s.draft();
    const add = (line: Json) =>
      s.act(id, "lines", { lines: [line] }).then((res) => res.status);
    expect(await add({ breaks: [{ quantity: "1" }] })).toBe(400);
    expect(await add({ itemId: "nope" })).toBe(400);
    const pair = { itemId: s.boltId };
    expect(await add({ ...pair, breaks: [{ quantity: "0" }] })).toBe(400);
    expect(await add({ ...pair, breaks: [{ quantity: "-1" }] })).toBe(400);
    expect(
      await add({ ...pair, breaks: [{ quantity: "5" }, { quantity: "5.0" }] }),
    ).toBe(400);
    expect(
      await add({
        kind: "charge",
        description: "Freight",
        breaks: [{ quantity: "2", unitPrice: "5" }],
      }),
    ).toBe(400);
    expect(
      await add({ kind: "charge", description: "Freight", noQuote: true }),
    ).toBe(400);
    expect(
      await add({
        ...pair,
        breaks: [{ quantity: "1", discountPercent: "101" }],
      }),
    ).toBe(400);

    const other = await s.customer("Other");
    const [contact] = await db
      .select({ id: customerContactTable.id })
      .from(customerContactTable)
      .where(eq(customerContactTable.customerId, other));
    expect(contact).toBeTruthy();
    expect(
      (
        await s.request(s.owner, "PATCH", `${s.quotes}/${id}`, {
          contactId: contact?.id,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await s.request(s.owner, "POST", s.quotes, {
          customerId: "missing",
          lines: [],
        })
      ).status,
    ).toBe(404);
  });

  it("marks a line as not quoted, with a reason the customer never sees", async () => {
    const s = await scene();
    const [reason] = await db
      .insert(salesReasonTable)
      .values({
        workspaceId: s.workspaceId,
        kind: "no_quote",
        name: "Too large for us",
      })
      .returning();
    const { id, token } = await s.sent([
      { itemId: s.boltId, breaks: [{ quantity: "10" }] },
      { itemId: s.plateId, noQuote: true, noQuoteReasonId: reason?.id },
    ]);
    expect((await s.get(id)).lines[1]).toMatchObject({
      noQuote: true,
      noQuoteReason: { name: "Too large for us" },
    });
    const shown = await s.page(token);
    expect(shown.json.lines[1]).toMatchObject({ noQuote: true, breaks: [] });
    expect(shown.text).not.toContain("Too large");
    // Taking the only quoted line takes all of it.
    await s.page(token, "/accept", {
      name: "Bo",
      revision: 0,
      lines: s.firstOf(shown.json),
    });
    expect((await s.get(id)).status).toBe("accepted");
  });

  it("takes the same key once", async () => {
    const s = await scene();
    const body = {
      customerId: s.customerId,
      lines: [],
      idempotencyKey: "create-me-once",
    };
    const first = await s.ok(s.owner, "POST", s.quotes, body);
    const again = await s.ok(s.owner, "POST", s.quotes, body);
    expect(again).toEqual(first);
    expect(await db.select().from(salesQuoteTable)).toHaveLength(1);
  });

  it("stands on its opportunity and its request", async () => {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    const [task] = await db
      .insert(taskTable)
      .values({
        projectId: project.id,
        title: "A chance",
        status: "to-do",
        number: 77,
      })
      .returning();
    if (!task) throw new Error("no task");
    const id = await s.draft([], { opportunityTaskId: task.id });
    expect((await s.get(id)).opportunityTask.id).toBe(task.id);
    const links = await db
      .select()
      .from(recordTaskLinkTable)
      .where(eq(recordTaskLinkTable.recordId, id));
    expect(links.map((link) => link.taskId)).toEqual([task.id]);
    const listed = await s.ok(
      s.owner,
      "GET",
      `${s.quotes}?opportunityTaskId=${task.id}`,
    );
    expect(listed.total).toBe(1);
    expect(
      (
        await s.request(s.owner, "POST", s.quotes, {
          customerId: s.customerId,
          opportunityTaskId: "missing",
        })
      ).status,
    ).toBe(404);
  });

  it("warns about a customer on hold and refuses one not in use", async () => {
    const s = await scene();
    const hold = (status: "on_hold" | "inactive") =>
      db
        .update(customerTable)
        .set({ status })
        .where(eq(customerTable.id, s.customerId));
    const create = (acknowledgedWarnings?: string[]) =>
      s.request(s.owner, "POST", s.quotes, {
        customerId: s.customerId,
        acknowledgedWarnings,
      });
    await hold("on_hold");
    const warned = await create();
    expect(warned.status).toBe(409);
    expect(problemCodes(warned)).toEqual(["customer_on_hold"]);
    expect((await create(["customer_on_hold"])).status).toBe(200);
    await hold("inactive");
    expect((await create(["customer_inactive"])).status).toBe(422);
  });

  it("checks the sales rules when a line is saved and again on sending", async () => {
    const s = await scene();
    const id = await s.draft();
    const rule = (severity: "warn" | "block") =>
      db.insert(guardRuleTable).values({
        workspaceId: s.workspaceId,
        kind: "sales",
        name: `Min 50 ${severity}`,
        condition: "min_quantity",
        value: "50",
        itemId: s.boltId,
        severity,
      } as typeof guardRuleTable.$inferInsert);
    await rule("warn");
    const add = { lines: [{ itemId: s.boltId, breaks: [{ quantity: "20" }] }] };
    const res = await s.act(id, "lines", add);
    expect(res.status).toBe(409);
    expect(problemCodes(res)).toEqual(["sales_rule_min_quantity"]);
    expect((await s.get(id)).lines).toHaveLength(1);
    await s.ok(s.owner, "POST", `${s.quotes}/${id}/lines`, {
      ...add,
      acknowledgedWarnings: ["sales_rule_min_quantity"],
    });
    const unsent = await s.act(id, "send", { idempotencyKey: key() });
    expect(unsent.status).toBe(409);
    await rule("block");
    const blocked = await s.act(id, "send", {
      idempotencyKey: key(),
      acknowledgedWarnings: ["sales_rule_min_quantity"],
    });
    expect(blocked.status).toBe(422);
    expect((await s.get(id)).status).toBe("draft");
  });
});

describe("sending", () => {
  it("says everything that is in the way at once", async () => {
    const s = await scene();
    const empty = await s.draft([]);
    const nothing = await s.act(empty, "send", { idempotencyKey: key() });
    expect(nothing.status).toBe(422);
    expect(problemCodes(nothing)).toEqual(["quote_no_lines"]);

    const id = await s.draft(
      [
        { itemId: s.plateId },
        { itemId: s.boltId, breaks: [{ quantity: "1", unitPrice: "0" }] },
      ],
      { expiresOn: shiftDate(s.today, -1) },
    );
    const res = await s.act(id, "send", { idempotencyKey: key() });
    expect(res.status).toBe(422);
    expect(problemCodes(res)?.sort()).toEqual([
      "quote_line_free",
      "quote_line_unpriced",
      "quote_past_date",
    ]);
    expect((await s.get(id)).status).toBe("draft");
  });

  it("fixes the text, the prices and the last day", async () => {
    const s = await scene();
    const { id, token } = await s.sent();
    const quote = await s.get(id);
    expect(quote).toMatchObject({
      status: "sent",
      expiresOn: shiftDate(s.today, 30),
      sentBy: { id: s.owner.id },
    });
    // Everything the page was made of changes; the page doesn't.
    const before = (await s.page(token)).json;
    await db.update(itemTable).set({ name: "Renamed" });
    await db.update(customerTable).set({ name: "Renamed Ltd" });
    await db.update(priceListItemTable).set({ unitPrice: "9" });
    const after = (await s.page(token)).json;
    expect(after).toEqual(before);
    expect(after.lines[0]).toMatchObject({ description: "BOLT name" });

    for (const [method, path, body] of [
      ["PATCH", "", { terms: "Other" }],
      ["POST", "/lines", { lines: [{ itemId: s.boltId }] }],
      ["DELETE", `/lines/${quote.lines[0].id}`, undefined],
      ["POST", "/reprice", undefined],
      ["DELETE", "", undefined],
    ] as const) {
      const res = await s.request(
        s.owner,
        method,
        `${s.quotes}/${id}${path}`,
        body,
      );
      expect(res.status, `${method} ${path}`).toBe(409);
      expect(res.json.code).toBe("STATUS_CONFLICT");
    }
    // The notes for us stay open.
    const noted = await s.ok(s.owner, "PATCH", `${s.quotes}/${id}`, {
      internalNotes: "Call on Friday",
    });
    expect(noted.internalNotes).toBe("Call on Friday");
  });

  it("emails the PDF and a link, once per key", async () => {
    const s = await scene();
    const id = await s.draft();
    const email = {
      to: ["BO@customer.example", "bo@customer.example"],
      subject: "Our quote",
      message: "Hello",
      includeLink: true,
    };
    const body = { email, link: false, idempotencyKey: key() };
    const first = await s.send(id, body);
    expect(first).toMatchObject({ emailed: true, link: null, replayed: false });
    const again = await s.send(id, body);
    expect(again.replayed).toBe(true);
    expect(sentSupplierOrderEmails).toHaveLength(1);
    const [mail] = sentSupplierOrderEmails;
    expect(mail?.to).toBe("bo@customer.example");
    expect(mail?.attachments[0]?.filename).toContain("QT-00001");
    const link = (mail as Json).data.link.url as string;
    expect((await s.page(tokenOf(link))).status).toBe(200);
    // The link is nowhere in the database, not even with the stored key.
    const stored = JSON.stringify([
      await db.select().from(postingKeyTable),
      await db.select().from(recordEventTable),
      await db.select().from(auditLogTable),
      await db.select().from(shareLinkTable),
    ]);
    expect(stored).not.toContain(tokenOf(link));

    await s.ok(s.owner, "POST", `${s.quotes}/${id}/email`, {
      ...email,
      idempotencyKey: key(),
    });
    expect(sentSupplierOrderEmails).toHaveLength(2);
  });

  it("stays sent when the mail fails, and can be emailed again", async () => {
    const s = await scene();
    const id = await s.draft();
    const email = { to: ["bo@customer.example"], subject: "Q", message: "Hi" };
    setSupplierOrderEmailFails(true);
    const res = await s.send(id, { email, link: false });
    expect(res.emailed).toBe(false);
    expect((await s.get(id)).status).toBe("sent");
    const retry = key();
    const failed = await s.act(id, "email", {
      ...email,
      idempotencyKey: retry,
    });
    expect(failed.status).toBe(502);
    const links = await db.select().from(shareLinkTable);
    expect(links.every((link) => link.revokedAt !== null)).toBe(true);
    setSupplierOrderEmailFails(false);
    const again = await s.act(id, "email", { ...email, idempotencyKey: retry });
    expect(again.status, again.text).toBe(200);
    expect(sentSupplierOrderEmails).toHaveLength(1);

    setSmtpConfiguredForTests(false);
    const off = await s.act(id, "email", { ...email, idempotencyKey: key() });
    expect(off.status).toBe(422);
  });

  it("lets only one of two people send", async () => {
    const s = await scene();
    const id = await s.draft();
    const results = await Promise.all([
      s.act(id, "send", { idempotencyKey: key() }),
      s.act(id, "send", { idempotencyKey: key() }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
  });

  it("drafts the email to the quote's contact, for people who may send", async () => {
    const s = await scene();
    const id = await s.draft();
    const { number, contact } = await s.get(id);
    expect(contact.name).toBe("Bo Buyer");
    const path = `${s.quotes}/${id}/email-draft`;
    const draft = await s.ok(s.member, "GET", path);
    expect(draft).toMatchObject({
      available: true,
      to: ["bo@customer.example"],
    });
    expect(draft.subject).toContain(number);
    expect(draft.message).toContain("Bo Buyer");
    expect(draft.message).toContain(number);
    // Another language writes other words around the same number.
    const german = await s.ok(s.member, "GET", `${path}?locale=de-DE`);
    expect(german.subject).toContain(number);
    expect(german.message).not.toBe(draft.message);
    // Reading it sends nothing.
    expect(sentSupplierOrderEmails).toHaveLength(0);
    expect((await s.get(id)).status).toBe("draft");

    setSmtpConfiguredForTests(false);
    expect((await s.ok(s.member, "GET", path)).available).toBe(false);
    expect((await s.request(s.viewer, "GET", path)).status).toBe(403);
    expect((await s.request(s.stranger, "GET", path)).status).toBe(403);
    const other = await sellingScene({ apps: ["items", "sales"] });
    expect(
      (
        await other.request(
          other.owner,
          "GET",
          `/sales/${other.workspaceId}/quotes/${id}/email-draft`,
        )
      ).status,
    ).toBe(404);
  });
});

describe("the customer's page", () => {
  it("shows what was sent and nothing internal", async () => {
    const s = await scene();
    const { token } = await s.sent(
      [
        {
          itemId: s.boltId,
          unitCost: "1.1234",
          internalNote: "INTERNAL-LINE",
          breaks: [{ quantity: "10" }, { quantity: "100" }],
        },
      ],
      { internalNotes: "INTERNAL-QUOTE", customerNotes: "Thank you" },
    );
    const res = await s.page(token);
    expect(res.status, res.text).toBe(200);
    expect(res.json).toMatchObject({
      status: "open",
      canAnswer: true,
      number: "QT-00001",
      customerName: "Northwind",
      notes: "Thank you",
      answer: null,
    });
    for (const secret of [
      "INTERNAL",
      "1.1234",
      "Cost",
      "cost",
      "margin",
      "priceSource",
      "Standard",
      s.workspaceId,
      s.customerId,
      s.boltId,
      "TAX-OF-THE-CUSTOMER",
    ]) {
      expect(res.text, secret).not.toContain(secret);
    }
    expect(res.headers.get("cache-control")).toContain("no-store");
    const pdf = await s.page(token, "/pdf");
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    const [link] = await db.select().from(shareLinkTable);
    expect(link?.openCount).toBe(1);
  });

  it("takes chosen lines and quantities at the prices that were sent", async () => {
    const s = await scene();
    const { id, token } = await s.sent([
      { itemId: s.boltId, breaks: [{ quantity: "10" }, { quantity: "100" }] },
      { itemId: s.plateId, breaks: [{ quantity: "1", unitPrice: "80" }] },
      {
        kind: "charge",
        description: "Tooling",
        breaks: [{ quantity: "1", unitPrice: "25" }],
      },
    ]);
    const { lines } = (await s.page(token)).json;
    // Snapshot keys, never our ids.
    expect(lines.map((line: Json) => line.key)).toEqual(["L1", "L2", "L3"]);
    expect(lines[0].breaks.map((entry: Json) => entry.key)).toEqual([
      "L1-1",
      "L1-2",
    ]);
    const rows = await db
      .select({ id: salesQuoteLineTable.id })
      .from(salesQuoteLineTable)
      .where(eq(salesQuoteLineTable.quoteId, id));
    const pageText = JSON.stringify(lines);
    for (const row of rows) expect(pageText).not.toContain(row.id);
    expect(pageText).not.toMatch(/"id"/);
    const choice = { lineKey: "L1", breakKey: "L1-2" };
    const base = { name: "Bo  Buyer", revision: 0 };

    // A price can't even be named; what was not offered is refused.
    const priced = await s.page(token, "/accept", {
      ...base,
      lines: [{ ...choice, unitPrice: "0.01" }],
    });
    expect(priced.status).toBe(400);
    for (const bad of [
      [],
      [{ lineKey: "L3", breakKey: "L3-1" }],
      [{ lineKey: "L1", breakKey: "L2-1" }],
      [choice, { ...choice, breakKey: "L1-1" }],
      [{ lineKey: "nope", breakKey: "nope" }],
      // An internal id is no key.
      [{ lineKey: rows[0]?.id, breakKey: "L1-1" }],
    ]) {
      const res = await s.page(token, "/accept", { ...base, lines: bad });
      expect(res.status).toBe(400);
    }
    expect((await s.get(id)).status).toBe("sent");

    const res = await s.page(token, "/accept", {
      ...base,
      email: "Bo@Customer.example",
      customerPo: "PO-9",
      note: "Please hurry",
      lines: [choice],
    });
    expect(res.status, res.text).toBe(200);
    expect(res.json).toMatchObject({
      status: "partly_accepted",
      canAnswer: false,
      answer: {
        name: "Bo Buyer",
        customerPo: "PO-9",
        note: "Please hurry",
        // 100 at 1.50 and the tooling, with 10% tax.
        subtotal: "175",
        taxAmount: "17.5",
        total: "192.5",
      },
    });
    const quote = await s.get(id);
    expect(quote).toMatchObject({
      status: "partly_accepted",
      total: "192.5",
      totalFrom: false,
      answer: {
        name: "Bo Buyer",
        email: "bo@customer.example",
        online: true,
        recordedBy: null,
        customerPo: "PO-9",
      },
    });
    expect(
      quote.lines.map((line: Json) => line.acceptedBreakId !== null),
    ).toEqual([true, false, true]);

    // Once only, whatever comes after.
    for (const path of ["/accept", "/decline"]) {
      const again = await s.page(token, path, {
        ...base,
        ...(path === "/accept" ? { lines: [choice] } : {}),
      });
      expect(again.status).toBe(409);
    }
    const notices = await db
      .select()
      .from(notificationTable)
      .where(eq(notificationTable.type, "sales_quote_answered"));
    expect(notices.map((notice) => notice.userId)).toEqual([s.owner.id]);
    expect(withoutIds(JSON.stringify(notices))).not.toContain("192");
    const audit = await db
      .select()
      .from(auditLogTable)
      .where(eq(auditLogTable.action, "sales_quote.answered"));
    expect(audit).toHaveLength(1);
  });

  it("counts one of two answers sent at the same moment", async () => {
    const s = await scene();
    const { id, token } = await s.sent();
    const { lines } = (await s.page(token)).json;
    const results = await Promise.all([
      s.page(token, "/accept", {
        name: "A",
        revision: 0,
        lines: [{ lineKey: lines[0].key, breakKey: lines[0].breaks[0].key }],
      }),
      s.page(token, "/decline", { name: "B", revision: 0, note: "No" }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const quote = await s.get(id);
    expect(["accepted", "lost"]).toContain(quote.status);
  });

  it("declines with a reason", async () => {
    const s = await scene();
    const { id, token } = await s.sent();
    const res = await s.page(token, "/decline", {
      name: "Bo",
      revision: 0,
      note: "Too late",
    });
    expect(res.json).toMatchObject({
      status: "declined",
      answer: { note: "Too late" },
    });
    expect((await s.get(id)).answer.note).toBe("Too late");
  });

  it("answers one neutral 404 to every link that isn't good", async () => {
    const s = await scene();
    const { id, token } = await s.sent();
    const same = async (res: { status: number; json: Json }) => {
      expect(res.status).toBe(404);
      expect(res.json.message).toBe("This link isn't available");
    };
    await same(await s.page(null));
    await same(await s.page("nope"));
    await same(await s.page("A".repeat(43)));
    // Another kind of link.
    await db.update(shareLinkTable).set({ kind: "order_status" });
    await same(await s.page(token));
    await db.update(shareLinkTable).set({ kind: "sales_quote" });
    // Over.
    const [link] = await db.select().from(shareLinkTable);
    await db.update(shareLinkTable).set({ expiresAt: new Date(0) });
    await same(await s.page(token));
    await db.update(shareLinkTable).set({ expiresAt: link?.expiresAt });
    // The app off.
    const on = (enabled: boolean) =>
      enabled
        ? db.execute(
            `update workspace_app set enabled = true where app_key = 'sales'`,
          )
        : s.appOff("sales");
    await on(false);
    await same(await s.page(token));
    await on(true);
    expect((await s.page(token)).status).toBe(200);
    // Turned off.
    await s
      .ok(
        s.owner,
        "DELETE",
        `/public-link/${s.workspaceId}/share-links/${link?.id}`,
      )
      .catch(() => undefined);
    // Cancelled.
    await s.ok(s.owner, "POST", `${s.quotes}/${id}/cancel`);
    await same(await s.page(token));
    await same(
      await s.page(token, "/accept", { name: "A", revision: 0, lines: [] }),
    );
    await same(await s.page(token, "/pdf"));
  });

  it("only shows the quote when online answers are off", async () => {
    const s = await scene();
    const { token } = await s.sent();
    await db
      .insert(salesSettingsTable)
      .values({ workspaceId: s.workspaceId, onlineAnswers: false });
    const shown = await s.page(token);
    expect(shown.json).toMatchObject({ status: "open", canAnswer: false });
    const res = await s.page(token, "/decline", { name: "Bo", revision: 0 });
    expect(res.status).toBe(409);
  });

  it("refuses an answer to a revision that is no longer the one", async () => {
    const s = await scene();
    const { token } = await s.sent();
    const res = await s.page(token, "/decline", { name: "Bo", revision: 3 });
    expect(res.status).toBe(409);
  });
});

describe("expiry", () => {
  const expire = (id: string, day: string) =>
    db
      .update(salesQuoteTable)
      .set({ expiresOn: day })
      .where(eq(salesQuoteTable.id, id));

  it("lasts through its last day in the workspace's own time zone", async () => {
    const s = await scene();
    const { id, token } = await s.sent();
    await expire(id, s.today);
    expect((await s.get(id)).status).toBe("sent");
    expect((await runQuoteExpiry()).expired).toBe(0);
    // Kiritimati is ahead: its day is over first.
    await db
      .update(workspaceTable)
      .set({ timezone: "Pacific/Kiritimati" } as never)
      .where(eq(workspaceTable.id, s.workspaceId));
    const there = await workspaceToday(s.workspaceId);
    await expire(id, shiftDate(there, -1));

    // Over at once for everyone, before the job runs.
    expect((await s.get(id)).status).toBe("expired");
    const shown = await s.page(token);
    expect(shown.json).toMatchObject({ status: "expired", canAnswer: false });
    const late = await s.page(token, "/decline", { name: "Bo", revision: 0 });
    expect(late.status).toBe(409);
    const list = (status: string) =>
      s
        .ok(s.owner, "GET", `${s.quotes}?status=${status}`)
        .then((json) => json.total);
    expect(await list("sent")).toBe(0);
    expect(await list("expired")).toBe(1);
  });

  it("is written down once, and the owner hears of it once", async () => {
    const s = await scene();
    const { id } = await s.sent();
    await expire(id, shiftDate(s.today, -1));
    const { expireQuotesOf } = await import(
      "../../apps/api/src/sales-quote/jobs"
    );
    const passes = await Promise.all([
      expireQuotesOf(s.workspaceId, s.today),
      expireQuotesOf(s.workspaceId, s.today),
    ]);
    expect(passes.reduce((sum, count) => sum + count, 0)).toBe(1);
    const [row] = await db.select().from(salesQuoteTable);
    expect(row?.status).toBe("expired");
    const notices = await db
      .select()
      .from(notificationTable)
      .where(eq(notificationTable.type, "sales_quote_expired"));
    expect(notices).toHaveLength(1);
    // An expired quote can still be lost by hand, not accepted.
    expect(
      (await s.act(id, "accept", { lines: s.firstIdsOf(await s.get(id)) }))
        .status,
    ).toBe(409);
    expect((await s.act(id, "lose", {})).status).toBe(200);
  });
});

describe("revisions, copies and the end of a quote", () => {
  it("replaces the sent quote and stops its links at once", async () => {
    const s = await scene();
    const { id, token } = await s.sent();
    const next = (await s.act(id, "revise")).json;
    expect(next.number).toBe("QT-00001");
    expect((await s.page(token)).status).toBe(404);
    expect((await s.get(id)).status).toBe("replaced");
    const draft = await s.get(next.id);
    expect(draft).toMatchObject({
      status: "draft",
      revision: 1,
      expiresOn: null,
      answer: null,
    });
    expect(draft.revisions.map((row: Json) => row.revision)).toEqual([1, 0]);
    expect(draft.lines[0].breaks).toHaveLength(2);
    // One row in the list: the newest.
    const listed = await s.ok(s.owner, "GET", s.quotes);
    expect(listed.quotes.map((row: Json) => row.id)).toEqual([next.id]);
    expect((await s.act(id, "revise")).status).toBe(409);

    // What changed.
    const line = draft.lines[0];
    await s.ok(s.owner, "PATCH", `${s.quotes}/${next.id}/lines/${line.id}`, {
      breaks: [
        { id: line.breaks[0].id, quantity: "10", unitPrice: "1.8" },
        { quantity: "500", unitPrice: "1.3" },
      ],
    });
    const diff = await s.ok(
      s.owner,
      "GET",
      `${s.quotes}/${id}/compare?with=${next.id}`,
    );
    expect(diff.before.revision).toBe(0);
    expect(diff.fields).toEqual([]);
    expect(diff.sameLines).toBe(0);
    expect(
      diff.lines[0].breaks.map((entry: Json) => [
        entry.quantity,
        entry.before?.unitPrice ?? null,
        entry.after?.unitPrice ?? null,
      ]),
    ).toEqual([
      ["10", "2", "1.8"],
      ["100", "1.5", null],
      ["500", null, "1.3"],
    ]);

    // Throwing the draft away brings the sent one back, without its links.
    const gone = await s.request(s.owner, "DELETE", `${s.quotes}/${next.id}`);
    expect(gone.json).toEqual({ restoredId: id });
    expect((await s.get(id)).status).toBe("sent");
    expect((await s.page(token)).status).toBe(404);
  });

  it("copies under a new number, without the answer", async () => {
    const s = await scene();
    const { id } = await s.sent();
    const copy = (await s.act(id, "copy", {})).json;
    expect(copy.number).toBe("QT-00002");
    expect(await s.get(copy.id)).toMatchObject({
      status: "draft",
      revision: 0,
      sentAt: null,
    });
    expect((await s.get(id)).status).toBe("sent");
  });

  it("is lost with a reason of the right kind", async () => {
    const s = await scene();
    const [lost, refuse] = await db
      .insert(salesReasonTable)
      .values([
        { workspaceId: s.workspaceId, kind: "lost", name: "Price" },
        { workspaceId: s.workspaceId, kind: "no_quote", name: "Size" },
      ])
      .returning();
    const { id, token } = await s.sent();
    expect((await s.act(id, "lose", { reasonId: refuse?.id })).status).toBe(
      400,
    );
    const res = await s.act(id, "lose", {
      reasonId: lost?.id,
      note: "INTERNAL-THOUGHT",
    });
    expect(res.json).toMatchObject({
      status: "lost",
      answer: { lostReason: { name: "Price" }, online: false },
    });
    const shown = await s.page(token);
    expect(shown.json.status).toBe("closed");
    expect(shown.text).not.toContain("INTERNAL");
  });
});

describe("making an order", () => {
  it("takes the accepted lines, quantities and prices, once", async () => {
    const s = await scene();
    const id = await s.draft(
      [
        {
          itemId: s.boltId,
          breaks: [
            { quantity: "10" },
            { quantity: "100", discountPercent: "5", leadTimeDays: 14 },
          ],
        },
        { itemId: s.plateId, breaks: [{ quantity: "1", unitPrice: "80" }] },
        {
          kind: "charge",
          description: "Tooling",
          breaks: [{ quantity: "1", unitPrice: "25" }],
        },
      ],
      { terms: "Net 30" },
    );
    await s.send(id);
    expect((await s.act(id, "convert", {})).status).toBe(409);
    const { lines } = await s.get(id);
    const accepted = await s.act(id, "accept", {
      lines: [{ lineId: lines[0].id, breakId: lines[0].breaks[1].id }],
      name: "Bo",
      customerPo: "PO-5",
    });
    expect(accepted.json.answer).toMatchObject({
      online: false,
      recordedBy: { id: s.owner.id },
    });
    // The list price moves; the order keeps what was accepted.
    await db.update(priceListItemTable).set({ unitPrice: "9" });

    const results = await Promise.all([
      s.act(id, "convert", {}),
      s.act(id, "convert", {}),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const [order] = await db.select().from(salesOrderTable);
    expect(order).toMatchObject({
      quoteId: id,
      customerPo: "PO-5",
      terms: "Net 30",
      currency: "USD",
      taxPercent: "10.000",
      promisedDate: shiftDate(s.today, 14),
    });
    const rows = await db
      .select()
      .from(salesOrderLineTable)
      .orderBy(salesOrderLineTable.position);
    expect(
      rows.map((row) => [
        row.kind,
        Number(row.quantity),
        Number(row.unitPrice),
        Number(row.discountPercent),
        row.priceSource,
        row.quoteLineId,
      ]),
    ).toEqual([
      ["item", 100, 1.5, 5, "Standard", lines[0].id],
      ["charge", 1, 25, 0, "manual", lines[2].id],
    ]);
    const quote = await s.get(id);
    expect(quote.order.number).toBe(order?.number);
    expect(quote.allowedActions).not.toContain("convert");
    for (const action of ["revise", "cancel", "convert"]) {
      expect((await s.act(id, action, {})).status, action).toBe(409);
    }
    // With the order cancelled the quote can be used again.
    await db.update(salesOrderTable).set({ status: "cancelled" });
    expect((await s.act(id, "convert", {})).status).toBe(200);
  });
});

describe("who may do what", () => {
  it("hides prices, costs and margins from people without the right", async () => {
    const s = await scene();
    const { id } = await s.sent();
    const reader = await s.role("quote-reader", {
      workspace: ["read"],
      sales_quote: ["read", "create", "update", "send"],
    });
    const seen = await s.get(id, reader);
    expect(seen).toMatchObject({
      pricesHidden: true,
      costsHidden: true,
      total: null,
      subtotal: null,
      cost: null,
      marginPercent: null,
    });
    expect(seen.lines[0].unitCost).toBeNull();
    expect(seen.lines[0].breaks[0]).toMatchObject({
      unitPrice: null,
      amount: null,
      discountPercent: null,
      priceSource: null,
      marginPercent: null,
      priced: true,
    });
    const [row] = (await s.ok(reader, "GET", s.quotes)).quotes;
    expect(row.total).toBeNull();

    const mine = await s.ok(reader, "POST", s.quotes, {
      customerId: s.customerId,
      lines: [{ itemId: s.boltId, breaks: [{ quantity: "5" }] }],
    });
    const [line] = (await s.get(mine.id, reader)).lines;
    const patch = (body: Json) =>
      s.request(
        reader,
        "PATCH",
        `${s.quotes}/${mine.id}/lines/${line.id}`,
        body,
      );
    expect(
      (await patch({ breaks: [{ quantity: "5", unitPrice: "1" }] })).status,
    ).toBe(403);
    expect((await patch({ unitCost: "1" })).status).toBe(403);
    expect(
      (await patch({ breaks: [{ id: line.breaks[0].id, quantity: "7" }] }))
        .status,
    ).toBe(200);
    // The page would show them the prices.
    expect(
      (await s.act(mine.id, "send", { idempotencyKey: key() }, reader)).status,
    ).toBe(403);
    const diff = await s.ok(
      reader,
      "GET",
      `${s.quotes}/${mine.id}/compare?with=${id}`,
    );
    for (const entry of diff.lines.flatMap((one: Json) => one.breaks)) {
      for (const side of [entry.before, entry.after]) {
        if (side) expect([side.unitPrice, side.amount]).toEqual([null, null]);
      }
    }

    // A member sees prices but not costs.
    const member = await s.get(id, s.member);
    expect(member.total).not.toBeNull();
    expect(member).toMatchObject({ costsHidden: true, marginPercent: null });
    expect(member.lines[0].unitCost).toBeNull();
  });

  it("exports the filtered list as CSV, prices only for those who see them", async () => {
    const s = await scene();
    await s.draft();
    await s.draft(
      [
        {
          kind: "charge",
          description: "Tooling",
          breaks: [{ quantity: "1", unitPrice: "250" }],
        },
      ],
      { reference: "RFQ-77" },
    );
    const csv = await s.request(s.owner, "GET", `${s.quotes}/export`);
    expect(csv.status, csv.text).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("x-margaya-truncated")).toBe("false");
    const rows = csv.text
      .replace(/^﻿/, "")
      .trim()
      .split(/\r?\n/)
      // Every field is quoted, and none here holds a comma.
      .map((row) => row.slice(1, -1).split('","'));
    const head = rows[0] ?? [];
    const cell = (row: string[] | undefined, name: string) =>
      row?.[head.indexOf(name)];
    // One row per quantity: the tooling, then the bolt at 10 and at 100.
    expect(rows).toHaveLength(4);
    expect(rows.slice(1).map((row) => cell(row, "quantity"))).toEqual([
      "1",
      "10",
      "100",
    ]);
    expect(cell(rows[1], "reference")).toBe("RFQ-77");
    expect(cell(rows[1], "line_amount")).toBe("250");
    expect(cell(rows[2], "item")).toBe("BOLT");
    expect(cell(rows[2], "unit_price")).toBe("2");
    expect(cell(rows[3], "line_amount")).toBe("150");
    // The quote's total counts the smallest quantity: 20 plus 10% tax.
    expect(cell(rows[2], "quote_total")).toBe("22");

    const filtered = await s.request(
      s.owner,
      "GET",
      `${s.quotes}/export?q=RFQ-77`,
    );
    expect(filtered.text.trim().split(/\r?\n/)).toHaveLength(2);

    const reader = await s.role("quote-export-reader", {
      workspace: ["read"],
      sales_quote: ["read"],
    });
    const hidden = await s.request(reader, "GET", `${s.quotes}/export`);
    expect(hidden.status).toBe(200);
    expect(hidden.text.trim().split(/\r?\n/)).toHaveLength(4);
    // Dates are left out first: on the 22nd of a month they hold "22".
    expect(
      hidden.text.replace(/\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?/g, ""),
    ).not.toMatch(/\b(250|150|22|2\.2)\b/);
    expect(hidden.text).toContain("BOLT");

    const stranger = await s.request(s.stranger, "GET", `${s.quotes}/export`);
    expect([403, 404]).toContain(stranger.status);
    const noRight = await s.role("no-quotes", { workspace: ["read"] });
    expect((await s.request(noRight, "GET", `${s.quotes}/export`)).status).toBe(
      403,
    );
  });

  it("refuses viewers, strangers and everyone while the app is off", async () => {
    const s = await scene();
    const id = await s.draft();
    expect((await s.request(s.viewer, "GET", `${s.quotes}/${id}`)).status).toBe(
      200,
    );
    expect((await s.get(id, s.viewer)).allowedActions).toEqual([]);
    for (const [method, path, body] of [
      ["POST", "", { customerId: s.customerId }],
      ["PATCH", `/${id}`, { terms: "x" }],
      ["POST", `/${id}/lines`, { lines: [{ itemId: s.boltId }] }],
      ["POST", `/${id}/send`, { idempotencyKey: key() }],
      ["POST", `/${id}/accept`, { lines: [] }],
      ["POST", `/${id}/lose`, {}],
      ["POST", `/${id}/revise`, undefined],
      ["POST", `/${id}/copy`, {}],
      ["POST", `/${id}/cancel`, undefined],
      ["POST", `/${id}/convert`, {}],
      ["DELETE", `/${id}`, undefined],
    ] as const) {
      const res = await s.request(s.viewer, method, `${s.quotes}${path}`, body);
      expect(res.status, `${method} ${path}`).toBe(403);
    }
    // Members don't delete.
    expect(
      (await s.request(s.member, "DELETE", `${s.quotes}/${id}`)).status,
    ).toBe(403);
    for (const path of ["", `/${id}`, `/${id}/pdf`]) {
      const res = await s.request(s.stranger, "GET", `${s.quotes}${path}`);
      expect([403, 404], path).toContain(res.status);
    }
    await s.appOff("sales");
    const off = await s.request(s.owner, "GET", `${s.quotes}/${id}`);
    expect(off.status).toBe(403);
    expect(off.json.code ?? off.text).toContain("APP_DISABLED");
  });

  it("finds no quote of another workspace", async () => {
    const s = await scene();
    const id = await s.draft();
    const other = await sellingScene({ apps: ["items", "sales"] });
    for (const [method, path, body] of [
      ["GET", "", undefined],
      ["PATCH", "", { internalNotes: "x" }],
      ["POST", "/send", { idempotencyKey: key() }],
      ["POST", "/revise", undefined],
      ["GET", "/pdf", undefined],
    ] as const) {
      const res = await other.request(
        other.owner,
        method,
        `/sales/${other.workspaceId}/quotes/${id}${path}`,
        body,
      );
      expect(res.status, `${method} ${path}`).toBe(404);
    }
  });

  it("keeps amounts out of the history and the audit log", async () => {
    const s = await scene();
    const { id } = await s.sent([
      { itemId: s.boltId, breaks: [{ quantity: "10", unitPrice: "77.77" }] },
    ]);
    const taken = await s.act(id, "accept", {
      lines: s.firstIdsOf(await s.get(id)),
    });
    expect(taken.status, taken.text).toBe(200);
    const told = JSON.stringify([
      await db.select().from(recordEventTable),
      await db.select().from(auditLogTable),
      await db.select().from(notificationTable),
    ]);
    expect(withoutIds(told)).not.toContain("77.77");
    expect(withoutIds(told)).not.toContain("777.7");
  });
});

describe("for the pipeline and the request intake", () => {
  it("starts a quote nobody signed in asked for", async () => {
    const s = await scene();
    await db.update(customerTable).set({ status: "on_hold" });
    const { result } = await withSafePosting(
      {
        workspaceId: s.workspaceId,
        userId: null,
        scope: "test.intake",
        recordType: "sales_quote",
        recordId: "new",
        lock: async () => true,
      },
      (_, context) =>
        createSalesQuote(context, {
          workspaceId: s.workspaceId,
          userId: null,
          customerId: s.customerId,
          reference: "RFQ 12",
          lines: [{ description: "A bracket", breaks: [{ quantity: "25" }] }],
        }),
    );
    expect(await s.get(result.id)).toMatchObject({
      reference: "RFQ 12",
      createdBy: null,
      status: "draft",
    });
    const rows = await db
      .select()
      .from(salesQuoteLineTable)
      .where(
        and(
          eq(salesQuoteLineTable.quoteId, result.id),
          eq(salesQuoteLineTable.description, "A bracket"),
        ),
      );
    expect(rows).toHaveLength(1);
  });
});
