import { describe, expect, it } from "vitest";
import { actionLines } from "../../../apps/api/src/ai-commercial/planning";
import {
  comparisonLines,
  lateOrderLines,
} from "../../../apps/api/src/ai-commercial/purchasing";
import {
  type QuoteCheck,
  quoteChecks,
  readTopics,
} from "../../../apps/api/src/ai-commercial/sales";
import {
  changeLines,
  moment,
  whyLines,
} from "../../../apps/api/src/ai-commercial/scheduling";
import {
  alike,
  type ComparedLine,
  matchLines,
  wordsOf,
} from "../../../apps/api/src/ai-commercial/similar-quotes";

// What code puts among the facts, and what it finds without a model.

const line = (over: Partial<ComparedLine> = {}): ComparedLine => ({
  kind: "item",
  itemNumber: null,
  customerPartNumber: null,
  description: "",
  ...over,
});

describe("similar quote lines", () => {
  it("prefers the item, then the customer's part number, then the words", () => {
    const bracket = line({
      itemNumber: "P-100",
      customerPartNumber: "NW-7",
      description: "Bracket, steel 40x20",
    });
    expect(matchLines(bracket, line({ itemNumber: "p-100 " }))?.by).toBe(
      "item",
    );
    expect(matchLines(bracket, line({ customerPartNumber: "nw-7" }))?.by).toBe(
      "part_number",
    );
    expect(
      matchLines(bracket, line({ description: "steel bracket, painted" }))?.by,
    ).toBe("words");
    expect(
      matchLines(bracket, line({ description: "Welded frame" })),
    ).toBeNull();
  });

  it("never matches charges, or two lines without a number", () => {
    const charge = line({ kind: "charge", description: "Tooling cost" });
    expect(matchLines(charge, charge)).toBeNull();
    expect(matchLines(line(), line())).toBeNull();
  });

  it("asks for more than one shared word", () => {
    expect(alike(wordsOf("Bracket"), wordsOf("Bracket for the door"))).toBe(
      0.5,
    );
    expect(alike(wordsOf("Steel plate"), wordsOf("Steel frame"))).toBe(0);
    expect(alike(wordsOf(""), wordsOf("Steel"))).toBe(0);
    expect(
      alike(wordsOf("Bracket steel black"), wordsOf("Bracket oak long wide")),
    ).toBeLessThan(0.5);
  });
});

type Checked = Parameters<typeof quoteChecks>[0];

describe("what a quote leaves open", () => {
  const of = (quote: Partial<Record<keyof Checked, unknown>>) => {
    const checks = quoteChecks(
      {
        contact: null,
        shipTo: null,
        reference: null,
        expiresOn: null,
        terms: null,
        lines: [],
        ...quote,
      } as unknown as Checked,
      "2027-03-08",
    );
    return (check: QuoteCheck) => checks.find((one) => one.check === check);
  };
  const goods = (over: object = {}) => ({
    kind: "item",
    noQuote: false,
    breaks: [{ quantity: "10", priced: true, leadTimeDays: 7 }],
    ...over,
  });

  it("counts lines without a quantity, a price or a lead time", () => {
    const check = of({
      lines: [
        goods(),
        goods({ breaks: [] }),
        goods({
          breaks: [{ quantity: "5", priced: false, leadTimeDays: null }],
        }),
        // Not quoted, and a charge: neither needs a quantity or lead time.
        goods({ noQuote: true, breaks: [] }),
        {
          kind: "charge",
          noQuote: false,
          breaks: [{ quantity: "1", priced: true, leadTimeDays: null }],
        },
      ],
    });
    expect(check("lines")).toMatchObject({ ok: true });
    expect(check("quantities")).toMatchObject({ ok: false, count: 1 });
    expect(check("prices")).toMatchObject({ ok: false, count: 1 });
    expect(check("lead_times")).toMatchObject({ ok: false, count: 1 });
    expect(check("contact")?.ok).toBe(false);
  });

  it("minds a day that is over, not a missing one", () => {
    expect(of({})("valid_until")?.ok).toBe(true);
    expect(of({ expiresOn: "2027-03-08" })("valid_until")?.ok).toBe(true);
    expect(of({ expiresOn: "2027-03-07" })("valid_until")?.ok).toBe(false);
  });
});

describe("what a request says", () => {
  it("counts only passages that stand in the request", () => {
    const topics = readTopics(
      {
        topics: [
          { topic: "quantity", quote: "  50   pieces " },
          { topic: "material", quote: "stainless steel" },
          { topic: "finish", quote: "" },
          { topic: "quantity", quote: "steel" },
        ],
      },
      "We need 50\npieces of the bracket in steel.",
    );
    const quoteOf = (topic: string) =>
      topics.find((one) => one.topic === topic)?.quote;
    expect(topics).toHaveLength(10);
    expect(quoteOf("quantity")).toBe("50 pieces");
    // Made up: the request says steel, not stainless steel.
    expect(quoteOf("material")).toBeNull();
    expect(quoteOf("finish")).toBeNull();
    expect(quoteOf("packaging")).toBeNull();
  });
});

describe("facts about the schedule", () => {
  const say = moment("UTC");
  const why = (over: object, order: object = {}) =>
    whyLines(
      {
        name: "Mill",
        status: "waiting",
        workCenter: { name: "Mill 2" },
        start: null,
        end: null,
        needBy: null,
        delay: null,
        workMinutes: 10,
        setupMinutes: 0,
        before: [],
        qualified: null,
        material: [],
        order: {
          number: "WO-1",
          status: "released",
          dueDate: "2027-03-10",
          projectedEnd: null,
          late: false,
          deadline: "soft",
          stale: false,
          ...order,
        },
        ...over,
      } as unknown as Parameters<typeof whyLines>[0],
      say,
    ).join("\n");

  it("does not call work without a time in the plan free and on time", () => {
    const paused = why({}, { status: "paused" });
    expect(paused).toContain("its order is paused");
    expect(paused).not.toMatch(/Nothing holds it back|on time/);
    expect(why({}, { status: "draft" })).toContain("its order is a draft");
    expect(why({ status: "done" }, { status: "closed" })).toContain(
      "This operation is done.",
    );
    const planned = why(
      { start: new Date("2027-03-08T08:00:00Z") },
      { projectedEnd: new Date("2027-03-08T10:00:00Z") },
    );
    expect(planned).toContain("Nothing holds it back");
    expect(planned).toContain("The order is on time.");
  });

  it("does not promise a due date to an order that finds no time", () => {
    const text = changeLines(
      "WO-1",
      {
        finish: null,
        currentFinish: null,
        dueDate: "2027-03-10",
        late: false,
        operations: [],
        displaced: [],
        hiddenDisplaced: 0,
      } as unknown as Parameters<typeof changeLines>[1],
      say,
    ).join("\n");
    expect(text).toContain("never, it finds no time");
    expect(text).not.toContain("on time");
  });
});

describe("facts for a planner and a buyer", () => {
  it("says why something is short, and names no hidden order", () => {
    const action = {
      kind: "order",
      item: {
        id: "i1",
        number: "M-1",
        revision: null,
        name: "Steel",
        unit: "kg",
      },
      site: { id: "s1", name: "Main" },
      quantity: "20",
      currentDate: null,
      suggestedDate: "2027-03-22",
      // Seven days late: the plan moved it to the day it ran.
      latestOrderDate: "2027-03-08",
      supplier: { id: "u1", name: "M Steel" },
      target: null,
      reason: {
        code: "short",
        params: {
          quantity: "20",
          week: 12,
          sourceType: "work_order",
          source: "",
          more: 2,
          late: 7,
        },
      },
    } as unknown as Parameters<typeof actionLines>[0];
    const week = {
      number: 12,
      projected: "5",
      demand: [],
      supply: [],
      planned: [],
    } as unknown as Parameters<typeof actionLines>[1];
    const text = actionLines(action, week, "2027-03-08").join("\n");
    expect(text).toContain("Suggestion: Buy new goods");
    expect(text).toContain(
      "Reason: 20 kg short in week 12, needed for a work order not named here and 2 more.",
    );
    expect(text).toContain("Latest day to order or start: 2027-03-01");
    expect(text).toContain("That day was 7 days ago.");
    // The week's stock already counts on the order that is suggested.
    expect(text).toContain("once this suggestion and all other orders are in");
    expect(text).not.toContain("Without this suggestion");
    const move = { ...action, kind: "expedite" };
    expect(actionLines(move, week, "2027-03-08").join("\n")).toContain(
      "Without this suggestion, expected stock at the end of week 12: 5 kg.",
    );
  });

  it("lists only the late lines of an order, without a price", () => {
    const order = {
      number: "PO-00012",
      supplierReference: "A-9",
      orderDate: "2027-01-10",
      supplier: { name: "Acme" },
      contact: null,
      lines: [
        {
          late: true,
          item: { number: "BOLT", unitCode: "EA" },
          description: "Bolt M8",
          supplierPartNumber: "AC-77",
          outstandingQuantity: "40",
          unitCode: "BOX",
          dueDate: "2027-03-01",
          unitPrice: "6.66",
        },
        { late: false, item: null, description: "Nut M8", dueDate: null },
      ],
    } as unknown as Parameters<typeof lateOrderLines>[0];
    const text = lateOrderLines(order, "2027-03-08").join("\n");
    expect(text).toContain("still to come 40 BOX; due 2027-03-01, 7 days late");
    expect(text).not.toContain("Nut");
    expect(text).not.toContain("6.66");
  });

  it("works out how much more an offer costs than the lowest", () => {
    const cell = (over: object) => ({
      quantity: "100",
      leadTimeDays: 7,
      best: false,
      selected: false,
      ...over,
    });
    const quote = (id: string, name: string, over: object = {}) => ({
      id,
      supplier: { name },
      answered: true,
      status: "received",
      currency: "USD",
      validUntil: null,
      expired: false,
      rateMissing: false,
      shippingCost: null,
      ...over,
    });
    const text = comparisonLines({
      currency: "USD",
      pricesHidden: false,
      quotes: [
        quote("a", "Alpha"),
        quote("b", "Beta"),
        quote("c", "Gamma", { answered: false, status: "declined" }),
      ],
      lines: [
        {
          item: { number: "BOLT" },
          description: "Bolt",
          unitCode: "EA",
          noBidQuoteIds: [],
          cells: [
            cell({ quoteId: "a", comparable: "125", leadTimeDays: null }),
            cell({ quoteId: "b", comparable: "100", best: true }),
          ],
        },
      ],
    } as unknown as Parameters<typeof comparisonLines>[0]).join("\n");
    expect(text).toContain("Beta, for 100 EA: 100 USD, lowest amount");
    expect(text).toContain("Alpha, for 100 EA: 125 USD, 25% more");
    expect(text).toContain("no lead time given");
    expect(text).toContain("Gamma: declined to quote");
  });
});
