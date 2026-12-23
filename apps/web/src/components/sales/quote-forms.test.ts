import { describe, expect, it } from "vitest";
import type { QuoteLine } from "@/fetchers/sales/quotes";
import { quoteLineDraft, quoteLineInput } from "./quote-line-draft";

const saved: QuoteLine = {
  id: "l1",
  kind: "item",
  item: { id: "i1", number: "IT-1", name: "Bracket", unitCode: "EA" },
  description: "Bracket",
  customerPartNumber: "C-9",
  unitId: "u1",
  unitCode: "EA",
  noQuote: false,
  noQuoteReason: null,
  unitCost: "3.100000",
  taxCodeId: null,
  taxCode: null,
  taxRate: null,
  note: null,
  internalNote: null,
  acceptedBreakId: null,
  breaks: [
    {
      id: "b1",
      quantity: "10.000000",
      unitPrice: "5.000000",
      discountPercent: "0.000",
      amount: "50.00",
      priceSource: "List A",
      priced: true,
      leadTimeDays: null,
      priceTrace: null,
      unitCost: null,
      costBreakdown: null,
      markupPercent: null,
      markups: null,
      marginPercent: "38",
    },
    {
      id: "b2",
      quantity: "100.000000",
      unitPrice: "4.500000",
      discountPercent: "2.500",
      amount: "438.75",
      priceSource: "manual",
      priced: true,
      leadTimeDays: 14,
      priceTrace: null,
      unitCost: null,
      costBreakdown: null,
      markupPercent: null,
      markups: null,
      marginPercent: "29",
    },
  ],
};

const all = { prices: true, costs: true };

describe("a quote line's form", () => {
  it("keeps a typed price and sends a listed one as null", () => {
    const draft = quoteLineDraft(saved);
    expect(draft.breaks.map((entry) => entry.unitPrice)).toEqual([null, "4.5"]);
    expect(quoteLineInput(draft, draft, all)).toEqual({
      kind: "item",
      itemId: "i1",
      description: "Bracket",
      noQuote: false,
      noQuoteReasonId: null,
      note: null,
      internalNote: null,
      breaks: [
        {
          id: "b1",
          quantity: "10",
          unitPrice: null,
          discountPercent: "0",
          leadTimeDays: null,
        },
        {
          id: "b2",
          quantity: "100",
          unitPrice: "4.5",
          discountPercent: "2.5",
          leadTimeDays: 14,
        },
      ],
    });
  });

  it("leaves a price made from the cost alone until one is typed", () => {
    const [entry] = saved.breaks;
    if (!entry) throw new Error("no quantity");
    const draft = quoteLineDraft({
      ...saved,
      breaks: [{ ...entry, priceSource: "markup", unitPrice: "27.600000" }],
    });
    expect(draft.breaks[0]).toMatchObject({
      unitPrice: null,
      fromCost: "27.6",
    });
    expect(quoteLineInput(draft, draft, all).breaks?.[0]).not.toHaveProperty(
      "unitPrice",
    );
    const typed = {
      ...draft,
      breaks: draft.breaks.map((row) => ({ ...row, unitPrice: "30" })),
    };
    expect(quoteLineInput(typed, draft, all).breaks?.[0]).toMatchObject({
      unitPrice: "30",
    });
  });

  it("leaves out prices and costs the reader can't see", () => {
    const draft = quoteLineDraft(saved);
    const changed = { ...draft, unitCost: "9" };
    const input = quoteLineInput(changed, draft, {
      prices: false,
      costs: false,
    });
    expect(JSON.stringify(input)).not.toMatch(/unitPrice|discount|unitCost/);
  });

  it("sends a cost only when it was changed", () => {
    const draft = quoteLineDraft(saved);
    expect(quoteLineInput(draft, draft, all)).not.toHaveProperty("unitCost");
    expect(
      quoteLineInput({ ...draft, unitCost: "" }, draft, all),
    ).toMatchObject({ unitCost: null });
  });

  it("gives a charge one price at the quantity 1", () => {
    const draft = {
      ...quoteLineDraft(null),
      kind: "charge" as const,
      description: "Tooling",
    };
    draft.breaks = [
      { ...draft.breaks[0], quantity: "5", unitPrice: "450" },
    ] as typeof draft.breaks;
    const input = quoteLineInput(draft, quoteLineDraft(null), all);
    expect(input).toMatchObject({
      kind: "charge",
      itemId: null,
      breaks: [{ quantity: "1", unitPrice: "450" }],
    });
  });

  it("keeps the quantities of a line it doesn't quote", () => {
    const draft = { ...quoteLineDraft(saved), noQuote: true, reasonId: "r1" };
    const input = quoteLineInput(draft, quoteLineDraft(saved), all);
    expect(input).toMatchObject({ noQuote: true, noQuoteReasonId: "r1" });
    expect(input).not.toHaveProperty("breaks");
  });
});
