import { INCOTERMS, PURCHASE_ORDER_STATUSES } from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { allowedActionsField, postingProblemSchema } from "../utils/posting";
import { ORDER_LINE_KINDS } from "./types";

const status = z.enum(PURCHASE_ORDER_STATUSES);
const day = z.string().nullable();
const quantity = z
  .string()
  .openapi({ description: "Decimal text, in the line's purchase unit." });
const money = z.string().nullable().openapi({
  description:
    "Decimal text in the order's currency. Null when you may not see prices.",
});
const named = z.object({ id: z.string(), name: z.string() });
const task = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  projectId: z.string(),
});

export const orderSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status,
    amending: z.boolean(),
    revision: z.number(),
    supplier: named,
    buyer: named.nullable(),
    project: named.nullable(),
    orderDate: day,
    requiredDate: day,
    promisedDate: day,
    dueDate: day.openapi({
      description: "The first day something still to come is due.",
    }),
    late: z.boolean(),
    currency: z.string(),
    total: money,
    lineCount: z.number(),
    completeLineCount: z.number(),
    sentAt: nullableResponseTimestamp,
    acknowledgedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
  })
  .openapi("PurchaseOrderSummary");

export const orderListSchema = z
  .object({ orders: z.array(orderSummarySchema), total: z.number() })
  .openapi("PurchaseOrderList");

export const orderLineSchema = z
  .object({
    id: z.string(),
    kind: z.enum(ORDER_LINE_KINDS),
    item: z
      .object({
        id: z.string(),
        number: z.string(),
        name: z.string(),
        unitCode: z.string(),
        tracking: z.string(),
      })
      .nullable(),
    description: z.string(),
    supplierPartNumber: z.string().nullable(),
    quantity,
    unitId: z.string().nullable(),
    unitCode: z.string().nullable(),
    conversionFactor: z.string().openapi({
      description: "One purchase unit, in the item's own unit.",
    }),
    unitPrice: money,
    setupPrice: money,
    amount: money,
    requiredDate: day,
    promisedDate: day,
    dueDate: day,
    late: z.boolean(),
    receivedQuantity: quantity,
    outstandingQuantity: quantity,
    complete: z.boolean(),
    shortClosedAt: nullableResponseTimestamp,
    shortClosedBy: named.nullable(),
    lastReceivedAt: nullableResponseTimestamp,
    task: task.nullable(),
    note: z.string().nullable(),
    taxCodeId: z.string().nullable(),
    taxCode: z.string().nullable().openapi({
      description: "The tax code's label; null without a code.",
    }),
    taxRate: z.string().nullable().openapi({
      description: "The copy of the code's rate the line keeps, in percent.",
    }),
  })
  .openapi("PurchaseOrderLine");

export const orderSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status,
    amending: z.boolean().openapi({
      description: "A released order is being changed; receipts wait.",
    }),
    changeReason: z.string().nullable(),
    revision: z.number().openapi({
      description: "0 before the first release; each release adds one.",
    }),
    supplier: named.extend({ status: z.string() }),
    contact: named
      .extend({ email: z.string().nullable(), phone: z.string().nullable() })
      .nullable(),
    location: named.extend({ address: z.array(z.string()) }).nullable(),
    currency: z.string(),
    orderDate: day,
    requiredDate: day,
    promisedDate: day,
    supplierReference: z.string().nullable(),
    shipToSite: named.nullable(),
    shipToText: z.string().nullable(),
    paymentTerms: z.string().nullable(),
    shippingMethod: z.string().nullable(),
    incoterm: z.enum(INCOTERMS).nullable(),
    carrier: z.string().nullable(),
    internalNotes: z.string().nullable(),
    supplierNotes: z.string().nullable(),
    subtotal: money,
    shippingCost: money,
    taxAmount: money,
    total: money,
    approvedTotal: money,
    taxFromCodes: z.boolean().openapi({
      description:
        "True when a line has a tax code: the tax is worked out from the codes, not typed.",
    }),
    taxes: z
      .array(
        z.object({
          taxCodeId: z.string().nullable(),
          code: z.string().nullable(),
          rate: z.string(),
          base: money,
          tax: money,
        }),
      )
      .openapi({ description: "The tax per code, when lines carry codes." }),
    pricesHidden: z.boolean(),
    project: named.nullable(),
    buyer: named.nullable(),
    createdBy: named.nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
    releasedBy: named.nullable(),
    releasedAt: nullableResponseTimestamp,
    closedBy: named.nullable(),
    closedAt: nullableResponseTimestamp,
    closeReason: z.string().nullable(),
    sentAt: nullableResponseTimestamp,
    sentTo: z.string().nullable(),
    acknowledgedAt: nullableResponseTimestamp,
    acknowledgedBy: z.string().nullable(),
    acknowledgementNote: z.string().nullable(),
    approval: z
      .object({
        status: z.string(),
        approvers: z.array(named.extend({ decision: z.string().nullable() })),
      })
      .nullable(),
    approvalTask: task.nullable(),
    requestTask: task.nullable(),
    supplierQuote: z.object({ id: z.string(), number: z.string() }).nullable(),
    inventoryOn: z.boolean().openapi({
      description: "Whether a receipt also moves stock.",
    }),
    allowedActions: allowedActionsField,
    lines: z.array(orderLineSchema),
    receipts: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        status: z.string(),
        postingDate: day,
        reference: z.string().nullable(),
        siteName: z.string().nullable().openapi({
          description: "Null for a drop shipment to the customer.",
        }),
        receivedBy: z.string().nullable(),
      }),
    ),
  })
  .openapi("PurchaseOrder");

export const createdOrderSchema = z
  .object({ id: z.string(), number: z.string() })
  .openapi("CreatedPurchaseOrder");

export const orderRevisionsSchema = z
  .object({
    revisions: z.array(
      z.object({
        revision: z.number(),
        reason: z.string().nullable(),
        createdAt: responseTimestamp,
        createdBy: z.string().nullable(),
        lineCount: z.number(),
        currency: z.string(),
        total: money,
        changes: z
          .object({
            added: z.array(z.string()),
            removed: z.array(z.string()),
            quantities: z.array(
              z.object({
                line: z.string(),
                from: z.string(),
                to: z.string(),
              }),
            ),
          })
          .nullable(),
      }),
    ),
  })
  .openapi("PurchaseOrderRevisions");

export const lineDefaultsSchema = z
  .object({
    description: z.string(),
    supplierPartNumber: z.string().nullable(),
    unitId: z.string().nullable(),
    unitCode: z.string().nullable(),
    itemUnitCode: z.string(),
    conversionFactor: z.string(),
    unitPrice: money,
  })
  .openapi("PurchaseOrderLineDefaults");

export const releaseCheckSchema = z
  .object({
    problems: z.array(postingProblemSchema),
    approval: z.object({ policyName: z.string() }).nullable().openapi({
      description: "The approval policy that covers this order, if any.",
    }),
  })
  .openapi("PurchaseOrderReleaseCheck");

export const releaseResultSchema = z
  .object({ outcome: z.enum(["released", "in_approval"]) })
  .openapi("PurchaseOrderReleaseResult");

export const receiptResultSchema = z
  .object({ documentId: z.string(), number: z.string() })
  .openapi("PurchaseOrderReceipt");

export const savedPricesSchema = z
  .object({ saved: z.number() })
  .openapi("SavedPurchaseOrderPrices");

export const emailDraftSchema = z
  .object({
    available: z.boolean().openapi({
      description: "Whether this server can send email.",
    }),
    to: z.array(z.string()),
    subject: z.string(),
    message: z.string(),
    sentAt: nullableResponseTimestamp,
    sentTo: z.string().nullable(),
  })
  .openapi("PurchaseOrderEmailDraft");

export const sentEmailSchema = z
  .object({
    sent: z.literal(true),
    replayed: z.boolean().openapi({
      description: "True when the key was used before: nothing went out now.",
    }),
  })
  .openapi("SentPurchaseOrder");

const spend = {
  currency: z.string(),
  orders: z.number(),
  total: z.string(),
};

export const purchasingDashboardSchema = z
  .object({
    today: z.string(),
    counts: z.object({
      open: z.number(),
      late: z.number(),
      dueSoon: z.number(),
      unconfirmed: z.number(),
      draft: z.number(),
      inApproval: z.number(),
    }),
    pricesHidden: z.boolean(),
    openValue: z
      .array(z.object({ currency: z.string(), total: z.string() }))
      .nullable(),
    months: z.array(z.string()).openapi({
      description: "The months asked for, YYYY-MM, oldest first.",
    }),
    spendByMonth: z.array(z.object({ month: z.string(), ...spend })).nullable(),
    spendBySupplier: z
      .array(z.object({ supplierId: z.string(), name: z.string(), ...spend }))
      .nullable(),
    lateLines: z.array(
      z.object({
        id: z.string(),
        order: z.object({ id: z.string(), number: z.string() }),
        supplier: named,
        buyerName: z.string().nullable(),
        item: z.string().nullable(),
        description: z.string(),
        quantity,
        outstandingQuantity: quantity,
        unitCode: z.string().nullable(),
        dueDate: z.string(),
      }),
    ),
    moreLateLines: z.boolean(),
  })
  .openapi("PurchasingDashboard");
