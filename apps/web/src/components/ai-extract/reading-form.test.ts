import { describe, expect, it } from "vitest";
import type {
  DocumentMatch,
  DocumentReading,
} from "@/fetchers/ai-extract/readings";
import {
  checkTotals,
  draftBody,
  formProblems,
  initialForm,
  isReadableFile,
  KINDS,
  kindsForRecord,
  lineAmount,
  missingPart,
  ratesWithoutCode,
  shownFields,
  valueProblem,
  withMatch,
} from "./reading-form";

const cell = (key: string, value: string | null, text = value ?? "") => ({
  key,
  text,
  value,
  check: null,
  place: { page: 1, box: { x: 0, y: 0, w: 0.1, h: 0.1 } },
});

function reading(
  kind: DocumentReading["kind"],
  fields: ReturnType<typeof cell>[],
  lines: ReturnType<typeof cell>[][],
): DocumentReading {
  return {
    id: "r1",
    kind,
    status: "read",
    fileName: "doc.pdf",
    contentType: "application/pdf",
    size: 10,
    pageCount: 1,
    pages: [{ page: 1, width: 600, height: 800 }],
    looksLike: null,
    truncated: false,
    fields,
    lines: lines.map((cells) => ({ place: null, cells })),
    earlier: [],
    result: null,
    canUndo: false,
    progress: null,
    createdAt: "2026-12-22T00:00:00.000Z",
    updatedAt: "2026-12-22T00:00:00.000Z",
  } as DocumentReading;
}

const bill = reading(
  "supplier_bill",
  [
    cell("reference", "INV-7"),
    cell("currency", "eur"),
    cell("subtotal", "150.00"),
    cell("tax_total", "28.50"),
    cell("total", "178.50"),
  ],
  [
    [
      cell("description", "Bolts"),
      cell("quantity", "10"),
      cell("unit_price", "5"),
      cell("tax_percent", "19"),
      cell("amount", "50"),
    ],
    [
      cell("description", "Nuts"),
      cell("quantity", "20"),
      cell("unit_price", "5"),
      cell("tax_percent", "19"),
      cell("amount", "100"),
    ],
  ],
);

describe("lineAmount", () => {
  it("multiplies quantity and price, less a discount", () => {
    expect(lineAmount({ quantity: "3", unit_price: "2.5" })).toBe("7.5");
    expect(
      lineAmount({ quantity: "2", unit_price: "50", discount_percent: "10" }),
    ).toBe("90");
    expect(lineAmount({ quantity: "2" })).toBeNull();
    expect(lineAmount({ quantity: "two", unit_price: "1" })).toBeNull();
  });
});

describe("checkTotals", () => {
  it("agrees when the printed totals add up", () => {
    const totals = checkTotals("supplier_bill", initialForm(bill), ["19"]);
    expect(totals?.rows).toEqual([
      { key: "subtotal", printed: "150.00", computed: "150", differs: false },
      { key: "tax_total", printed: "28.50", computed: "28.5", differs: false },
      { key: "total", printed: "178.50", computed: "178.5", differs: false },
    ]);
    expect(totals?.lines.every((line) => !line.differs)).toBe(true);
  });

  it("counts no tax that the bill will not have", () => {
    // No code for 19 %: the draft would come out without its tax.
    const uncoded = checkTotals("supplier_bill", initialForm(bill), ["20"]);
    expect(uncoded?.rows.slice(1)).toEqual([
      { key: "tax_total", printed: "28.50", computed: "0", differs: true },
      { key: "total", printed: "178.50", computed: "150", differs: true },
    ]);
    expect(ratesWithoutCode(initialForm(bill), ["20"])).toEqual(["19"]);
    expect(ratesWithoutCode(initialForm(bill), ["19.0"])).toEqual([]);
    // A tax printed only beside the totals is on no line either.
    const bare = initialForm(bill);
    for (const line of bare.lines) line.values.tax_percent = "";
    expect(
      checkTotals("supplier_bill", bare, ["19"])?.rows.at(-1),
    ).toMatchObject({ computed: "150", differs: true });
  });

  it("shows a misread line and the totals it throws off", () => {
    const form = initialForm(bill);
    form.lines[1].values.quantity = "2";
    const totals = checkTotals("supplier_bill", form, ["19"]);
    expect(totals?.lines[1]).toEqual({
      computed: "10",
      printed: "100",
      differs: true,
    });
    expect(totals?.rows.find((row) => row.key === "subtotal")).toMatchObject({
      computed: "60",
      differs: true,
    });
  });

  it("leaves out lines the person drops", () => {
    const form = initialForm(bill);
    form.lines[1].include = false;
    expect(
      checkTotals("supplier_bill", form, ["19"])?.rows.find(
        (row) => row.key === "subtotal",
      ),
    ).toMatchObject({ computed: "50", differs: true });
  });

  it("adds shipping to a quote's lines", () => {
    const quote = reading(
      "supplier_quote",
      [cell("shipping_cost", "15"), cell("total", "115")],
      [[cell("quantity", "4"), cell("unit_price", "25")]],
    );
    expect(checkTotals("supplier_quote", initialForm(quote), [])?.rows).toEqual(
      [
        { key: "lines", printed: null, computed: "100", differs: false },
        { key: "total", printed: "115", computed: "115", differs: false },
      ],
    );
  });

  it("has nothing to add up without amounts", () => {
    const request = reading("customer_request", [], [[cell("quantity", "1")]]);
    expect(
      checkTotals("customer_request", initialForm(request), []),
    ).toBeNull();
  });
});

describe("values", () => {
  it("names what can't be sent", () => {
    expect(valueProblem("number", "1,5")).toBe("number");
    expect(valueProblem("number", " 12.50 ")).toBeNull();
    expect(valueProblem("date", "2026-13-40")).toBe("date");
    expect(valueProblem("date", "2026-12-22")).toBeNull();
    expect(valueProblem("days", "3.5")).toBe("days");
    expect(valueProblem("text", "EURO", "currency")).toBe("currency");
    expect(valueProblem("text", "")).toBeNull();
  });

  it("checks only the lines kept", () => {
    const form = initialForm(bill);
    form.lines[0].values.quantity = "ten";
    expect(formProblems("supplier_bill", form)).toEqual(["0.quantity"]);
    form.lines[0].include = false;
    expect(formProblems("supplier_bill", form)).toEqual([]);
  });

  it("hides prices from people who may not see them", () => {
    const keys = shownFields(KINDS.supplier_bill.lines, false).map(
      (field) => field.key,
    );
    expect(keys).not.toContain("unit_price");
    expect(keys).not.toContain("amount");
    expect(keys).toContain("tax_percent");
  });
});

describe("withMatch", () => {
  const match = {
    party: { type: "supplier", id: "s1", source: "exact", candidates: [] },
    order: { id: "po1", source: "exact", candidates: [], details: null },
    lines: [
      {
        source: "exact",
        itemId: "i1",
        orderLineId: "ol1",
        items: [],
        orderLineIds: [],
      },
      {
        source: null,
        itemId: null,
        orderLineId: null,
        items: [],
        orderLineIds: [],
      },
    ],
    lots: [
      {
        id: "lot1",
        number: "L1",
        supplierLot: null,
        itemNumber: "P",
        itemName: "Part",
        line: 0,
      },
      {
        id: "lot2",
        number: "L2",
        supplierLot: null,
        itemNumber: "P",
        itemName: "Part",
        line: null,
      },
    ],
    prices: true,
    existing: [],
    taxRates: [],
    taxRate: null,
  } as unknown as DocumentMatch;

  it("takes what code found, but never over a choice", () => {
    const form = initialForm(bill);
    form.lines[0].itemId = "mine";
    const next = withMatch(form, match);
    expect(next.partyId).toBe("s1");
    expect(next.orderId).toBe("po1");
    expect(next.lines[0]).toMatchObject({ itemId: "mine", orderLineId: "ol1" });
    expect(next.lines[1]).toMatchObject({ itemId: null });
    expect(next.lotIds).toEqual(["lot1"]);
  });
});

describe("the one tax rate of the totals", () => {
  const match = {
    party: { id: null },
    order: { id: null },
    lines: [],
    lots: [],
    taxRates: ["19"],
    taxRate: "19",
  } as unknown as DocumentMatch;
  const bare = () => {
    const form = initialForm(bill);
    for (const line of form.lines) line.values.tax_percent = "";
    return form;
  };
  const rates = (form: ReturnType<typeof bare>) =>
    form.lines.map((line) => line.values.tax_percent);
  const lines = [0, 1].map(() => ({ itemId: null, orderLineId: null }));
  const found = { ...match, lines } as unknown as DocumentMatch;

  it("goes on the lines once, and never over a rate that is there", () => {
    const filled = withMatch(bare(), found);
    expect(rates(filled)).toEqual(["19", "19"]);
    expect(
      checkTotals("supplier_bill", filled, ["19"])?.rows.every(
        (row) => !row.differs,
      ),
    ).toBe(true);
    // The person took it off, then chose another supplier.
    for (const line of filled.lines) line.values.tax_percent = "";
    expect(rates(withMatch(filled, found))).toEqual(["", ""]);
    const own = bare();
    own.lines[0].values.tax_percent = "7";
    expect(rates(withMatch(own, found))).toEqual(["7", ""]);
  });
});

describe("draftBody", () => {
  it("sends the kept lines, clean values and no hidden prices", () => {
    const form = initialForm(bill);
    form.partyId = "s1";
    form.lines[1].include = false;
    form.notes = "  ";
    const body = draftBody("supplier_bill", form, {
      prices: false,
      partyName: null,
    });
    expect(body).toMatchObject({
      partyId: "s1",
      orderId: null,
      siteId: null,
      notes: null,
      lotIds: [],
    });
    expect(body.values).toMatchObject({ reference: "INV-7", currency: "EUR" });
    expect(body.values).not.toHaveProperty("total");
    expect(body.lines).toHaveLength(1);
    expect(body.lines?.[0].values).not.toHaveProperty("unit_price");
    expect(body.lines?.[0].values).toMatchObject({ quantity: "10" });
  });

  it("sends a site only for a packing slip without an order", () => {
    const slip = reading("packing_slip", [], [[cell("quantity", "1")]]);
    const form = { ...initialForm(slip), siteId: "site1" };
    const options = { prices: true, partyName: null };
    expect(draftBody("packing_slip", form, options).siteId).toBe("site1");
    expect(
      draftBody("packing_slip", { ...form, orderId: "po1" }, options).siteId,
    ).toBeNull();
  });
});

describe("files", () => {
  it("offers the kinds a record's files can be", () => {
    expect(kindsForRecord("purchase_order")).toContain("packing_slip");
    expect(kindsForRecord("customer")).toEqual([
      "customer_request",
      "customer_order",
    ]);
    expect(kindsForRecord("machine")).toEqual([]);
  });

  it("wants more than nothing of what is kept, except on a certificate", () => {
    const form = initialForm({
      fields: [],
      lines: [
        { place: null, cells: [cell("quantity", "-5")] },
        { place: null, cells: [cell("quantity", "0.0001")] },
      ],
    } as never);
    expect(formProblems("supplier_bill", form)).toEqual(["0.quantity"]);
    expect(valueProblem("number", "0", "quantity")).toBe("positive");
    // A credit's price may be below zero.
    expect(valueProblem("number", "-5", "unit_price")).toBeNull();
    expect(formProblems("certificate", form)).toEqual([]);
  });

  it("asks only for what the draft needs", () => {
    const form = initialForm({ fields: [], lines: [] } as never);
    const line = {
      key: "line-0",
      include: true,
      itemId: null,
      orderLineId: null,
      values: {},
    };
    expect(missingPart("supplier_bill", form)).toBe("missing");
    expect(
      missingPart("supplier_bill", { ...form, partyId: "s1", lines: [line] }),
    ).toBeNull();
    // A certificate without a readable row still belongs on its lot.
    expect(missingPart("certificate", { ...form, partyId: "s1" })).toBe(
      "missingLots",
    );
    expect(
      missingPart("certificate", { ...form, partyId: "s1", lotIds: ["l1"] }),
    ).toBeNull();
    expect(missingPart("packing_slip", { ...form, lines: [line] })).toBe(
      "missingSite",
    );
    expect(missingPart("packing_slip", { ...form, orderId: "o1" })).toBeNull();
  });

  it("reads only PDFs and pictures", () => {
    expect(
      isReadableFile({ fileName: "a.pdf", mimeType: "application/pdf" }),
    ).toBe(true);
    expect(isReadableFile({ fileName: "scan.JPG" })).toBe(true);
    // Only an upload is turned into a PNG first; a record's file is not.
    expect(
      isReadableFile({ fileName: "scan.webp", mimeType: "image/webp" }),
    ).toBe(false);
    expect(
      isReadableFile({ fileName: "part.step", mimeType: "model/step" }),
    ).toBe(false);
  });
});
