import { isCurrencyCode } from "../costing/money";
import { SALES_INVOICE_STATUSES } from "../database/schema";
import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { ccField } from "../utils/document-email";
import { acknowledgedWarningsField } from "../utils/posting";
import {
  DEFAULT_LIST_LIMIT,
  MAX_DESCRIPTION,
  MAX_LINES,
  MAX_LIST_LIMIT,
  MAX_NOTES,
  MAX_REASON,
  MAX_RECIPIENTS,
  MAX_TEXT,
} from "./types";

const id = z.string().min(1).max(64);
const text = z.string().max(MAX_TEXT).nullable().optional();
const notes = z.string().max(MAX_NOTES).nullable().optional();
const decimal = z.string().min(1).max(40).openapi({
  description: "A decimal number as text, for example 12.5.",
});
const day = z
  .string()
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({ description: "A calendar date, YYYY-MM-DD." });
const currency = z
  .string()
  .regex(/^[A-Za-z]{3}$/, { message: "Use a three-letter currency code" })
  .refine(isCurrencyCode, "not a currency code")
  .openapi({ description: "ISO 4217, for example USD." });
const idempotencyKey = z.string().min(8).max(200).openapi({
  description:
    "A key of your own per submission: sending the same one again does nothing new and answers with the first result.",
});

export const workspaceParam = z.object({ workspaceId: z.string() });
export const invoiceParam = workspaceParam.extend({ invoiceId: z.string() });
export const invoiceLineParam = invoiceParam.extend({ lineId: z.string() });
export const orderLinesParam = workspaceParam.extend({ orderId: z.string() });

const filters = {
  q: z.string().trim().max(MAX_TEXT).optional().openapi({
    description:
      "Number, customer, their order number, our order or job, or a line's item or text.",
  }),
  status: z
    .string()
    .max(200)
    .optional()
    .transform((value) => value?.split(",").filter(Boolean))
    .pipe(z.array(z.enum([...SALES_INVOICE_STATUSES, "overdue"])).optional())
    .openapi({
      description:
        "Statuses, separated by commas. overdue: sent, not paid, and past its due date.",
      type: "string",
      example: "sent",
    }),
  customerId: id.optional(),
  orderId: id.optional(),
  serviceJobId: id.optional(),
  from: day.optional(),
  to: day.optional(),
};

export const listInvoicesQuery = z.object({
  ...filters,
  sort: z
    .enum([
      "created",
      "number",
      "customer",
      "invoiceDate",
      "dueDate",
      "total",
      "-created",
      "-number",
      "-customer",
      "-invoiceDate",
      "-dueDate",
      "-total",
    ])
    .default("-created")
    .openapi({ description: "A field, with - in front for the last first." }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_LIST_LIMIT)
    .default(DEFAULT_LIST_LIMIT),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const exportInvoicesQuery = z.object(filters);
export const ordersToInvoiceQuery = z.object({
  q: z.string().trim().max(MAX_TEXT).optional().openapi({
    description: "Our order number, theirs, or the customer.",
  }),
  customerId: id.optional(),
});
export const summaryQuery = z.object({ customerId: id.optional() });

const lineFields = {
  itemId: id.nullable().optional(),
  description: z.string().max(MAX_DESCRIPTION).nullable().optional().openapi({
    description: "The item's name when left out; needed without an item.",
  }),
  customerPartNumber: text,
  unitId: id.nullable().optional().openapi({
    description: "The item's own unit when left out.",
  }),
  unitPrice: decimal.nullable().optional().openapi({
    description:
      "For one unit, at most 6 decimals; below zero for a deduction. A new line takes the customer's price for the item when left out.",
  }),
  discountPercent: decimal.optional(),
  taxCodeId: id.nullable().optional().openapi({
    description:
      "A sales tax code; the line keeps a copy of its rate. Null: the invoice's own tax percent.",
  }),
};

export const invoiceLineBody = z
  .object({ ...lineFields, quantity: decimal })
  .openapi("SalesInvoiceLineInput");

export const updateLineBody = z
  .object({
    ...lineFields,
    unitPrice: decimal.optional(),
    quantity: decimal.optional(),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("UpdateSalesInvoiceLineInput");

export const createInvoiceBody = z
  .object({
    orderId: id.optional().openapi({
      description: "The sales order it bills. This or customerId.",
    }),
    orderLines: z
      .array(z.object({ orderLineId: id, quantity: decimal }))
      .min(1)
      .max(MAX_LINES)
      .optional()
      .openapi({
        description:
          "With an order: the quantities to bill. What left and isn't billed yet, when left out.",
      }),
    customerId: id.optional(),
    currency: currency.optional().openapi({
      description:
        "With a customer: the customer's when left out. An order's invoice keeps the order's.",
    }),
    lines: z.array(invoiceLineBody).max(MAX_LINES).optional().openapi({
      description: "With a customer.",
    }),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("CreateSalesInvoiceInput");

export const updateInvoiceBody = z
  .object({
    contactId: id.nullable().optional(),
    billToId: id.nullable().optional().openapi({
      description: "One of the customer's addresses.",
    }),
    customerPo: text.openapi({ description: "The customer's order number." }),
    currency: currency.optional(),
    taxPercent: decimal.optional().openapi({
      description: "One percentage for the whole invoice, from 0 to 100.",
    }),
    invoiceDate: day.optional(),
    dueDate: day.optional().openapi({
      description:
        "Moves with a new invoice date, by the customer's payment days, when left out.",
    }),
    terms: notes,
    customerNotes: notes.openapi({ description: "Printed on the invoice." }),
  })
  .openapi("UpdateSalesInvoiceInput");

export const lineDefaultsQuery = z.object({
  itemId: id,
  quantity: decimal.default("1"),
});

export const sendBody = z
  .object({ acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("SendSalesInvoiceInput");

export const payBody = z
  .object({
    paidOn: day.optional().openapi({
      description: "The day the money came; today when left out.",
    }),
    note: z.string().trim().max(MAX_REASON).nullable().optional(),
  })
  .openapi("PaySalesInvoiceInput");

export const voidBody = z
  .object({ reason: z.string().trim().min(1).max(MAX_REASON) })
  .openapi("VoidSalesInvoiceInput");

export const copyBody = z
  .object({
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("CopySalesInvoiceInput");

const locale = z.string().max(35).optional().openapi({
  description:
    "Language to write in, for example de-DE. Your saved language when left out.",
});
const paper = z.enum(["a4", "letter"]).optional();

export const pdfQuery = z.object({ locale, paper });
export const emailDraftQuery = z.object({ locale });

export const emailBody = z
  .object({
    to: z
      .array(z.string().trim().toLowerCase().pipe(z.email()))
      .min(1)
      .max(MAX_RECIPIENTS),
    cc: ccField,
    subject: z
      .string()
      .trim()
      .min(1)
      .max(MAX_TEXT)
      .regex(/^[^\r\n]*$/, { message: "One line only" }),
    message: z.string().trim().min(1).max(MAX_NOTES),
    locale,
    paper,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("EmailSalesInvoiceInput");
