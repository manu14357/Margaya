import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db from "../../apps/api/src/database";
import {
  customerTable,
  itemTable,
  siteTable,
  workspaceCompanyProfileTable,
} from "../../apps/api/src/database/schema";
import { shiftDate } from "../../apps/api/src/utils/calendar-date";
import { workspaceToday } from "../../apps/api/src/utils/timezone";
import { resetTestDatabase } from "./helpers/database";
import { addWorkspaceMember, createProjectFixture } from "./helpers/fixtures";
import { withoutIds } from "./helpers/leaks";
import type { Json, User } from "./helpers/purchasing";
import { sellingScene } from "./helpers/sales-invoices";

// Tax codes on sales and purchase documents, foreign currencies, stock value
// first in first out, and budget control, through the HTTP API.

beforeEach(async () => {
  await resetTestDatabase();
});

const APPS = ["items", "sales", "purchasing", "inventory", "costing"];

async function scene() {
  const s = await sellingScene({ apps: APPS });
  const { workspaceId } = s;
  await db
    .insert(workspaceCompanyProfileTable)
    .values({ workspaceId, currency: "USD" })
    .onConflictDoUpdate({
      target: workspaceCompanyProfileTable.workspaceId,
      set: { currency: "USD" },
    });
  const finance = `/finance/workspace/${workspaceId}`;
  const code = async (
    name: string,
    ratePercent: string,
    appliesTo = "both",
  ): Promise<Json> =>
    s.ok(s.owner, "POST", `${finance}/tax-codes`, {
      code: name,
      name: `${name} rate`,
      ratePercent,
      appliesTo,
    });
  const today = await workspaceToday(workspaceId);
  return { ...s, finance, code, today };
}
type Scene = Awaited<ReturnType<typeof scene>>;

const problemCodes = (res: { json: Json }) =>
  (res.json.problems as Json[] | undefined)?.map((problem) => problem.code);

describe("tax codes", () => {
  it("are read by every member and changed by admins alone", async () => {
    const s = await scene();
    const path = `${s.finance}/tax-codes`;
    const vat = await s.code("VAT20", "20");
    expect(vat).toMatchObject({
      code: "VAT20",
      ratePercent: "20.000",
      appliesTo: "both",
      active: true,
    });
    const body = { code: "X", name: "X", ratePercent: "1" };
    for (const person of [s.member, s.viewer]) {
      expect(await s.ok(person, "GET", path)).toHaveLength(1);
      for (const [method, to, sent] of [
        ["POST", path, body],
        ["PATCH", `${path}/${vat.id}`, { name: "Y" }],
        ["DELETE", `${path}/${vat.id}`, undefined],
        ["PUT", `${s.finance}/settings`, { costingMethod: "fifo" }],
      ] as const) {
        const res = await s.request(person, method, to, sent);
        expect(res.status, `${method} ${to}`).toBe(403);
      }
    }
    for (const method of ["GET", "POST"] as const) {
      const res = await s.request(
        s.stranger,
        method,
        path,
        method === "POST" ? body : undefined,
      );
      expect([403, 404]).toContain(res.status);
    }
    // The same code twice, whatever its case, and a rate over 100.
    const twice = await s.request(s.owner, "POST", path, {
      ...body,
      code: "vat20",
    });
    expect(twice.status).toBe(409);
    const steep = await s.request(s.owner, "POST", path, {
      ...body,
      ratePercent: "101",
    });
    expect(steep.status).toBe(400);
    const food = await s.code("FOOD5", "5");
    const taken = await s.request(s.owner, "PATCH", `${path}/${food.id}`, {
      code: "VAT20",
    });
    expect(taken.status).toBe(409);
    await s.ok(s.owner, "DELETE", `${path}/${food.id}`);
    // Off and on again, then gone.
    const off = await s.ok(s.owner, "PATCH", `${path}/${vat.id}`, {
      active: false,
    });
    expect(off.active).toBe(false);
    await s.ok(s.owner, "PATCH", `${path}/${vat.id}`, { active: true });
    await s.ok(s.owner, "DELETE", `${path}/${vat.id}`);
    expect(await s.ok(s.owner, "GET", path)).toEqual([]);
  });

  it("tax a quote per line, and carry code and rate to order and invoice", async () => {
    const s = await scene();
    const customerId = await s.customer("Acme", { taxPercent: "10" });
    const [vat, food, buying] = [
      await s.code("VAT20", "20"),
      await s.code("FOOD5", "5", "sales"),
      await s.code("BUY9", "9", "purchase"),
    ];
    const quotes = `/sales/${s.workspaceId}/quotes`;
    const line = (unitPrice: string, taxCodeId?: string | null) => ({
      description: `At ${unitPrice}`,
      breaks: [{ quantity: "1", unitPrice }],
      ...(taxCodeId === undefined ? {} : { taxCodeId }),
    });
    const wrongSide = await s.request(s.owner, "POST", quotes, {
      customerId,
      lines: [line("1", buying.id)],
    });
    expect(wrongSide.status).toBe(400);
    const { id } = await s.ok(s.owner, "POST", quotes, {
      customerId,
      lines: [line("100", vat.id), line("40", food.id), line("10")],
    });
    const quote = await s.ok(s.owner, "GET", `${quotes}/${id}`);
    // 20 % of 100, 5 % of 40, and the quote's own 10 % of 10.
    expect(quote).toMatchObject({
      subtotal: "150",
      taxAmount: "23",
      total: "173",
    });
    expect(quote.taxes).toEqual([
      { taxCodeId: vat.id, code: "VAT20", rate: "20", base: "100", tax: "20" },
      { taxCodeId: food.id, code: "FOOD5", rate: "5", base: "40", tax: "2" },
      { taxCodeId: null, code: null, rate: "10", base: "10", tax: "1" },
    ]);
    // Amounts need sales prices; the rates don't.
    const unpriced = await s.role("unpriced", { sales_quote: ["read"] });
    const seen = await s.ok(unpriced, "GET", `${quotes}/${id}`);
    expect(seen.taxes.map((row: Json) => [row.rate, row.tax])).toEqual([
      ["20", null],
      ["5", null],
      ["10", null],
    ]);

    await s.ok(s.owner, "POST", `${quotes}/${id}/send`, {
      link: false,
      idempotencyKey: "tax-send",
    });
    await s.ok(s.owner, "POST", `${quotes}/${id}/accept`, {
      name: "Bo",
      customerPo: "PO-1",
      lines: quote.lines.map((entry: Json) => ({
        lineId: entry.id,
        breakId: entry.breaks[0].id,
      })),
    });
    // The rate changes later: what was agreed keeps the old one.
    await s.ok(s.owner, "PATCH", `${s.finance}/tax-codes/${vat.id}`, {
      ratePercent: "25",
    });
    await s.ok(s.owner, "POST", `${quotes}/${id}/convert`, {});
    const { order: link } = await s.ok(s.owner, "GET", `${quotes}/${id}`);
    const orders = `/sales/${s.workspaceId}/orders`;
    const order = await s.ok(s.owner, "GET", `${orders}/${link.id}`);
    expect(order).toMatchObject({ subtotal: "150", tax: "23", total: "173" });
    expect(order.lines.map((entry: Json) => entry.taxRate)).toEqual([
      "20",
      "5",
      null,
    ]);
    // A code in use can be turned off, not deleted.
    const path = `${s.finance}/tax-codes/${food.id}`;
    expect((await s.request(s.owner, "DELETE", path)).status).toBe(409);
    await s.ok(s.owner, "PATCH", path, { active: false });

    // Picking the code again on the draft order takes today's rate.
    const [first] = order.lines;
    const repriced = await s.ok(
      s.owner,
      "PATCH",
      `${orders}/${link.id}/lines/${first.id}`,
      { taxCodeId: vat.id },
    );
    expect(repriced.tax).toBe("28");
    const cleared = await s.ok(
      s.owner,
      "PATCH",
      `${orders}/${link.id}/lines/${first.id}`,
      { taxCodeId: null },
    );
    // The order's own 10 % of 110, and 5 % of 40.
    expect(cleared.tax).toBe("13");
  });

  it("total an invoice the same on its page and in the list", async () => {
    const s = await scene();
    const customerId = await s.customer("Acme", { taxPercent: "7.5" });
    const vat = await s.code("VAT20", "20");
    const half = await s.code("HALF", "0.5", "sales");
    const id = await s.draft({
      customerId,
      lines: [
        {
          description: "A",
          quantity: "3",
          unitPrice: "0.335",
          taxCodeId: vat.id,
        },
        {
          description: "B",
          quantity: "7",
          unitPrice: "1.115",
          taxCodeId: vat.id,
        },
        {
          description: "C",
          quantity: "1",
          unitPrice: "19.99",
          taxCodeId: half.id,
        },
        { description: "D", quantity: "2", unitPrice: "4.05" },
      ],
    });
    const invoice = await s.get(id);
    expect(invoice.taxes).toHaveLength(3);
    expect(invoice.lines[0]).toMatchObject({ taxCode: "VAT20", taxRate: "20" });
    const { invoices } = await s.ok(s.owner, "GET", s.invoices);
    expect(Number(invoices[0].total)).toBe(Number(invoice.total));
    const sum = invoice.taxes.reduce(
      (total: number, row: Json) => total + Number(row.tax),
      0,
    );
    expect(sum).toBeCloseTo(Number(invoice.tax), 6);

    // Sent, it keeps its codes; the PDF prints.
    const sent = await s.act(id, "send", {});
    expect(sent.status, sent.text).toBe(200);
    const pdf = await s.request(s.owner, "GET", `${s.invoices}/${id}/pdf`);
    expect(pdf.status).toBe(200);
    const owed = await s.ok(s.owner, "GET", `${s.invoices}/summary`);
    expect(Number(owed.currencies[0].open)).toBe(Number(invoice.total));
  });

  it("decide a purchase order's tax", async () => {
    const s = await scene();
    const supplierId = await s.supplier("Acme");
    const buy = await s.code("BUY9", "9", "purchase");
    const orders = `${s.p}/orders`;
    const { id } = await s.ok(s.owner, "POST", orders, {
      supplierId,
      taxAmount: "3",
      lines: [
        {
          description: "Bolts",
          quantity: "10",
          unitPrice: "5",
          taxCodeId: buy.id,
        },
        { description: "Nuts", quantity: "1", unitPrice: "7" },
      ],
    });
    const order = await s.ok(s.owner, "GET", `${orders}/${id}`);
    expect(order).toMatchObject({ taxFromCodes: true, taxAmount: "4.5" });
    expect(order.taxes).toEqual([
      expect.objectContaining({ code: "BUY9", base: "50", tax: "4.5" }),
    ]);
    expect(Number(order.total)).toBe(61.5);
  });
});

describe("a foreign currency", () => {
  it("keeps the day's rate and adds up in the company currency", async () => {
    const s = await scene();
    const customerId = await s.customer("Euro", {
      currency: "EUR",
      taxPercent: "0",
    });
    const quotes = `/sales/${s.workspaceId}/quotes`;
    const body = {
      customerId,
      lines: [
        { description: "Part", breaks: [{ quantity: "1", unitPrice: "100" }] },
      ],
    };
    const early = await s.ok(s.owner, "POST", quotes, body);
    const noRate = await s.ok(s.owner, "GET", `${quotes}/${early.id}`);
    expect(noRate).toMatchObject({
      currency: "EUR",
      companyCurrency: "USD",
      exchangeRate: null,
      companyTotal: null,
    });
    await s.ok(
      s.owner,
      "POST",
      `/costing/workspace/${s.workspaceId}/exchange-rates`,
      { currency: "EUR", rate: "1.1", validFrom: shiftDate(s.today, -5) },
    );
    const later = await s.ok(s.owner, "POST", quotes, body);
    const quote = await s.ok(s.owner, "GET", `${quotes}/${later.id}`);
    expect(Number(quote.exchangeRate)).toBe(1.1);
    expect(Number(quote.companyTotal)).toBe(110);
    const unpriced = await s.role("unpriced", { sales_quote: ["read"] });
    const hidden = await s.ok(unpriced, "GET", `${quotes}/${later.id}`);
    expect(hidden.companyTotal).toBeNull();

    // Invoices keep a rate too, and the dashboard adds up in dollars.
    await s.sent({
      customerId,
      lines: [{ description: "Part", quantity: "1", unitPrice: "100" }],
    });
    const dashboard = await s.ok(
      s.owner,
      "GET",
      `/sales/${s.workspaceId}/dashboard`,
    );
    expect(dashboard.companyCurrency).toBe("USD");
    expect(dashboard.invoicedByMonth).toEqual([
      expect.objectContaining({
        currency: "EUR",
        total: "100",
        companyTotal: "110",
      }),
    ]);
    await db
      .update(customerTable)
      .set({ currency: "GBP" })
      .where(eq(customerTable.id, customerId));
    await s.sent({
      customerId,
      lines: [{ description: "Part", quantity: "1", unitPrice: "10" }],
    });
    const mixed = await s.ok(
      s.owner,
      "GET",
      `/sales/${s.workspaceId}/dashboard`,
    );
    expect(
      mixed.invoicedByMonth.map((row: Json) => [
        row.currency,
        row.companyTotal,
      ]),
    ).toEqual([
      ["EUR", "110"],
      ["GBP", null],
    ]);
  });
});

describe("stock value", () => {
  async function stocked(s: Scene) {
    const itemId = await s.item("BOLT");
    await db
      .update(itemTable)
      .set({ tracking: "quantity" })
      .where(eq(itemTable.id, itemId));
    const [site] = await db
      .insert(siteTable)
      .values({ workspaceId: s.workspaceId, code: "MAIN", name: "Main" })
      .returning();
    const siteId = site?.id ?? "";
    const supplierId = await s.supplier("Acme");
    const orders = `${s.p}/orders`;
    const receive = async (quantity: string, unitPrice: string) => {
      const { id } = await s.ok(s.owner, "POST", orders, {
        supplierId,
        lines: [{ itemId, quantity, unitPrice }],
      });
      await s.ok(s.owner, "POST", `${orders}/${id}/release`, {
        acknowledgedWarnings: [
          "item_draft",
          "price_missing",
          "supplier_contact_missing",
        ],
      });
      const order = await s.ok(s.owner, "GET", `${orders}/${id}`);
      await s.ok(s.owner, "POST", `${orders}/${id}/receive`, {
        siteId,
        lines: [{ lineId: order.lines[0].id, quantity }],
      });
    };
    const remove = (quantity: string) =>
      s.ok(s.owner, "POST", `/inventory/${s.workspaceId}/adjustments`, {
        itemId,
        siteId,
        binId: null,
        mode: "remove",
        quantity,
        note: "Used",
      });
    const value = async (query = "", as: User = s.owner) =>
      s.ok(as, "GET", `${s.finance}/valuation${query}`);
    return { itemId, siteId, receive, remove, value };
  }

  it("is the average until the workspace switches, then first in first out", async () => {
    const s = await scene();
    const stock = await stocked(s);
    await stock.receive("10", "4");
    const before = await stock.value();
    expect(before).toMatchObject({ method: "average", currency: "USD" });
    expect(Number(before.totalValue)).toBe(40);

    const settings = await s.ok(s.owner, "PUT", `${s.finance}/settings`, {
      costingMethod: "fifo",
    });
    expect(settings.costingMethod).toBe("fifo");
    expect(settings.costingMethodSince).toBeTruthy();
    // What is there opens at its cost; nothing was revalued.
    expect(Number((await stock.value()).totalValue)).toBe(40);

    await stock.receive("10", "6");
    expect(Number((await stock.value()).totalValue)).toBe(100);
    // Twelve go: ten at 4, then two at 6.
    await stock.remove("12");
    const after = await stock.value();
    expect(after.method).toBe("fifo");
    expect(Number(after.totalValue)).toBe(48);
    expect(after.rows).toEqual([
      expect.objectContaining({ itemId: stock.itemId, siteId: stock.siteId }),
    ]);
    expect(Number(after.rows[0].onHand)).toBe(8);
    expect(Number(after.rows[0].unitCost)).toBe(6);
    // Before anything came in there was nothing.
    const early = await stock.value(`?date=${shiftDate(s.today, -30)}`);
    expect(Number(early.totalValue)).toBe(0);

    // Back to the average: later days use it again.
    const back = await s.ok(s.owner, "PUT", `${s.finance}/settings`, {
      costingMethod: "average",
    });
    expect(back.costingMethod).toBe("average");
    expect((await stock.value()).method).toBe("average");
    for (const person of [s.member, s.viewer]) {
      const res = await s.request(person, "GET", `${s.finance}/valuation`);
      expect(res.status).toBe(403);
      expect(withoutIds(res.text)).not.toContain("48");
    }
    await s.appOff("costing");
    const off = await s.request(s.owner, "GET", `${s.finance}/valuation`);
    expect(off.status).toBe(403);
  });
});

describe("budget control", () => {
  async function budgeted(control?: "off" | "warn" | "block") {
    const s = await scene();
    const { project } = await createProjectFixture({
      workspaceId: s.workspaceId,
    });
    if (control) {
      await s.ok(s.owner, "PUT", `${s.finance}/settings`, {
        budgetControl: control,
      });
    }
    await s.ok(s.owner, "PUT", `/costing/project/${project.id}/budget`, {
      budgets: [{ kind: "total", amountMinor: 10_000 }],
    });
    const supplierId = await s.supplier("Acme");
    const orders = `${s.p}/orders`;
    const order = async (unitPrice: string) =>
      (
        await s.ok(s.owner, "POST", orders, {
          supplierId,
          projectId: project.id,
          lines: [{ description: "Work", quantity: "1", unitPrice }],
        })
      ).id as string;
    const release = (id: string, acknowledgedWarnings: string[] = []) =>
      s.request(s.owner, "POST", `${orders}/${id}/release`, {
        acknowledgedWarnings,
      });
    const claim = (amountMinor: number, acknowledgedWarnings?: string[]) =>
      s.request(s.owner, "POST", `/costing/project/${project.id}/expenses`, {
        description: "Taxi",
        amountMinor,
        entryDate: s.today,
        acknowledgedWarnings,
      });
    return { ...s, project, order, release, claim };
  }

  it("asks nothing until an admin turns it on", async () => {
    const s = await budgeted();
    const settings = await s.ok(s.owner, "GET", `${s.finance}/settings`);
    expect(settings.budgetControl).toBe("off");
    expect((await s.release(await s.order("150"))).status).toBe(200);
    expect((await s.claim(20_000)).status).toBe(200);
    // Saving another setting leaves it off.
    const saved = await s.ok(s.owner, "PUT", `${s.finance}/settings`, {
      billPriceTolerancePct: "2",
    });
    expect(saved.budgetControl).toBe("off");
  });

  it("warns over budget and goes on once accepted", async () => {
    const s = await budgeted("warn");
    // 60 of 100: fine.
    expect((await s.release(await s.order("60"))).status).toBe(200);
    const second = await s.order("50");
    const warned = await s.release(second);
    expect(warned.status, warned.text).toBe(409);
    expect(problemCodes(warned)).toEqual(["budget_total_exceeded"]);
    // The warning names the project, never an amount.
    expect(warned.text).not.toMatch(/\b(50|60|100|110)\b/);
    const accepted = await s.release(second, ["budget_total_exceeded"]);
    expect(accepted.status, accepted.text).toBe(200);

    const claim = await s.claim(500);
    expect(claim.status).toBe(409);
    const taken = await s.claim(500, ["budget_total_exceeded"]);
    expect(taken.status, taken.text).toBe(200);
    // Never the person who claimed it.
    const admin = await addWorkspaceMember(s.workspaceId, "admin");
    const approve = (codes?: string[]) =>
      s.request(
        admin,
        "POST",
        `/costing/expense/${taken.json.id}/approve`,
        codes ? { acknowledgedWarnings: codes } : {},
      );
    expect((await approve()).status).toBe(409);
    expect((await approve(["budget_total_exceeded"])).status).toBe(200);

    // The project's costs show what is on order beside what was spent.
    const summary = await s.ok(
      s.owner,
      "GET",
      `/costing/project/${s.project.id}/summary`,
    );
    expect(summary.purchases.committedMinor).toBe(11_000);
    expect(summary.totalMinor).toBe(500);
  });

  it("blocks when the setting says so, and is silent when off", async () => {
    const blocked = await budgeted("block");
    const id = await blocked.order("150");
    const res = await blocked.release(id, ["budget_total_exceeded"]);
    expect(res.status, res.text).toBe(422);
    expect(problemCodes(res)).toEqual(["budget_total_exceeded"]);
    expect((await blocked.claim(20_000)).status).toBe(422);
    expect((await blocked.claim(9_000)).status).toBe(200);
    await blocked.ok(blocked.owner, "PUT", `${blocked.finance}/settings`, {
      budgetControl: "off",
    });
    expect((await blocked.release(id)).status).toBe(200);
  });

  it("is set by people with the budget right alone", async () => {
    const s = await budgeted("warn");
    const path = `/costing/project/${s.project.id}`;
    const body = { budgets: [{ kind: "total", amountMinor: 5 }] };
    const coster = await s.role("coster", {
      project: ["read"],
      cost: ["read"],
    });
    expect(
      (await s.request(coster, "PUT", `${path}/budget`, body)).status,
    ).toBe(403);
    expect(
      (await s.request(s.member, "PUT", `${path}/budget`, body)).status,
    ).toBe(403);
    const seen = await s.ok(coster, "GET", `${path}/summary`);
    expect(withoutIds(JSON.stringify(seen))).not.toContain("10000");
  });
});
