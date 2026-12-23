import { describe, expect, it } from "vitest";
import { chosenBreaks } from "../../../apps/api/src/sales-quote/answer";
import { compareQuotes } from "../../../apps/api/src/sales-quote/compare";
import { orderLinesOf } from "../../../apps/api/src/sales-quote/convert";
import {
  marginPercent,
  netPrice,
  quoteTotals,
} from "../../../apps/api/src/sales-quote/money";
import { quoteLinkDays } from "../../../apps/api/src/sales-quote/share";
import type {
  QuoteSnapshot,
  SnapshotBreak,
  SnapshotLine,
} from "../../../apps/api/src/sales-quote/snapshot";
import {
  allowedQuoteActions,
  effectiveStatus,
  quoteAllows,
  statusBeforeReplaced,
} from "../../../apps/api/src/sales-quote/status";

const TODAY = "2026-12-12";
const everything = () => true;

const entry = (
  id: string,
  quantity: string,
  unitPrice: string,
  more: Partial<SnapshotBreak> = {},
): SnapshotBreak => ({
  id,
  quantity,
  unitPrice,
  discountPercent: "0",
  priceSource: "manual",
  amount: "0",
  leadTimeDays: null,
  ...more,
});
const line = (id: string, more: Partial<SnapshotLine> = {}): SnapshotLine => ({
  id,
  kind: "item",
  itemId: null,
  itemNumber: null,
  description: id,
  customerPartNumber: null,
  unitId: null,
  unitCode: "pcs",
  noQuote: false,
  note: null,
  breaks: [entry(`${id}-1`, "1", "10")],
  ...more,
});
const quote = (
  lines: SnapshotLine[],
  more: Partial<QuoteSnapshot> = {},
): QuoteSnapshot => ({
  version: 1,
  number: "Q-1",
  revision: 0,
  quoteDate: TODAY,
  expiresOn: null,
  reference: null,
  currency: "USD",
  taxPercent: "0",
  terms: null,
  customerNotes: null,
  customer: { id: "c1", number: "C-1", name: "Acme" },
  contact: null,
  billTo: null,
  shipTo: null,
  owner: null,
  lines,
  ...more,
});

describe("a quote's status", () => {
  it("ends the day after its last day, only while it waits", () => {
    const sent = { status: "sent" as const, expiresOn: TODAY };
    expect(effectiveStatus(sent, TODAY)).toBe("sent");
    expect(effectiveStatus(sent, "2026-12-13")).toBe("expired");
    expect(effectiveStatus({ ...sent, expiresOn: null }, "2030-01-01")).toBe(
      "sent",
    );
    expect(effectiveStatus({ ...sent, status: "accepted" }, "2030-01-01")).toBe(
      "accepted",
    );
  });

  it("is answered once, and only while it is out", () => {
    for (const status of [
      "draft",
      "accepted",
      "partly_accepted",
      "lost",
      "expired",
      "cancelled",
      "replaced",
    ] as const) {
      expect(quoteAllows("accept", status, false), status).toBe(false);
    }
    expect(quoteAllows("accept", "sent", false)).toBe(true);
  });

  it("makes one order, which then holds the quote as it is", () => {
    expect(allowedQuoteActions("accepted", false, everything)).toEqual(
      expect.arrayContaining(["convert", "revise", "cancel"]),
    );
    const ordered = allowedQuoteActions("accepted", true, everything);
    for (const action of ["convert", "revise", "cancel"]) {
      expect(ordered).not.toContain(action);
    }
    expect(ordered).toContain("copy");
  });

  it("offers only what the person may do", () => {
    const reader = allowedQuoteActions("draft", false, () => false);
    expect(reader).toEqual([]);
  });

  it("comes back when the draft that replaced it is thrown away", () => {
    const answered = { answeredAt: new Date(), expiresOn: "2026-01-01" };
    const taken = { noQuote: false, kind: "item", taken: true };
    const left = { ...taken, taken: false };
    const notQuoted = { ...left, noQuote: true };
    expect(statusBeforeReplaced(answered, [taken, notQuoted], TODAY)).toBe(
      "accepted",
    );
    expect(statusBeforeReplaced(answered, [taken, left], TODAY)).toBe(
      "partly_accepted",
    );
    expect(statusBeforeReplaced(answered, [left], TODAY)).toBe("lost");
    const open = { answeredAt: null, expiresOn: TODAY };
    expect(statusBeforeReplaced(open, [left], TODAY)).toBe("sent");
    expect(statusBeforeReplaced(open, [left], "2026-12-13")).toBe("expired");
  });
});

describe("a quote's money", () => {
  const header = { currency: "USD", taxPercent: "10", answeredAt: null };
  const priced = (breaks: SnapshotBreak[], acceptedBreakId?: string) => ({
    noQuote: false,
    acceptedBreakId: acceptedBreakId ?? null,
    breaks,
  });
  const steps = [entry("a", "10", "5"), entry("b", "100", "4")];
  const freight = priced([entry("f", "1", "25")]);

  it("counts the smallest quantity until someone chose", () => {
    expect(quoteTotals(header, [priced(steps), freight])).toMatchObject({
      subtotal: "75",
      tax: "7.5",
      total: "82.5",
      from: true,
    });
  });

  it("counts the lowest total, also when a bigger quantity costs less", () => {
    // A minimum charge makes 1 piece dearer than 10.
    const minimum = [entry("m", "1", "80"), entry("n", "10", "5")];
    expect(quoteTotals(header, [priced(minimum)])).toMatchObject({
      subtotal: "50",
      from: true,
    });
  });

  it("counts what was taken afterwards, and leaves the rest out", () => {
    const totals = quoteTotals(header, [
      priced(steps, "b"),
      priced([entry("c", "1", "999")]),
      priced([entry("f", "1", "25")], "f"),
    ]);
    expect(totals).toMatchObject({ subtotal: "425", from: false });
  });

  it("never counts a line that is not quoted", () => {
    expect(
      quoteTotals(header, [{ ...priced(steps), noQuote: true }, freight]),
    ).toMatchObject({ subtotal: "25", from: false });
  });

  it("takes the discount off before the margin", () => {
    const price = { unitPrice: "10", discountPercent: "20" };
    expect(netPrice(price)).toBe("8");
    expect(marginPercent(price, "6")).toBe("25");
    expect(marginPercent(price, "10")).toBe("-25");
    expect(marginPercent(price, null)).toBeNull();
    expect(
      marginPercent({ unitPrice: "0", discountPercent: "0" }, "6"),
    ).toBeNull();
  });
});

describe("a customer's answer", () => {
  const lines = [
    line("a", { breaks: [entry("a1", "1", "9"), entry("a2", "5", "8")] }),
    line("b"),
    line("no", { noQuote: true }),
    line("freight", { kind: "charge" }),
  ];

  it("takes one quantity of the chosen lines, and every charge", () => {
    expect([...chosenBreaks(lines, [{ lineId: "a", breakId: "a2" }])]).toEqual([
      ["a", "a2"],
      ["freight", "freight-1"],
    ]);
  });

  it("refuses what was not offered", () => {
    const refuse = (...choices: [string, string][]) =>
      expect(() =>
        chosenBreaks(
          lines,
          choices.map(([lineId, breakId]) => ({ lineId, breakId })),
        ),
      ).toThrow(/lines:/);
    refuse(["no", "no-1"]);
    refuse(["a", "b-1"]);
    refuse(["elsewhere", "a1"]);
    refuse(["a", "a1"], ["a", "a2"]);
    refuse();
    refuse(["freight", "freight-1"]);
  });

  it("may be a plain yes when there are only charges", () => {
    expect(chosenBreaks([line("f", { kind: "charge" })], []).size).toBe(1);
  });

  it("becomes order lines with the offered price, never a later one", () => {
    const offer = quote([
      line("a", {
        breaks: [
          entry("a1", "1", "9"),
          entry("a2", "5", "8", { discountPercent: "5", leadTimeDays: 20 }),
        ],
      }),
      line("b"),
    ]);
    expect(
      orderLinesOf(
        offer,
        [
          { id: "a", acceptedBreakId: "a2" },
          { id: "b", acceptedBreakId: null },
        ],
        TODAY,
      ),
    ).toEqual([
      expect.objectContaining({
        quoteLineId: "a",
        quantity: "5",
        unitPrice: "8",
        discountPercent: "5",
        promisedDate: "2027-01-01",
      }),
    ]);
  });
});

describe("a quote's link", () => {
  it("stands at least until the quote ends, and one day more", () => {
    expect(quoteLinkDays(30, TODAY, null)).toBe(30);
    expect(quoteLinkDays(7, TODAY, "2027-01-11")).toBeGreaterThanOrEqual(31);
  });
});

describe("comparing two quotes", () => {
  it("finds nothing between a quote and itself", () => {
    const same = quote([line("a"), line("b")]);
    expect(compareQuotes(same, same)).toEqual({
      fields: [],
      lines: [],
      sameLines: 2,
    });
  });

  it("names what was added, removed and changed", () => {
    const before = quote(
      [
        line("a", { itemId: "i1", itemNumber: "P-1" }),
        line("gone"),
        line("same"),
      ],
      { terms: "30 days" },
    );
    const after = quote(
      [
        line("a2", {
          itemId: "i1",
          itemNumber: "P-1",
          breaks: [entry("x", "1", "12"), entry("y", "10", "11")],
        }),
        line("new"),
        // A new row with the same words is the same line.
        line("other-id", { description: "SAME " }),
      ],
      { terms: "14 days", revision: 1 },
    );
    const result = compareQuotes(before, after);
    expect(result.fields).toEqual([
      { field: "terms", before: "30 days", after: "14 days" },
    ]);
    expect(
      result.lines.map(({ change, description }) => [change, description]),
    ).toEqual([
      ["changed", "a2"],
      ["added", "new"],
      ["changed", "SAME "],
      ["removed", "gone"],
    ]);
    expect(result.lines[0]?.breaks).toMatchObject([
      {
        quantity: "1",
        before: { unitPrice: "10" },
        after: { unitPrice: "12" },
      },
      { quantity: "10", before: null, after: { unitPrice: "11" } },
    ]);
    // A listed price's origin never leaves with the comparison.
    expect(JSON.stringify(result)).not.toContain("priceSource");
  });
});
