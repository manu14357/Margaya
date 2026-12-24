import { isCurrencyCode } from "../costing/money";
import { INCOTERMS, PURCHASE_ORDER_STATUSES } from "../database/schema";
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
  ORDER_LINE_KINDS,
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

const filters = {
  q: z.string().trim().max(MAX_TEXT).optional().openapi({
    description:
      "Number, supplier, supplier reference, or a line's item or text.",
  }),
  status: z
    .string()
    .max(200)
    .optional()
    .transform((value) => value?.split(",").filter(Boolean))
    .pipe(
      z.array(z.enum([...PURCHASE_ORDER_STATUSES, "open", "late"])).optional(),
    )
    .openapi({
      description:
        "Statuses, separated by commas. open: released, with goods still to come. late: something should have arrived by now.",
      type: "string",
      example: "open",
    }),
  supplierId: id.optional(),
  itemId: id.optional(),
  projectId: id.optional(),
  siteId: id.optional(),
  buyerId: id.optional(),
  from: day.optional(),
  to: day.optional(),
};

export const listOrdersQuery = z.object({
  ...filters,
  sort: z
    .enum([
      "created",
      "number",
      "supplier",
      "orderDate",
      "due",
      "total",
      "-created",
      "-number",
      "-supplier",
      "-orderDate",
      "-due",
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

export const exportOrdersQuery = z.object(filters);

const lineFields = {
  kind: z.enum(ORDER_LINE_KINDS).optional().openapi({
    description:
      "item needs itemId; service and text need a description. Found from itemId when left out.",
  }),
  itemId: id.nullable().optional(),
  description: z.string().max(MAX_DESCRIPTION).nullable().optional(),
  supplierPartNumber: text,
  unitId: id.nullable().optional().openapi({
    description:
      "The unit it is bought in: the supplier item's, else the item's own, when left out.",
  }),
  conversionFactor: decimal.nullable().optional().openapi({
    description:
      "How many of the item's own unit one purchase unit holds. Found from the supplier item or the unit conversions when left out.",
  }),
  unitPrice: decimal.nullable().optional().openapi({
    description:
      "For one purchase unit, at most 6 decimals. The supplier's price list when left out.",
  }),
  setupPrice: decimal.nullable().optional().openapi({
    description: "A charge added once to the line.",
  }),
  requiredDate: day.nullable().optional(),
  promisedDate: day.nullable().optional(),
  taskId: id.nullable().optional(),
  note: z.string().max(MAX_DESCRIPTION).nullable().optional().openapi({
    description: "Printed on the order, for the supplier.",
  }),
  taxCodeId: id.nullable().optional().openapi({
    description:
      "A purchase tax code. The line keeps a copy of its rate; once any line has a code, the order's tax is worked out from the codes. Null clears it.",
  }),
};

export const orderLineBody = z
  .object({ ...lineFields, quantity: decimal })
  .openapi("PurchaseOrderLineInput");

export const addLinesBody = z
  .object({ lines: z.array(orderLineBody).min(1).max(MAX_LINES) })
  .openapi("AddPurchaseOrderLinesInput");

export const updateLineBody = z
  .object({
    ...lineFields,
    quantity: decimal.optional(),
    readAt: readAtField,
  })
  .openapi("UpdatePurchaseOrderLineInput");

export const sortLinesBody = z
  .object({ lineIds: z.array(id).min(1).max(MAX_LINES) })
  .openapi("SortPurchaseOrderLinesInput");

export const lineDefaultsQuery = z.object({
  itemId: id,
  quantity: decimal.optional(),
  unitId: id.optional(),
});

const headerFields = {
  contactId: id.nullable().optional(),
  locationId: id.nullable().optional().openapi({
    description: "One of the supplier's addresses.",
  }),
  currency: currency.optional(),
  orderDate: day.nullable().optional(),
  requiredDate: day.nullable().optional(),
  supplierReference: text,
  shipToSiteId: id.nullable().optional(),
  shipToText: z.string().max(MAX_DESCRIPTION).nullable().optional().openapi({
    description: "An address to print instead of the site.",
  }),
  paymentTerms: text,
  shippingMethod: text.openapi({
    description:
      "How the goods travel; the supplier's when left out on a new order.",
  }),
  incoterm: z.enum(INCOTERMS).nullable().optional().openapi({
    description: "Delivery terms; the supplier's when left out on a new order.",
  }),
  carrier: text.openapi({
    description: "The carrier; the supplier's when left out on a new order.",
  }),
  internalNotes: notes.openapi({ description: "Never printed or shared." }),
  supplierNotes: notes.openapi({ description: "Printed for the supplier." }),
  shippingCost: decimal.optional(),
  taxAmount: decimal.optional(),
  projectId: id.nullable().optional(),
};

export const createOrderBody = z
  .object({
    supplierId: id,
    ...headerFields,
    taskId: id.optional().openapi({
      description: "The purchase request this order answers.",
    }),
    lines: z.array(orderLineBody).max(MAX_LINES).default([]),
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("CreatePurchaseOrderInput");

export const updateOrderBody = z
  .object({
    supplierId: id.optional(),
    ...headerFields,
    promisedDate: day.nullable().optional(),
    buyerId: id.nullable().optional(),
    changeReason: z.string().trim().min(1).max(MAX_REASON).optional(),
    readAt: readAtField,
  })
  .openapi("UpdatePurchaseOrderInput");

export const amendBody = z
  .object({ reason: z.string().trim().min(1).max(MAX_REASON) })
  .openapi("AmendPurchaseOrderInput");

export const releaseBody = z
  .object({ reason, acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("ReleasePurchaseOrderInput");

export const closeBody = z
  .object({ reason, acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("ClosePurchaseOrderInput");

export const cancelBody = z
  .object({ reason })
  .openapi("CancelPurchaseOrderInput");

export const shortCloseBody = z
  .object({
    shortClosed: z.boolean().openapi({
      description: "true: the rest is not coming. false: expect it again.",
    }),
    reason,
  })
  .openapi("ShortClosePurchaseOrderLineInput");

export const confirmBody = z
  .object({
    name: z.string().trim().min(1).max(MAX_TEXT).openapi({
      description: "Who confirmed it at the supplier.",
    }),
    note: z.string().max(MAX_NOTES).nullable().optional(),
    promisedDate: day.nullable().optional(),
    lines: z
      .array(z.object({ lineId: id, promisedDate: day.nullable() }))
      .max(MAX_LINES)
      .optional(),
  })
  .openapi("ConfirmPurchaseOrderInput");

export const duplicateBody = z
  .object({ idempotencyKey: idempotencyKey.optional() })
  .openapi("DuplicatePurchaseOrderInput");

export const receiveBody = z
  .object({
    siteId: id,
    postingDate: day.optional().openapi({
      description: "The day it arrived; today when left out.",
    }),
    reference: text.openapi({ description: "The supplier's packing slip." }),
    notes,
    carrier: text,
    trackingNumber: text,
    lines: z
      .array(
        z.object({
          lineId: id,
          quantity: decimal.openapi({
            description: "In the line's purchase unit.",
          }),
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
    savePrices: z.boolean().optional().openapi({
      description:
        "Also keep the received lines' prices in the supplier's price list. Off when left out. Needs purchase_order:update and supplier:update.",
    }),
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("ReceivePurchaseOrderInput");

const locale = z.string().max(35).optional().openapi({
  description:
    "Language to write in, for example de-DE. Your saved language when left out.",
});
const paper = z.enum(["a4", "letter"]).optional();

export const pdfQuery = z.object({
  revision: z
    .union([z.literal("current"), z.coerce.number().int().min(1).max(100_000)])
    .optional()
    .openapi({
      description:
        "A revision, or current for the order as it stands, marked as a draft. The last release when left out.",
      type: "string",
    }),
  locale,
  paper,
});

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
        "Add a private link where the supplier sees and confirms the order.",
    }),
    locale,
    paper,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("SendPurchaseOrderInput");

export const dashboardQuery = z.object({
  months: z.coerce.number().int().min(1).max(24).default(12),
});
