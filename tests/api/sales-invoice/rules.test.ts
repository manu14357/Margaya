import { describe, expect, it } from "vitest";
import type { CompanyProfile } from "../../../apps/api/src/company-profile/service";
import {
  billedDifference,
  billedPerLine,
} from "../../../apps/api/src/sales-invoice/action";
import { suggestedQuantity } from "../../../apps/api/src/sales-invoice/create";
import { invoicePdfSpec } from "../../../apps/api/src/sales-invoice/pdf";
import type { InvoiceSnapshot } from "../../../apps/api/src/sales-invoice/snapshot";
import {
  invoiceActions,
  isOverdue,
} from "../../../apps/api/src/sales-invoice/status";

const everything = () => true;

describe("what an invoice allows", () => {
  it("changes a draft only, and voids a sent one only", () => {
    expect(invoiceActions("draft", everything)).toEqual([
      "edit",
      "delete",
      "send",
      "email",
    ]);
    expect(invoiceActions("sent", everything)).toEqual([
      "email",
      "pay",
      "void",
    ]);
    expect(invoiceActions("paid", everything)).toEqual(["email", "unpay"]);
    expect(invoiceActions("voided", everything)).toEqual([]);
  });

  it("is overdue from the day after its due date, while it is open", () => {
    const due = { dueDate: "2026-12-12" };
    expect(isOverdue({ ...due, status: "sent" }, "2026-12-12")).toBe(false);
    expect(isOverdue({ ...due, status: "sent" }, "2026-12-13")).toBe(true);
    expect(isOverdue({ ...due, status: "paid" }, "2026-12-13")).toBe(false);
    expect(isOverdue({ ...due, status: "draft" }, "2026-12-13")).toBe(false);
  });
});

describe("how much is billed of an order", () => {
  const line = (over: Partial<Parameters<typeof suggestedQuantity>[0]> = {}) =>
    ({
      kind: "item",
      quantity: "10",
      shippedQuantity: "0",
      invoicedQuantity: "0",
      closedShortAt: null,
      ...over,
    }) as Parameters<typeof suggestedQuantity>[0];

  it("suggests what left and isn't billed yet", () => {
    expect(suggestedQuantity(line())).toBe("0");
    expect(suggestedQuantity(line({ shippedQuantity: "4" }))).toBe("4");
    expect(
      suggestedQuantity(
        line({ shippedQuantity: "4", invoicedQuantity: "1.5" }),
      ),
    ).toBe("2.5");
    // Billed ahead of the shipping.
    expect(
      suggestedQuantity(line({ shippedQuantity: "4", invoicedQuantity: "6" })),
    ).toBe("0");
  });

  it("suggests a charge in full, once", () => {
    const charge = { kind: "charge" as const, quantity: "1" };
    expect(suggestedQuantity(line(charge))).toBe("1");
    expect(suggestedQuantity(line({ ...charge, invoicedQuantity: "1" }))).toBe(
      "0",
    );
  });

  it("adds lines of one order line together, in decimals", () => {
    const billed = [
      { orderLineId: "a", quantity: "0.1" },
      { orderLineId: "a", quantity: "0.2" },
      { orderLineId: null, quantity: "5" },
    ];
    expect([...billedPerLine(billed)]).toEqual([["a", "0.3"]]);
  });

  it("tells the order only what changed", () => {
    const before = [
      { orderLineId: "a", quantity: "2" },
      { orderLineId: "b", quantity: "1" },
      { orderLineId: "c", quantity: "3" },
    ];
    const after = [
      { orderLineId: "a", quantity: "5" },
      { orderLineId: "c", quantity: "3" },
    ];
    expect(billedDifference(before, after)).toEqual([
      { orderLineId: "a", quantity: "3" },
      { orderLineId: "b", quantity: "-1" },
    ]);
  });
});

describe("the PDF", () => {
  const invoice: InvoiceSnapshot = {
    version: 1,
    number: "INV-00001",
    currency: "USD",
    invoiceDate: "2026-12-01",
    dueDate: "2026-12-31",
    customer: { name: "Globex", number: "C-1", taxId: null },
    contact: null,
    billTo: null,
    customerPo: "PO-77",
    orderNumber: "SO-00001",
    jobNumber: null,
    terms: null,
    customerNotes: null,
    taxPercent: "20",
    subtotal: "1234.5",
    tax: "246.9",
    total: "1481.4",
    lines: [
      {
        id: "l1",
        itemNumber: "IT-1",
        description: "Bracket",
        customerPartNumber: "GX-9",
        quantity: "4",
        unitCode: "EA",
        unitPrice: "308.625",
        discountPercent: "0",
        amount: "1234.5",
      },
    ],
  };
  const company = {
    displayName: "Seller Inc",
    legalName: "Seller Inc",
    taxId: "TAX-1",
  } as CompanyProfile;
  const print = (over: Partial<Parameters<typeof invoicePdfSpec>[0]> = {}) =>
    invoicePdfSpec({
      invoice,
      company,
      prices: true,
      status: "sent",
      locale: "en-US",
      ...over,
    });

  it("prints the amounts, and the tax that was charged", () => {
    const text = JSON.stringify(print());
    for (const wanted of ["$1,234.50", "$246.90", "$1,481.40", "GX-9"]) {
      expect(text).toContain(wanted);
    }
    expect(text).not.toContain("lines.discount");
    expect(print().fileName).toBe("INV-00001");
  });

  it("holds no amount for someone who may not read prices", () => {
    const text = JSON.stringify(print({ prices: false }));
    expect(text).not.toMatch(/\$|1,?234|1,?481|308|unitPrice|totals/);
    expect(text).toContain("Bracket");
  });

  it("says when it is a draft or void", () => {
    expect(JSON.stringify(print({ status: "draft" }))).toContain("draftNote");
    expect(JSON.stringify(print({ status: "voided" }))).toContain("voidNote");
    expect(print({ status: "draft" }).fileName).toBe("INV-00001-draft");
  });
});
