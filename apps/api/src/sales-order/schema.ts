import { isCurrencyCode } from "../costing/money";
import {
  INCOTERMS,
  SALES_FULFILMENTS,
  SALES_LINE_KINDS,
  SALES_ORDER_STATUSES,
} from "../database/schema";
import { lineLotsField } from "../lot/fields";
import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { ccField } from "../utils/document-email";
import { acknowledgedWarningsField } from "../utils/posting";
import { readAtField } from "../utils/read-at";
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
const reason = z.string().trim().max(MAX_REASON).nullable().optional();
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
export const orderParam = workspaceParam.extend({ orderId: z.string() });
export const orderLineParam = orderParam.extend({ lineId: z.string() });
export const itemParam = workspaceParam.extend({ itemId: z.string() });
export const shipmentParam = orderParam.extend({ documentId: z.string() });

const filters = {
  q: z.string().trim().max(MAX_TEXT).optional().openapi({
    description:
      "Number, customer, the customer's order number, or a line's item or text.",
  }),
  status: z
    .string()
    .max(200)
    .optional()
    .transform((value) => value?.split(",").filter(Boolean))
    .pipe(
      z
        .array(
          z.enum([...SALES_ORDER_STATUSES, "to_ship", "late", "to_invoice"]),
        )
        .optional(),
    )
    .openapi({
      description:
        "Statuses, separated by commas. to_ship: open, with goods still to send. late: something should have left by now. to_invoice: goods left that no invoice bills yet.",
      type: "string",
      example: "to_ship",
    }),
  customerId: id.optional(),
  itemId: id.optional(),
  siteId: id.optional(),
  ownerId: id.optional(),
  from: day.optional(),
  to: day.optional(),
};

export const listOrdersQuery = z.object({
  ...filters,
  sort: z
    .enum([
      "created",
      "number",
      "customer",
      "orderDate",
      "due",
      "-created",
      "-number",
      "-customer",
      "-orderDate",
      "-due",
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

export const exportOrdersQuery = z.object(filters);

const lineFields = {
  kind: z.enum(SALES_LINE_KINDS).optional().openapi({
    description:
      "item: goods or a service, with an item or a description. charge: an amount billed once, never shipped.",
  }),
  itemId: id.nullable().optional(),
  description: z.string().max(MAX_DESCRIPTION).nullable().optional(),
  customerPartNumber: text,
  unitId: id.nullable().optional().openapi({
    description: "For a line without an item; an item is sold in its own unit.",
  }),
  unitPrice: decimal.nullable().optional().openapi({
    description:
      "For one unit, before the discount, at most 6 decimals. The customer's price list when left out.",
  }),
  discountPercent: decimal.nullable().optional(),
  promisedDate: day.nullable().optional(),
  fulfilment: z.enum(SALES_FULFILMENTS).optional().openapi({
    description: "Where it comes from: the shelf, made here, or bought.",
  }),
  note: z.string().max(MAX_DESCRIPTION).nullable().optional().openapi({
    description: "Printed on the order, for the customer.",
  }),
  taxCodeId: id.nullable().optional().openapi({
    description:
      "A sales tax code. The line keeps a copy of its rate; null: the order's own tax percent.",
  }),
};

export const orderLineBody = z
  .object({ ...lineFields, quantity: decimal.optional() })
  .openapi("SalesOrderLineInput");

export const addLinesBody = z
  .object({
    lines: z.array(orderLineBody).min(1).max(MAX_LINES),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("AddSalesOrderLinesInput");

export const updateLineBody = z
  .object({
    ...lineFields,
    quantity: decimal.optional(),
    readAt: readAtField,
  })
  .openapi("UpdateSalesOrderLineInput");

export const sortLinesBody = z
  .object({ lineIds: z.array(id).min(1).max(MAX_LINES) })
  .openapi("SortSalesOrderLinesInput");

export const lineDefaultsQuery = z.object({
  itemId: id,
  quantity: decimal.optional(),
});

const headerFields = {
  contactId: id.nullable().optional(),
  shipToId: id.nullable().optional().openapi({
    description: "One of the customer's addresses.",
  }),
  billToId: id.nullable().optional(),
  customerPo: text.openapi({ description: "The customer's order number." }),
  ownerId: id.nullable().optional(),
  currency: currency.optional(),
  taxPercent: decimal.optional(),
  orderDate: day.nullable().optional(),
  promisedDate: day.nullable().optional().openapi({
    description: "For every line without a day of its own.",
  }),
  siteId: id.nullable().optional().openapi({
    description: "The site it ships from.",
  }),
  terms: notes,
  shippingMethod: text.openapi({
    description:
      "How the goods travel; the customer's when left out on a new order.",
  }),
  incoterm: z.enum(INCOTERMS).nullable().optional().openapi({
    description: "Delivery terms; the customer's when left out on a new order.",
  }),
  carrier: text.openapi({
    description: "The carrier; the customer's when left out on a new order.",
  }),
  customerNotes: notes.openapi({ description: "Printed for the customer." }),
  internalNotes: notes.openapi({ description: "Never printed or shared." }),
};

export const createOrderBody = z
  .object({
    customerId: id,
    ...headerFields,
    lines: z.array(orderLineBody).max(MAX_LINES).default([]),
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("CreateSalesOrderInput");

export const updateOrderBody = z
  .object({ customerId: id.optional(), ...headerFields, readAt: readAtField })
  .openapi("UpdateSalesOrderInput");

export const confirmBody = z
  .object({ acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("ConfirmSalesOrderInput");

export const closeBody = z
  .object({ acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("CloseSalesOrderInput");

export const cancelBody = z
  .object({
    reason,
    acknowledgedWarnings: acknowledgedWarningsField,
    cancelWork: z.array(z.string().min(1).max(64)).max(100).optional().openapi({
      description:
        "Ids of the order's linked work (`work[].id`) to cancel with it: a work order is cancelled as its own Cancel does (needs work_order:cancel in its project, its warnings are asked with the order's), a plain task moves to its project's cancelled column (needs task:update). Work done meanwhile is skipped.",
    }),
  })
  .openapi("CancelSalesOrderInput");

export const closeShortBody = z
  .object({
    closedShort: z.boolean().openapi({
      description:
        "true: nothing more of it ships, and the customer pays for what did. false: open it again.",
    }),
    reason,
  })
  .openapi("CloseSalesOrderLineShortInput");

export const duplicateBody = z
  .object({ idempotencyKey: idempotencyKey.optional() })
  .openapi("DuplicateSalesOrderInput");

export const makeBody = z
  .object({
    as: z.enum(["work_order", "task", "purchase_request"]).openapi({
      description:
        "work_order needs the Production app and an item; purchase_request needs the Purchasing app.",
    }),
    quantity: decimal.optional().openapi({
      description:
        "What is still to ship and nobody works on yet, when left out.",
    }),
    projectId: id.optional().openapi({
      description:
        "The project the settings name, when left out. Not for a purchase request.",
    }),
    templateId: id.optional().openapi({
      description: "Tasks only: a task template of the project.",
    }),
    dueDate: day.nullable().optional().openapi({
      description: "The promised date when left out.",
    }),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("MakeSalesOrderLineInput");

export const shipBody = z
  .object({
    siteId: id.optional().openapi({
      description: "The order's own site when left out.",
    }),
    postingDate: day.optional().openapi({
      description: "The day it left; today when left out.",
    }),
    notes,
    shippingMethod: text.openapi({
      description: "How it travels; the order's when left out.",
    }),
    incoterm: z.enum(INCOTERMS).nullable().optional().openapi({
      description: "Delivery terms; the order's when left out.",
    }),
    carrier: text.openapi({
      description: "The carrier; the order's when left out.",
    }),
    trackingNumber: text,
    lines: z
      .array(
        z.object({
          lineId: id,
          quantity: decimal,
          binId: id.nullable().optional().openapi({
            description: "The item's usual location when left out.",
          }),
          note: z.string().max(MAX_DESCRIPTION).nullable().optional(),
          lots: lineLotsField,
        }),
      )
      .min(1)
      .max(MAX_LINES),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("ShipSalesOrderInput");

const locale = z.string().max(35).optional().openapi({
  description:
    "Language to write in, for example de-DE. Your saved language when left out.",
});
const paper = z.enum(["a4", "letter"]).optional();

export const pdfQuery = z.object({ locale, paper });
export const emailDraftQuery = z.object({ locale });

export const sendEmailBody = z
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
    includeLink: z.boolean().default(false).openapi({
      description:
        "Add a private link where the customer follows the order. Its page shows no prices.",
    }),
    locale,
    paper,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("SendSalesOrderInput");

export const dashboardQuery = z.object({
  months: z.coerce.number().int().min(1).max(24).default(12),
  customerId: z.string().max(64).optional().openapi({
    description: "Only this customer's quotes, orders and invoices.",
  }),
});
