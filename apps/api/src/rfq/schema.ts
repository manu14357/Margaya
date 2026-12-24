import {
  compareDecimal,
  fitsQuantityColumn,
  isDecimalString,
} from "@margaya/apps";
import { isCurrencyCode } from "../costing/money";
import { RFQ_STATUSES, SUPPLIER_QUOTE_STATUSES } from "../database/schema";
import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting";
import {
  MAX_DESCRIPTION,
  MAX_LEAD_TIME_DAYS,
  MAX_LINE_NOTE,
  MAX_LINES,
  MAX_NOTES,
  MAX_QUANTITIES,
  MAX_SUPPLIERS,
  MAX_TEXT,
  MAX_TITLE,
} from "./types";

const id = z.string().min(1).max(64);

export const positiveNumber = z
  .string()
  .max(32)
  .refine(
    (value) =>
      isDecimalString(value) &&
      fitsQuantityColumn(value) &&
      compareDecimal(value, "0", 12) > 0,
    "Use a number above zero",
  )
  .openapi({ example: "100", description: "A decimal number as text" });

export const zeroOrMore = z
  .string()
  .max(32)
  .refine(
    (value) =>
      isDecimalString(value) &&
      !value.startsWith("-") &&
      fitsQuantityColumn(value),
    "Use a number, zero or more",
  )
  .openapi({ example: "12.5", description: "A decimal number as text" });

export const calendarDate = z
  .string()
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({ example: "2026-12-31" });

const text = (max: number) => z.string().trim().max(max).nullish();
export const currencyCode = z
  .string()
  .regex(/^[A-Z]{3}$/, "Use a three-letter currency code")
  .refine(isCurrencyCode, "not a currency code")
  .openapi({ example: "USD" });

export const workspaceParam = z.object({ workspaceId: id });
export const rfqParam = workspaceParam.extend({ rfqId: id });
export const rfqLineParam = rfqParam.extend({ lineId: id });
export const rfqSupplierParam = rfqParam.extend({ supplierId: id });
export const quoteParam = workspaceParam.extend({ quoteId: id });
export const quoteLineParam = quoteParam.extend({ lineId: id });

const paging = {
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
};
export const listRfqsQuery = z.object({
  ...paging,
  status: z
    .enum(["open", ...RFQ_STATUSES])
    .optional()
    .openapi({ description: "open: draft and sent" }),
});
export const listQuotesQuery = z.object({
  ...paging,
  supplierId: id.optional(),
  status: z
    .enum(["open", ...SUPPLIER_QUOTE_STATUSES])
    .optional()
    .openapi({ description: "open: everything not finished" }),
});

const rfqFields = {
  dueDate: calendarDate.nullish().openapi({
    description: "When answers are wanted",
  }),
  requiredDate: calendarDate.nullish().openapi({
    description: "When the goods are needed",
  }),
  supplierNotes: text(MAX_NOTES).openapi({
    description: "Every supplier on the request reads this",
  }),
  internalNotes: text(MAX_NOTES).openapi({
    description: "Never shown outside the workspace",
  }),
};

export const rfqLineBody = z
  .object({
    itemId: id.nullish(),
    description: text(MAX_DESCRIPTION).openapi({
      description: "Required without an item; the item's name by default",
    }),
    unitId: id.nullish(),
    quantities: z.array(positiveNumber).min(1).max(MAX_QUANTITIES).openapi({
      description: "The quantities to price, each once",
    }),
    note: text(MAX_LINE_NOTE).openapi({ description: "Shown to suppliers" }),
  })
  .openapi("RfqLineInput");

const title = z.string().trim().min(1).max(MAX_TITLE);

export const createRfqBody = z
  .object({
    title,
    ...rfqFields,
    lines: z.array(rfqLineBody).max(MAX_LINES).optional(),
    supplierIds: z.array(id).max(MAX_SUPPLIERS).optional(),
  })
  .openapi("CreateRfq");
export const updateRfqBody = z
  .object({ title: title.optional(), ...rfqFields })
  .openapi("UpdateRfq");

export const addSupplierBody = z
  .object({ supplierId: id, contactId: id.nullish() })
  .openapi("AddRfqSupplier");

export const sendBody = z
  .object({
    email: z.boolean().openapi({
      description:
        "Also email each supplier its link. Suppliers without an address, and servers without email, still get a link.",
    }),
  })
  .openapi("SendQuoteRequest");

export const rfqActionBody = z
  .object({ action: z.enum(["close", "reopen", "cancel"]) })
  .openapi("RfqAction");

export const winnersBody = z
  .object({
    picks: z
      .array(z.object({ rfqLineId: id, priceId: id.nullable() }))
      .min(1)
      .max(MAX_LINES),
  })
  .openapi("RfqWinners");

const idempotencyKey = z.string().min(8).max(200).optional().openapi({
  description:
    "A key of your own per submission: sending the same one again returns the first result and writes nothing.",
});
const orderFields = {
  savePrices: z.boolean().default(false).openapi({
    description:
      "Also save every quoted price to the supplier's items. Needs supplier:update.",
  }),
  acknowledgedWarnings: acknowledgedWarningsField,
  idempotencyKey,
};
export const orderRfqBody = z.object(orderFields).openapi("OrderRfq");
export const orderQuoteBody = z
  .object({
    priceIds: z.array(id).min(1).max(MAX_LINES).openapi({
      description: "One price of each line to order",
    }),
    ...orderFields,
  })
  .openapi("OrderSupplierQuote");

const quoteFields = {
  contactId: id.nullish(),
  currency: currencyCode.optional(),
  exchangeRate: positiveNumber.optional().openapi({
    description:
      "Company currency per unit of the quote's currency, to compare quotes",
  }),
  supplierReference: text(MAX_TEXT).openapi({
    description: "The supplier's own quote number",
  }),
  validUntil: calendarDate.nullish(),
  shippingCost: zeroOrMore.optional(),
  supplierNote: text(MAX_NOTES).openapi({
    description: "What the supplier wrote",
  }),
  internalNotes: text(MAX_NOTES).openapi({
    description: "Never shown outside the workspace",
  }),
};
export const updateQuoteBody = z
  .object(quoteFields)
  .openapi("UpdateSupplierQuote");

export const priceFields = {
  quantity: positiveNumber,
  unitPrice: zeroOrMore.nullable().openapi({
    description: "Null: no offer for this quantity",
  }),
  setupPrice: zeroOrMore.nullish(),
  leadTimeDays: z.number().int().min(0).max(MAX_LEAD_TIME_DAYS).nullish(),
};

export const quoteLineBody = z
  .object({
    itemId: id.nullish(),
    description: text(MAX_DESCRIPTION),
    unitId: id.nullish(),
    conversionFactor: positiveNumber.nullish().openapi({
      description: "The item's own units in one quoted unit, such as a pack",
    }),
    supplierPartNumber: text(MAX_TEXT),
    noBid: z.boolean().optional(),
    supplierNote: text(MAX_LINE_NOTE),
    prices: z.array(z.object(priceFields)).min(1).max(MAX_QUANTITIES),
  })
  .openapi("SupplierQuoteLineInput");

export const createQuoteBody = z
  .object({
    supplierId: id,
    ...quoteFields,
    lines: z.array(quoteLineBody).max(MAX_LINES).optional().openapi({
      description:
        "The quote's lines, created with it. Needs the right to see purchase prices.",
    }),
  })
  .openapi("CreateSupplierQuote");

export const quoteActionBody = z
  .object({
    action: z.enum(["accept", "decline", "reopen", "cancel"]).openapi({
      description:
        "accept settles the numbers: nobody can change them until it is reopened",
    }),
    reason: text(MAX_NOTES),
  })
  .openapi("SupplierQuoteAction");
