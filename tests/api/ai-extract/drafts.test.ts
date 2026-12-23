import { describe, expect, it } from "vitest";
import {
  type Draft,
  type DraftLine,
  draftRequest,
  groupQuantities,
  requestAnswers,
} from "../../../apps/api/src/ai-extract/drafts";
import {
  matchOrderLine,
  matchParty,
} from "../../../apps/api/src/ai-extract/match";
import {
  mostAlike,
  similarity,
} from "../../../apps/api/src/ai-extract/similar";

const lookups = {
  unitId: (printed: string | null) => (printed === "EA" ? "unit-each" : null),
  taxCodeId: (percent: string | null) => (percent === "19" ? "tax-19" : null),
  inLots: (itemId: string) => itemId === "steel",
};
const row = (over: Partial<DraftLine>, values: DraftLine["values"] = {}) => ({
  itemId: null,
  orderLineId: null,
  ...over,
  values,
});
const draft = (over: Partial<Draft>): Draft => ({
  partyId: "party",
  partyName: "Nord Steel",
  orderId: null,
  siteId: null,
  values: {},
  notes: null,
  lines: [],
  ...over,
});
const body = (kind: Parameters<typeof draftRequest>[0], input: Draft) =>
  draftRequest(kind, "ws", input, lookups)?.body as Record<string, never>;

describe("rows with the same part in several quantities", () => {
  const part = (quantity: string, over = {}) =>
    row({}, { part_number: "P-10", quantity, unit_price: "1", ...over });

  it("become one line", () => {
    const groups = groupQuantities([part("10"), part("50"), part("100")]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.lines).toHaveLength(3);
  });

  it("stay apart for another revision or the same quantity", () => {
    expect(
      groupQuantities([part("10"), part("50", { revision: "B" }), part("10")]),
    ).toHaveLength(3);
  });
});

describe("what each document becomes", () => {
  it("bills order lines without the receipts' own lines", () => {
    expect(
      body(
        "supplier_bill",
        draft({
          orderId: "po",
          values: { reference: "INV-77", bill_date: "2026-03-04", total: "5" },
          lines: [
            row(
              { orderLineId: "line-1" },
              { quantity: "2", unit_price: "2.5", tax_percent: "19" },
            ),
          ],
        }),
      ),
    ).toEqual({
      supplierId: "party",
      supplierReference: "INV-77",
      billDate: "2026-03-04",
      orderIds: ["po"],
      fromReceipts: false,
      lines: [
        {
          orderLineId: "line-1",
          quantity: "2",
          unitPrice: "2.5",
          taxCodeId: "tax-19",
        },
      ],
    });
  });

  it("quotes a customer's request with its quantities and no prices", () => {
    expect(
      body(
        "customer_request",
        draft({
          values: { reference: "RFQ 9" },
          lines: ["10", "50"].map((quantity) =>
            row(
              {},
              {
                part_number: "D-1",
                description: "Shaft",
                revision: "B",
                quantity,
                unit: "EA",
              },
            ),
          ),
        }),
      ),
    ).toEqual({
      customerId: "party",
      reference: "RFQ 9",
      lines: [
        {
          description: "Shaft, Rev B",
          customerPartNumber: "D-1",
          unitId: "unit-each",
          breaks: [{ quantity: "10" }, { quantity: "50" }],
        },
      ],
    });
  });

  it("leaves a unit out for an item, which has its own", () => {
    const made = body(
      "customer_order",
      draft({
        lines: [row({ itemId: "item" }, { quantity: "3", unit: "EA" })],
      }),
    );
    expect(made.lines).toEqual([{ itemId: "item", quantity: "3" }]);
  });

  it("receives matched rows only, with the supplier's lot", () => {
    const made = body(
      "packing_slip",
      draft({
        siteId: "site",
        lines: [
          row({ itemId: "steel" }, { quantity: "5", lot_number: "H-1" }),
          row({ itemId: "bolt" }, { quantity: "9", lot_number: "H-2" }),
          row({}, { quantity: "1", description: "Pallet" }),
        ],
      }),
    );
    expect(made).toMatchObject({ kind: "receipt", siteId: "site" });
    expect(made.lines).toEqual([
      {
        itemId: "steel",
        quantity: "5",
        lots: [{ quantity: "5", supplierLot: "H-1" }],
      },
      { itemId: "bolt", quantity: "9", note: "H-2" },
    ]);
  });

  it("answers a request line by line", () => {
    const answers = requestAnswers(
      draft({
        lines: [
          row({ orderLineId: "a" }, { quantity: "10", unit_price: "2" }),
          row(
            { orderLineId: "a" },
            { quantity: "50", unit_price: "1.8", lead_time_days: "14" },
          ),
          row({}, { quantity: "1" }),
        ],
      }),
    );
    expect(answers).toEqual([
      {
        lineId: "a",
        body: {
          prices: [
            { quantity: "10", unitPrice: "2" },
            { quantity: "50", unitPrice: "1.8", leadTimeDays: 14 },
          ],
        },
      },
    ]);
  });
});

const read = (values: Record<string, string>) =>
  Object.entries(values).map(([key, value]) => ({
    key,
    value,
    text: value,
    check: null,
    place: null,
  }));

describe("matching without a model", () => {
  const party = (id: string, name: string, over = {}) => ({
    id,
    number: id,
    name,
    currency: null,
    taxId: null,
    email: null,
    ...over,
  });
  const parties = [
    party("a", "Nord Steel GmbH", { taxId: "DE 123" }),
    party("b", "Nord Stahl"),
    party("c", "Acme Tools"),
  ];

  it("knows a supplier by tax ID before its name", () => {
    const { exact } = matchParty(
      { fields: read({ party_name: "Acme Tools", party_tax_id: "DE-123" }) },
      parties,
    );
    expect(exact?.id).toBe("a");
  });

  it("offers alike names without choosing one", () => {
    const { exact, candidates } = matchParty(
      { fields: read({ party_name: "Nord Steel Trading" }) },
      parties,
    );
    expect(exact).toBeNull();
    expect(candidates.map(({ id }) => id)).toEqual(["a", "b"]);
  });

  it("does not choose between two suppliers of one name", () => {
    const { exact, candidates } = matchParty(
      { fields: read({ party_name: "ACME Tools Ltd." }) },
      [...parties, party("d", "Acme Tools Inc")],
    );
    expect(exact).toBeNull();
    expect(candidates.map(({ id }) => id)).toEqual(["c", "d"]);
  });

  const orderLine = (id: string, over: object) => ({
    id,
    itemId: null,
    itemNumber: null,
    description: "",
    partNumber: null,
    quantity: "1",
    outstanding: "1",
    quantities: [],
    unitPrice: null,
    unit: null,
    ...over,
  });
  const order = {
    lines: [
      orderLine("1", { partNumber: "P-10", description: "Flat bar" }),
      orderLine("2", { itemNumber: "BLT-8", description: "Bolt M8" }),
      orderLine("3", { partNumber: "P-10", description: "Flat bar, long" }),
    ],
  };
  const line = (values: Record<string, string>) => ({
    place: null,
    cells: read(values),
  });

  it("matches an order's line by number and leaves twins to the person", () => {
    expect(
      matchOrderLine(line({ our_part_number: "blt 8" }), order).orderLineId,
    ).toBe("2");
    const twin = matchOrderLine(line({ part_number: "P10" }), order);
    expect(twin.orderLineId).toBeNull();
    expect(twin.orderLineIds.slice(0, 2)).toEqual(["1", "3"]);
  });

  it("orders names by what they share", () => {
    expect(similarity("Hex bolt M8x40", "Bolt M8x40 hex")).toBe(1);
    expect(similarity("Hex bolt", "Paint")).toBe(0);
    expect(
      mostAlike(
        ["paint", "hex nut", "hex bolt"],
        (name) => similarity("hex bolt", name),
        2,
      ),
    ).toEqual(["hex bolt", "hex nut"]);
  });
});
