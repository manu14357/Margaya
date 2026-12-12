import { SALES_INVOICE_STATUSES } from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { allowedActionsField } from "../utils/posting";

const status = z.enum(SALES_INVOICE_STATUSES);
const quantity = z.string().openapi({
  description: "Decimal text, in the line's unit.",
});
const money = z.string().nullable().openapi({
  description:
    "Decimal text in the invoice's currency. Null when you may not see prices.",
});
const named = z.object({ id: z.string(), name: z.string() });
const link = z.object({ id: z.string(), number: z.string() }).nullable();
const overdue = z.boolean().openapi({
  description: "Sent, not paid, and past its due date in the workspace.",
});

export const invoiceSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status,
    overdue,
    customer: named,
    order: link,
    serviceJob: link,
    customerPo: z.string().nullable(),
    invoiceDate: z.string(),
    dueDate: z.string(),
    paidOn: z.string().nullable(),
    currency: z.string(),
    total: money,
    createdAt: responseTimestamp,
  })
  .openapi("SalesInvoiceSummary");

export const invoiceListSchema = z
  .object({ invoices: z.array(invoiceSummarySchema), total: z.number() })
  .openapi("SalesInvoiceList");

export const owedSchema = z
  .object({
    pricesHidden: z.boolean(),
    currencies: z.array(
      z.object({
        currency: z.string(),
        openCount: z.number().openapi({
          description: "Sent and not paid, overdue ones included.",
        }),
        overdueCount: z.number(),
        open: money,
        overdue: money,
      }),
    ),
  })
  .openapi("SalesInvoicesOwed");

export const invoiceLineSchema = z
  .object({
    id: z.string(),
    item: z
      .object({ id: z.string(), number: z.string(), name: z.string() })
      .nullable(),
    description: z.string(),
    customerPartNumber: z.string().nullable(),
    quantity,
    unitId: z.string().nullable(),
    unitCode: z.string().nullable(),
    unitPrice: money,
    discountPercent: z.string().nullable(),
    amount: money,
    orderLine: z
      .object({
        id: z.string(),
        quantity,
        shippedQuantity: quantity,
        invoicedQuantity: quantity.openapi({
          description: "On all invoices that stand, drafts included.",
        }),
      })
      .nullable(),
  })
  .openapi("SalesInvoiceLine");

export const invoiceSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status,
    overdue,
    customer: named.extend({ number: z.string(), status: z.string() }),
    contact: named.extend({ email: z.string().nullable() }).nullable(),
    billToId: z.string().nullable(),
    billTo: z.array(z.string()).openapi({
      description: "The address, line by line; fixed when it was sent.",
    }),
    order: link,
    serviceJob: link,
    customerPo: z.string().nullable(),
    currency: z.string(),
    taxPercent: z.string(),
    invoiceDate: z.string(),
    dueDate: z.string(),
    terms: z.string().nullable(),
    customerNotes: z.string().nullable(),
    subtotal: money,
    tax: money,
    total: money,
    pricesHidden: z.boolean(),
    createdBy: named.nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
    sentBy: named.nullable(),
    sentAt: nullableResponseTimestamp,
    emailedAt: nullableResponseTimestamp,
    emailedTo: z.string().nullable(),
    paidOn: z.string().nullable(),
    paidNote: z.string().nullable(),
    voidedBy: named.nullable(),
    voidedAt: nullableResponseTimestamp,
    voidReason: z.string().nullable(),
    allowedActions: allowedActionsField,
    lines: z.array(invoiceLineSchema),
  })
  .openapi("SalesInvoice");

export const createdInvoiceSchema = z
  .object({ id: z.string(), number: z.string() })
  .openapi("CreatedSalesInvoice");

export const ordersToInvoiceSchema = z
  .object({
    orders: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        customerName: z.string(),
        customerPo: z.string().nullable(),
        ready: z.boolean().openapi({
          description:
            "Something left, or is a charge, and isn't invoiced yet.",
        }),
      }),
    ),
  })
  .openapi("SalesOrdersToInvoice");

export const orderLinesSchema = z
  .object({
    orderId: z.string(),
    orderNumber: z.string(),
    canInvoice: z.boolean().openapi({
      description:
        "False for a draft, a closed or cancelled order, and one that needs approval again.",
    }),
    lines: z.array(
      z.object({
        orderLineId: z.string(),
        kind: z.string(),
        itemNumber: z.string().nullable(),
        description: z.string(),
        unitCode: z.string().nullable(),
        quantity,
        shippedQuantity: quantity,
        invoicedQuantity: quantity,
        remainingQuantity: quantity.openapi({
          description: "What can still be invoiced.",
        }),
        suggestedQuantity: quantity.openapi({
          description: "What left and isn't invoiced yet.",
        }),
      }),
    ),
  })
  .openapi("SalesOrderLinesToInvoice");

export const lineDefaultsSchema = z
  .object({
    description: z.string(),
    customerPartNumber: z.string().nullable(),
    unitId: z.string().nullable(),
    unitCode: z.string().nullable(),
    unitPrice: money,
  })
  .openapi("SalesInvoiceLineDefaults");

export const emailDraftSchema = z
  .object({
    available: z.boolean().openapi({
      description: "Whether this server can send email.",
    }),
    to: z.array(z.string()),
    subject: z.string(),
    message: z.string(),
    emailedAt: nullableResponseTimestamp,
    emailedTo: z.string().nullable(),
  })
  .openapi("SalesInvoiceEmailDraft");

export const sentEmailSchema = z
  .object({
    sent: z.literal(true),
    replayed: z.boolean().openapi({
      description: "True when the key was used before: nothing went out now.",
    }),
  })
  .openapi("SentSalesInvoice");
