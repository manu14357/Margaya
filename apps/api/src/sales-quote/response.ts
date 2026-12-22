import { SALES_QUOTE_STATUSES } from "../database/schema";
import { companyTotalFields, salesTaxRowsField } from "../finance/sales-tax";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { allowedActionsField } from "../utils/posting";
import { COMPARED_FIELDS, COMPARED_LINE_FIELDS } from "./compare";

const status = z.enum(SALES_QUOTE_STATUSES).openapi({
  description:
    "A sent quote past its last day reads expired. replaced: a newer revision took over.",
});
const day = z.string().nullable();
const quantity = z
  .string()
  .openapi({ description: "Decimal text, in the line's unit." });
const money = z.string().nullable().openapi({
  description:
    "Decimal text in the quote's currency. Null when you may not see sales prices.",
});
const cost = z.string().nullable().openapi({
  description: "Null without cost:read, and when no cost is known.",
});
const named = z.object({ id: z.string(), name: z.string() });
const site = named.extend({ address: z.array(z.string()) });
const task = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  projectId: z.string(),
});
const orderRef = z.object({ id: z.string(), number: z.string() });

export const quoteSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    revision: z.number().int(),
    status,
    customer: named,
    owner: named.nullable(),
    reference: z.string().nullable(),
    expiresOn: day,
    currency: z.string(),
    total: money,
    totalFrom: z.boolean().openapi({
      description:
        "A line has several quantities, so the total counts the smallest of each.",
    }),
    lineCount: z.number().int(),
    order: orderRef.nullable(),
    sentAt: nullableResponseTimestamp,
    answeredAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
  })
  .openapi("SalesQuoteSummary");

export const quoteListSchema = z
  .object({ quotes: z.array(quoteSummarySchema), total: z.number().int() })
  .openapi("SalesQuoteList");

export const quoteLineSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["item", "charge"]),
    item: z
      .object({
        id: z.string(),
        number: z.string(),
        name: z.string(),
        unitCode: z.string(),
        picture: z
          .object({
            fileId: z.string(),
            source: z.enum(["thumbnail", "model"]),
          })
          .nullable()
          .optional()
          .openapi({
            description:
              "The item's picture: the record file itself for a chosen thumbnail, else its /poster.",
          }),
      })
      .nullable(),
    description: z.string(),
    customerPartNumber: z.string().nullable(),
    unitId: z.string().nullable(),
    unitCode: z.string().nullable(),
    noQuote: z.boolean(),
    noQuoteReason: named.nullable(),
    unitCost: cost,
    taxCodeId: z.string().nullable(),
    taxCode: z.string().nullable(),
    taxRate: z.string().nullable().openapi({
      description:
        "The copy of the code's rate the line keeps; null: the quote's percent.",
    }),
    note: z.string().nullable(),
    internalNote: z.string().nullable(),
    acceptedBreakId: z.string().nullable().openapi({
      description: "The quantity the customer took.",
    }),
    breaks: z.array(
      z.object({
        id: z.string(),
        quantity,
        unitPrice: money,
        discountPercent: z.string().nullable(),
        amount: money,
        priceSource: z.string().nullable().openapi({
          description:
            "manual, markup, the name of the price list, or the name of the pricing rule.",
        }),
        priceTrace: z.string().nullable().openapi({
          description:
            'How a pricing rule made the price, as JSON: {"kind":"price","rule"} or {"kind":"discount","rule","percent","list"}. Null: no rule.',
        }),
        unitCost: cost.openapi({
          description: "The cost rolled up at this quantity (cost:read).",
        }),
        costBreakdown: z
          .object({
            material: z.string(),
            operations: z.string(),
            outside: z.string(),
          })
          .nullable()
          .openapi({ description: "Per unit, in the quote's currency." }),
        markupPercent: cost.openapi({
          description:
            "The markup that gave the price, over the whole cost (cost:read).",
        }),
        markups: z
          .object({
            material: z.string(),
            operations: z.string(),
            outside: z.string(),
          })
          .nullable()
          .openapi({
            description:
              "The markup on each part of the cost, when they differ (cost:read).",
          }),
        priced: z.boolean().openapi({
          description: "False: nobody gave it a price yet.",
        }),
        leadTimeDays: z.number().int().nullable(),
        marginPercent: cost,
      }),
    ),
  })
  .openapi("SalesQuoteLine");

export const quoteSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    revision: z.number().int().openapi({
      description: "0 is the first; every revision keeps the number.",
    }),
    status,
    customer: named.extend({ number: z.string(), status: z.string() }),
    contact: named
      .extend({ email: z.string().nullable(), phone: z.string().nullable() })
      .nullable(),
    shipTo: site.nullable(),
    billTo: site.nullable(),
    reference: z.string().nullable(),
    owner: named.nullable(),
    currency: z.string(),
    taxPercent: z.string(),
    expiresOn: day,
    validDays: z.number().int().openapi({
      description: "How long a quote stands when it has no last day.",
    }),
    terms: z.string().nullable(),
    customerNotes: z.string().nullable(),
    internalNotes: z.string().nullable(),
    opportunityTask: task.nullable(),
    requestTask: task.nullable(),
    subtotal: money,
    taxAmount: money,
    total: money,
    taxes: salesTaxRowsField,
    ...companyTotalFields,
    exchangeRate: z.string().nullable().openapi({
      description:
        "One unit of the quote's currency in the company currency, kept when the quote was made; null for the company currency or with no rate.",
    }),
    totalFrom: z.boolean(),
    cost,
    marginPercent: cost,
    pricesHidden: z.boolean(),
    costsHidden: z.boolean(),
    onlineAnswers: z.boolean().openapi({
      description: "Customers may answer on the quote's page.",
    }),
    createdBy: named.nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
    sentBy: named.nullable(),
    sentAt: nullableResponseTimestamp,
    answer: z
      .object({
        answeredAt: responseTimestamp,
        name: z.string().nullable(),
        email: z.string().nullable(),
        recordedBy: named.nullable(),
        online: z.boolean(),
        customerPo: z.string().nullable(),
        note: z.string().nullable(),
        lostReason: named.nullable(),
      })
      .nullable(),
    order: orderRef
      .extend({ status: z.string() })
      .nullable()
      .openapi({ description: "Null without sales_order:read." }),
    ordered: z.boolean(),
    revisions: z.array(
      z.object({
        id: z.string(),
        revision: z.number().int(),
        status,
        sentAt: nullableResponseTimestamp,
        createdAt: responseTimestamp,
      }),
    ),
    allowedActions: allowedActionsField,
    lines: z.array(quoteLineSchema),
  })
  .openapi("SalesQuote");

export const createdQuoteSchema = z
  .object({ id: z.string(), number: z.string() })
  .openapi("CreatedSalesQuote");

export const createdFromQuoteSchema = z
  .object({ id: z.string(), number: z.string() })
  .openapi("SalesOrderFromQuote");

export const deletedQuoteSchema = z
  .object({
    restoredId: z.string().nullable().openapi({
      description: "The revision that stands again, if the draft replaced one.",
    }),
  })
  .openapi("DeletedSalesQuote");

export const repricedQuoteSchema = z
  .object({ changed: z.number().int(), quote: quoteSchema })
  .openapi("RepricedSalesQuote");

export const sentQuoteSchema = z
  .object({
    replayed: z.boolean().openapi({
      description: "This submission was made before; nothing was sent now.",
    }),
    emailed: z.boolean().nullable().openapi({
      description:
        "Null: no email was asked for. False: the quote is sent, but the email didn't go; send it again.",
    }),
    link: z
      .object({ url: z.string(), expiresAt: responseTimestamp })
      .nullable()
      .openapi({ description: "Shown once." }),
  })
  .openapi("SentSalesQuote");

export const emailedQuoteSchema = z
  .object({ replayed: z.boolean() })
  .openapi("EmailedSalesQuote");

export const quoteEmailDraftSchema = z
  .object({
    available: z.boolean().openapi({
      description: "Email is set up on this server.",
    }),
    to: z.array(z.string()),
    subject: z.string(),
    message: z.string(),
  })
  .openapi("SalesQuoteEmailDraft");

const compared = z.object({
  id: z.string(),
  number: z.string(),
  revision: z.number().int(),
  currency: z.string(),
});
const offer = z
  .object({
    unitPrice: money,
    discountPercent: z.string().nullable(),
    amount: money,
    leadTimeDays: z.number().int().nullable(),
  })
  .nullable();
const change = { before: z.string().nullable(), after: z.string().nullable() };

export const quoteComparisonSchema = z
  .object({
    before: compared,
    after: compared,
    fields: z.array(z.object({ field: z.enum(COMPARED_FIELDS), ...change })),
    lines: z.array(
      z.object({
        change: z.enum(["added", "removed", "changed"]),
        itemNumber: z.string().nullable(),
        description: z.string(),
        fields: z.array(
          z.object({ field: z.enum(COMPARED_LINE_FIELDS), ...change }),
        ),
        breaks: z.array(z.object({ quantity, before: offer, after: offer })),
      }),
    ),
    sameLines: z.number().int(),
  })
  .openapi("SalesQuoteComparison");
