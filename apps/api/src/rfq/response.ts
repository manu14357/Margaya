import { RFQ_STATUSES, SUPPLIER_QUOTE_STATUSES } from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { allowedActionsField } from "../utils/posting";

const day = z.string().nullable();
/** A price or amount as text; null when the caller may not see prices. */
const price = z.string().nullable().openapi({
  description: "Null when there is none, or when the caller may not see prices",
});
const ref = z.object({ id: z.string(), name: z.string() });
const numbered = z.object({ id: z.string(), number: z.string() });
const itemRef = z
  .object({ id: z.string(), number: z.string(), name: z.string() })
  .nullable();
const rfqStatus = z.enum(RFQ_STATUSES);
const quoteStatus = z.enum(SUPPLIER_QUOTE_STATUSES);
const listPage = { total: z.number().int(), pageSize: z.number().int() };
const lineWhat = {
  id: z.string(),
  item: itemRef,
  unitId: z.string().nullable(),
  unitCode: z.string().nullable(),
  description: z.string(),
};

export const rfqListSchema = z
  .object({
    rfqs: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        title: z.string(),
        status: rfqStatus,
        dueDate: day,
        lineCount: z.number().int(),
        supplierCount: z.number().int(),
        answeredCount: z.number().int(),
        createdAt: responseTimestamp,
      }),
    ),
    ...listPage,
  })
  .openapi("RfqList");

export const rfqSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    title: z.string(),
    status: rfqStatus,
    dueDate: day,
    requiredDate: day,
    supplierNotes: z.string().nullable(),
    internalNotes: z.string().nullable(),
    sentAt: nullableResponseTimestamp,
    closedAt: nullableResponseTimestamp,
    createdByName: z.string().nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
    allowedActions: allowedActionsField,
    canEdit: z.boolean(),
    lines: z.array(
      z.object({
        ...lineWhat,
        quantities: z.array(z.string()),
        note: z.string().nullable(),
      }),
    ),
    suppliers: z.array(
      z.object({
        quoteId: z.string(),
        quoteNumber: z.string(),
        status: quoteStatus,
        supplier: ref,
        contactName: z.string().nullable(),
        email: z.string().nullable(),
        submittedAt: nullableResponseTimestamp,
        submittedByName: z.string().nullable(),
        declineReason: z.string().nullable(),
        validUntil: day,
        lastOpenedAt: nullableResponseTimestamp,
        order: numbered.nullable(),
      }),
    ),
  })
  .openapi("Rfq");

export const quoteListSchema = z
  .object({
    quotes: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        status: quoteStatus,
        supplier: ref,
        rfq: numbered.extend({ title: z.string() }).nullable(),
        supplierReference: z.string().nullable(),
        currency: z.string(),
        validUntil: day,
        createdAt: responseTimestamp,
      }),
    ),
    ...listPage,
  })
  .openapi("SupplierQuoteList");

export const quoteSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status: quoteStatus,
    supplier: ref,
    contact: ref.extend({ email: z.string().nullable() }).nullable(),
    email: z.string().nullable(),
    rfq: numbered.extend({ title: z.string(), status: rfqStatus }).nullable(),
    order: numbered.nullable(),
    currency: z.string(),
    companyCurrency: z.string(),
    exchangeRate: price,
    supplierReference: z.string().nullable(),
    validUntil: day,
    expired: z.boolean(),
    shippingCost: price,
    supplierNote: z.string().nullable(),
    internalNotes: z.string().nullable(),
    declineReason: z.string().nullable(),
    submittedAt: nullableResponseTimestamp,
    submittedByName: z.string().nullable(),
    createdByName: z.string().nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
    pricesHidden: z.boolean(),
    allowedActions: allowedActionsField,
    lines: z.array(
      z.object({
        ...lineWhat,
        fromRequest: z.boolean(),
        supplierPartNumber: z.string().nullable(),
        conversionFactor: z.string(),
        noBid: z.boolean(),
        supplierNote: z.string().nullable(),
        prices: z.array(
          z.object({
            id: z.string(),
            quantity: z.string(),
            priced: z.boolean(),
            unitPrice: price,
            setupPrice: price,
            amount: price,
            leadTimeDays: z.number().int().nullable(),
            selected: z.boolean(),
          }),
        ),
      }),
    ),
  })
  .openapi("SupplierQuote");

export const comparisonSchema = z
  .object({
    currency: z.string().openapi({ description: "The company's currency" }),
    pricesHidden: z.boolean(),
    canChoose: z.boolean(),
    canOrder: z.boolean(),
    canSavePrices: z.boolean(),
    quotes: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        supplier: ref,
        status: quoteStatus,
        currency: z.string(),
        exchangeRate: price,
        rateMissing: z.boolean().openapi({
          description:
            "Another currency without an exchange rate: not compared until it has one",
        }),
        shippingCost: price,
        validUntil: day,
        expired: z.boolean(),
        answered: z.boolean(),
      }),
    ),
    lines: z.array(
      z.object({
        ...lineWhat,
        quantities: z.array(z.string()),
        noBidQuoteIds: z.array(z.string()),
        cells: z.array(
          z.object({
            quoteId: z.string(),
            lineId: z.string(),
            priceId: z.string(),
            quantity: z.string(),
            unitPrice: price,
            setupPrice: price,
            leadTimeDays: z.number().int().nullable(),
            amount: price,
            comparable: price.openapi({
              description: "The amount in the company's currency",
            }),
            best: z.boolean(),
            selected: z.boolean(),
          }),
        ),
      }),
    ),
  })
  .openapi("RfqComparison");

const sentQuote = z.object({
  quoteId: z.string(),
  quoteNumber: z.string(),
  supplierName: z.string(),
  url: z.string().nullable().openapi({
    description:
      "The supplier's private link, shown only in this answer. Null when you may not see prices, because the link shows them",
  }),
  expiresAt: responseTimestamp,
  email: z.object({
    to: z.string().nullable(),
    status: z.enum(["sent", "failed", "no_address", "off"]),
  }),
});
export const sentQuotesSchema = z
  .object({ sent: z.array(sentQuote) })
  .openapi("SentQuoteRequests");

export const createdOrdersSchema = z
  .object({
    orders: z.array(
      numbered.extend({ quoteId: z.string(), supplierId: z.string() }),
    ),
  })
  .openapi("OrdersFromQuotes");

export const savedPricesSchema = z
  .object({ saved: z.number().int() })
  .openapi("SavedSupplierPrices");

export const deletedSchema = z.object({ deleted: z.literal(true) });
