import { selfApprovalSchema } from "../../approval-policy/self-approval-schema";
import {
  SUPPLIER_BILL_KINDS,
  SUPPLIER_BILL_STATUSES,
  SUPPLIER_CREDIT_REASONS,
} from "../../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../../openapi";

// Response schemas of the supplier bill routes. Amounts are
// decimal strings in the bill's currency unless the field says otherwise.

const money = z.string().openapi({ example: "125.50" });
const status = z.enum(SUPPLIER_BILL_STATUSES);
const kind = z.enum(SUPPLIER_BILL_KINDS);
const link = z.object({ id: z.string(), number: z.string() }).nullable();
const matchResult = z.enum(["ok", "mismatch"]).nullable();

export const supplierBillProblemSchema = z
  .object({
    code: z.string().openapi({
      description:
        "receipt_voided, receipt_other_order, not_received, quantity_over_received, price_above_receipt or price_below_receipt; on a credit credit_over_returned, credit_over_billed, credit_over_bill or credit_return_again.",
    }),
    values: z.record(z.string(), z.string()).optional(),
  })
  .openapi("SupplierBillLineProblem");

export const supplierBillListSchema = z
  .object({
    bills: z.array(
      z.object({
        id: z.string(),
        kind,
        number: z.string(),
        supplierId: z.string(),
        supplierName: z.string(),
        supplierReference: z.string().nullable(),
        status,
        matchResult,
        billDate: z.string(),
        dueDate: z.string().nullable(),
        paidOn: z.string().nullable(),
        currency: z.string(),
        total: money,
        createdAt: responseTimestamp,
      }),
    ),
    nextOffset: z.number().nullable(),
    owed: z
      .array(
        z.object({
          currency: z.string(),
          bills: money,
          credits: money,
          total: money,
        }),
      )
      .openapi({
        description:
          "With unpaid only: what the listed bills come to per currency, over all pages, less the credits not used yet.",
      }),
  })
  .openapi("SupplierBillList");

export const supplierBillDetailSchema = z
  .object({
    id: z.string(),
    kind,
    creditedBill: link.openapi({ description: "Of a credit: its bill." }),
    supplierReturn: link.openapi({ description: "Of a credit: its return." }),
    credits: z
      .array(
        z.object({ id: z.string(), number: z.string(), status, total: money }),
      )
      .openapi({
        description:
          "Credits of this bill that are not void, on projects you can see.",
      }),
    otherCredits: money.openapi({
      description:
        "What approved credits on projects you can't see take off this bill, without saying which.",
    }),
    toPay: money.openapi({
      description: "The total less the approved credits of this bill.",
    }),
    number: z.string(),
    supplierId: z.string(),
    supplierName: z.string(),
    supplierReference: z.string().nullable(),
    status,
    billDate: z.string(),
    dueDate: z.string().nullable(),
    currency: z.string(),
    companyCurrency: z.string(),
    exchangeRate: z.string().nullable().openapi({
      description:
        "One unit of the bill's currency in the company currency, on the bill date; null when no rate was known.",
    }),
    subtotal: money,
    taxTotal: money,
    total: money,
    taxes: z.array(
      z.object({
        taxCodeId: z.string(),
        code: z.string().nullable(),
        taxRate: z.string(),
        base: money,
        tax: money,
      }),
    ),
    priceVariance: money.openapi({
      description:
        "The purchase price variance of the lines: bill price against receipt price on the received units.",
    }),
    matchResult,
    matchedAt: nullableResponseTimestamp,
    overrideReason: z.string().nullable(),
    overrideByName: z.string().nullable(),
    approvedAt: nullableResponseTimestamp,
    approvedByName: z.string().nullable(),
    paidOn: z.string().nullable(),
    paidMarkedByName: z.string().nullable(),
    voidedAt: nullableResponseTimestamp,
    voidedByName: z.string().nullable(),
    voidReason: z.string().nullable(),
    notes: z.string().nullable(),
    createdAt: responseTimestamp,
    createdByName: z.string().nullable(),
    ownBill: z.boolean().openapi({
      description:
        "You entered this bill or changed what it says, so someone else has to approve it.",
    }),
    selfApproval: selfApprovalSchema,
    updatedAt: responseTimestamp,
    lines: z.array(
      z.object({
        id: z.string(),
        position: z.number(),
        orderLineId: z.string().nullable(),
        orderId: z.string().nullable(),
        orderNumber: z.string().nullable(),
        receiptId: z.string().nullable(),
        receiptNumber: z.string().nullable(),
        itemId: z.string().nullable(),
        itemNumber: z.string().nullable(),
        itemName: z.string().nullable(),
        description: z.string(),
        quantity: z.string(),
        unitPrice: money,
        taxCodeId: z.string().nullable(),
        taxCode: z.string().nullable(),
        taxRate: z.string().nullable(),
        amount: money,
        creditReason: z.enum(SUPPLIER_CREDIT_REASONS).nullable(),
        receiptPrice: z.string().nullable(),
        priceVariance: z.string().nullable(),
        matchProblems: z.array(supplierBillProblemSchema).nullable(),
      }),
    ),
  })
  .openapi("SupplierBillDetail");

export const billableOrdersSchema = z
  .object({
    orders: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        currency: z.string(),
        status: z.string(),
        lines: z.array(
          z.object({
            id: z.string(),
            description: z.string(),
            itemId: z.string().nullable(),
            quantity: z.string(),
            received: z.string(),
            billed: z.string(),
            toBill: z.string(),
          }),
        ),
      }),
    ),
  })
  .openapi("BillableOrders");

export const billReceiptsSchema = z
  .object({
    receipts: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        orderId: z.string().nullable(),
        postingDate: z.string().nullable(),
        status: z.string(),
      }),
    ),
  })
  .openapi("SupplierBillReceipts");

const tieOutFigures = {
  receivedValue: money,
  billedValue: money,
  openReceipts: money.openapi({
    description: "Received and not billed, at the receipt price.",
  }),
  billsAhead: money.openapi({
    description: "Billed and not received, at the receipt price.",
  }),
};

export const billTieOutSchema = z
  .object({
    rows: z.array(
      z.object({
        orderLineId: z.string(),
        orderId: z.string(),
        orderNumber: z.string(),
        supplierId: z.string(),
        supplierName: z.string(),
        currency: z.string(),
        description: z.string(),
        itemNumber: z.string().nullable(),
        received: z.string(),
        billed: z.string(),
        receiptPrice: money,
        ...tieOutFigures,
      }),
    ),
    truncated: z.boolean(),
    totals: z.array(z.object({ currency: z.string(), ...tieOutFigures })),
  })
  .openapi("SupplierBillTieOut");

export const priceVarianceSchema = z
  .object({
    companyCurrency: z.string(),
    lines: z.array(
      z.object({
        lineId: z.string(),
        billId: z.string(),
        billNumber: z.string(),
        billDate: z.string(),
        supplierId: z.string(),
        supplierName: z.string(),
        currency: z.string(),
        exchangeRate: z.string().nullable(),
        orderNumber: z.string().nullable(),
        itemId: z.string().nullable(),
        itemNumber: z.string().nullable(),
        itemName: z.string().nullable(),
        description: z.string(),
        quantity: z.string(),
        unitPrice: money,
        receiptPrice: z.string().nullable(),
        priceVariance: money,
        companyVariance: z.string().nullable().openapi({
          description:
            "The variance in the company currency through the bill's rate; null without a rate.",
        }),
        inStockShare: z.string().openapi({
          description:
            "The share (0 to 1) of the line's received units still in stock now: from their cost layers under first in, first out, else the item's stock on hand up to the units received. 0 for a line without an item.",
        }),
        inStockVariance: z.string().nullable().openapi({
          description:
            "The part of companyVariance on units still in stock; null without a rate.",
        }),
        usedVariance: z.string().nullable().openapi({
          description:
            "The part of companyVariance on units already used; null without a rate.",
        }),
      }),
    ),
    truncated: z.boolean(),
    total: money.openapi({ description: "In the company currency." }),
    totalInStock: z.string().openapi({
      description: "The part of the total on units still in stock.",
    }),
    totalUsed: z.string().openapi({
      description: "The part of the total on units already used.",
    }),
    unconverted: z.number().openapi({
      description:
        "Lines left out of the total because their bill had no rate.",
    }),
  })
  .openapi("PurchasePriceVariance");
