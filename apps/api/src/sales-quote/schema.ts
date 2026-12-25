import { isCurrencyCode } from "../costing/money";
import { SALES_QUOTE_STATUSES } from "../database/schema";
import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { ccField } from "../utils/document-email";
import { acknowledgedWarningsField } from "../utils/posting";
import { readAtField } from "../utils/read-at";
import {
  DEFAULT_LIST_LIMIT,
  MAX_BREAKS,
  MAX_DESCRIPTION,
  MAX_LEAD_DAYS,
  MAX_LINES,
  MAX_LIST_LIMIT,
  MAX_NOTES,
  MAX_RECIPIENTS,
  MAX_TEXT,
} from "./types";

const id = z.string().min(1).max(64);
const text = z.string().max(MAX_TEXT).nullable().optional();
const notes = z.string().max(MAX_NOTES).nullable().optional();
const decimal = z.string().min(1).max(40).openapi({
  description: "A decimal number as text, for example 12.5.",
});
const percent = z
  .string()
  .regex(/^(100(\.0{1,3})?|\d{1,2}(\.\d{1,3})?)$/, {
    message: "From 0 to 100, with at most 3 decimals",
  })
  .openapi({ description: "Percent as text, 0 to 100, for example 7.25." });
const day = z
  .string()
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({ description: "A calendar date, YYYY-MM-DD." });
const currency = z
  .string()
  .regex(/^[A-Za-z]{3}$/, { message: "Use a three-letter currency code" })
  .refine(isCurrencyCode, "not a currency code")
  .openapi({ description: "ISO 4217, for example USD." });
const idempotencyKey = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{8,200}$/)
  .openapi({
    description:
      "A key of your own per submission: sending the same one again does nothing new and answers with the first result.",
  });
const email = z.string().trim().toLowerCase().pipe(z.email());

export const workspaceParam = z.object({ workspaceId: z.string() });
export const quoteParam = workspaceParam.extend({ quoteId: z.string() });
export const quoteLineParam = quoteParam.extend({ lineId: z.string() });

const SORTS = ["created", "number", "customer", "expires"] as const;

const filters = {
  q: z.string().trim().max(MAX_TEXT).optional().openapi({
    description:
      "Number, customer, the customer's reference, or a line's item or text.",
  }),
  status: z
    .string()
    .max(200)
    .optional()
    .transform((value) => value?.split(",").filter(Boolean))
    .pipe(z.array(z.enum([...SALES_QUOTE_STATUSES, "open", "won"])).optional())
    .openapi({
      description:
        "Statuses, separated by commas. open: draft and sent. won: accepted, also in part. Replaced revisions are left out unless you ask for them.",
      type: "string",
      example: "open",
    }),
  customerId: id.optional(),
  ownerId: id.optional(),
  itemId: id.optional(),
  opportunityTaskId: id.optional(),
  requestTaskId: id.optional(),
  from: day.optional(),
  to: day.optional(),
};

export const listQuotesQuery = z.object({
  ...filters,
  sort: z
    .enum([...SORTS, ...SORTS.map((name) => `-${name}` as const)])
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

export const exportQuotesQuery = z.object(filters);

const breakBody = z
  .object({
    id: id.optional().openapi({
      description: "The quantity it changes; a new one when left out.",
    }),
    quantity: decimal,
    unitPrice: decimal.nullable().optional().openapi({
      description:
        "At most 6 decimals. null: the price list's. Left out: the price list's for a new quantity; a price typed before stays.",
    }),
    discountPercent: percent.optional(),
    leadTimeDays: z
      .number()
      .int()
      .min(0)
      .max(MAX_LEAD_DAYS)
      .nullable()
      .optional(),
  })
  .openapi("SalesQuoteQuantityInput");

export const quoteLineBody = z
  .object({
    kind: z.enum(["item", "charge"]).optional().openapi({
      description:
        "item: goods or work, with or without an item. charge: a one-off amount such as tooling or freight; it is always billed.",
    }),
    itemId: id.nullable().optional(),
    description: z
      .string()
      .max(MAX_DESCRIPTION)
      .nullable()
      .optional()
      .openapi({ description: "Needed without an item." }),
    customerPartNumber: text,
    unitId: id.nullable().optional().openapi({
      description: "Only without an item; an item is sold in its own unit.",
    }),
    noQuote: z.boolean().optional().openapi({
      description: "We don't quote this line. It prints as not quoted.",
    }),
    noQuoteReasonId: id.nullable().optional().openapi({
      description: "Never shown to the customer.",
    }),
    unitCost: decimal.nullable().optional().openapi({
      description:
        "What one costs us. null or left out on a new line: the item's cost, else its last estimate. Needs cost:read.",
    }),
    note: z.string().max(MAX_DESCRIPTION).nullable().optional().openapi({
      description: "Printed for the customer.",
    }),
    internalNote: z.string().max(MAX_DESCRIPTION).nullable().optional(),
    taxCodeId: id.nullable().optional().openapi({
      description:
        "A sales tax code. The line keeps a copy of its rate; null: the quote's own tax percent.",
    }),
    breaks: z.array(breakBody).max(MAX_BREAKS).optional().openapi({
      description:
        "The quantities offered, each with its price. They replace the line's; send a known one with its id.",
    }),
  })
  .openapi("SalesQuoteLineInput");

const headerFields = {
  contactId: id.nullable().optional(),
  shipToId: id.nullable().optional().openapi({
    description: "One of the customer's addresses.",
  }),
  billToId: id.nullable().optional(),
  reference: text.openapi({
    description: "The customer's own reference for its request.",
  }),
  ownerId: id.nullable().optional(),
  currency: currency.optional(),
  taxPercent: percent.optional(),
  expiresOn: day.nullable().optional().openapi({
    description:
      "The last day it can be accepted. null: counted from the day it is sent.",
  }),
  terms: notes,
  customerNotes: notes.openapi({ description: "Printed for the customer." }),
  internalNotes: notes.openapi({ description: "Never printed or shared." }),
};

export const createQuoteBody = z
  .object({
    customerId: id,
    ...headerFields,
    opportunityTaskId: id.nullable().optional().openapi({
      description: "The pipeline task this quote is for.",
    }),
    requestTaskId: id.nullable().optional().openapi({
      description: "The request it answers.",
    }),
    lines: z.array(quoteLineBody).max(MAX_LINES).default([]),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("CreateSalesQuoteInput");

export const updateQuoteBody = z
  .object({
    customerId: id.optional(),
    ...headerFields,
    acknowledgedWarnings: acknowledgedWarningsField,
    readAt: readAtField,
  })
  .openapi("UpdateSalesQuoteInput");

export const addQuoteLinesBody = z
  .object({
    lines: z.array(quoteLineBody).min(1).max(MAX_LINES),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("AddSalesQuoteLinesInput");

export const updateQuoteLineBody = quoteLineBody
  .extend({
    acknowledgedWarnings: acknowledgedWarningsField,
    readAt: readAtField,
  })
  .openapi("UpdateSalesQuoteLineInput");

export const sortQuoteLinesBody = z
  .object({ lineIds: z.array(id).min(1).max(MAX_LINES) })
  .openapi("SortSalesQuoteLinesInput");

const locale = z.string().max(35).optional().openapi({
  description:
    "Language to write in, for example de-DE. Your saved language when left out.",
});
const paper = z.enum(["a4", "letter"]).optional();

export const quotePdfQuery = z.object({ locale, paper });
export const quoteEmailDraftQuery = z.object({ locale });

const emailFields = {
  to: z.array(email).min(1).max(MAX_RECIPIENTS),
  cc: ccField,
  subject: z
    .string()
    .trim()
    .min(1)
    .max(MAX_TEXT)
    .regex(/^[^\r\n]*$/, { message: "One line only" }),
  message: z.string().trim().min(1).max(MAX_NOTES),
  includeLink: z.boolean().default(true).openapi({
    description:
      "Add a private link where the customer reads and answers the quote.",
  }),
};

export const sendQuoteBody = z
  .object({
    email: z.object(emailFields).optional().openapi({
      description: "Send it by email, with its PDF. Left out: no email.",
    }),
    link: z.boolean().default(false).openapi({
      description: "Also answer with a private link to pass on yourself.",
    }),
    locale,
    paper,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("SendSalesQuoteInput");

export const emailQuoteBody = z
  .object({ ...emailFields, locale, paper, idempotencyKey })
  .openapi("EmailSalesQuoteInput");

export const acceptQuoteBody = z
  .object({
    lines: z
      .array(z.object({ lineId: id, breakId: id }))
      .max(MAX_LINES)
      .openapi({
        description:
          "The lines the customer takes, each with one quantity. Charges are always included.",
      }),
    name: text.openapi({ description: "Who said yes, at the customer." }),
    email: email.nullable().optional(),
    customerPo: text.openapi({ description: "Their order number." }),
    note: notes,
  })
  .openapi("AcceptSalesQuoteInput");

export const loseQuoteBody = z
  .object({ reasonId: id.nullable().optional(), note: notes })
  .openapi("LoseSalesQuoteInput");

export const copyQuoteBody = z
  .object({
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("CopySalesQuoteInput");

export const convertQuoteBody = z
  .object({ idempotencyKey: idempotencyKey.optional() })
  .openapi("ConvertSalesQuoteInput");

export const compareQuery = z.object({
  with: id.openapi({ description: "The other quote or revision." }),
});
