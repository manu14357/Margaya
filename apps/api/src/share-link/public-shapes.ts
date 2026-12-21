import { nullableResponseTimestamp, z } from "../openapi";
import type { SupplierOrderView } from "../purchase-order/acknowledge";
import { currencyDigits } from "../purchase-order/money";
import { calendarDate, priceFields, zeroOrMore } from "../rfq/schema";
import { MAX_LINES, MAX_QUANTITIES, MAX_TEXT } from "../rfq/types";
import type { publicCompany } from "./company";

// What the supplier pages send and get back, shared by the pages a link
// opens (public.ts) and the supplier portal (supplier-portal/public.ts), so
// both show a supplier exactly the same fields.

const name = z
  .string()
  .trim()
  .transform((value) => value.replace(/\s+/g, " "))
  .pipe(z.string().min(1).max(MAX_TEXT))
  .openapi({ type: "string", description: "Who answers, as they type it" });
const shortText = z.string().trim().max(MAX_TEXT).nullish();
const note = z.string().trim().max(2_000).nullish();

export const submitBody = z
  .strictObject({
    name,
    currency: z.string().length(3).openapi({
      description:
        "The currency the page showed; 409 when the prices are asked in another one now",
    }),
    reference: shortText.openapi({ description: "Your own quote number" }),
    validUntil: calendarDate.nullish(),
    shippingCost: zeroOrMore.nullish(),
    note,
    lines: z
      .array(
        z.strictObject({
          lineId: z.string().min(1).max(64),
          noBid: z.boolean(),
          supplierPartNumber: shortText,
          note: z.string().trim().max(1_000).nullish(),
          prices: z
            .array(z.strictObject(priceFields))
            .min(1)
            .max(MAX_QUANTITIES),
        }),
      )
      .min(1)
      .max(MAX_LINES),
  })
  .openapi("SubmitPublicQuote");

export const declineBody = z
  .strictObject({ name, reason: note })
  .openapi("DeclinePublicQuote");

export const confirmBody = z
  .strictObject({
    name,
    note,
    revision: z.number().int().min(0).openapi({
      description:
        "The revision the page showed; 409 when there is a newer one",
    }),
    promisedDate: calendarDate.nullish().openapi({
      description: "When the whole order arrives",
    }),
    lines: z
      .array(
        z.strictObject({
          lineId: z.string().min(1).max(64),
          promisedDate: calendarDate.nullable(),
        }),
      )
      .max(500)
      .optional()
      .openapi({ description: "Lines that arrive on another day" }),
  })
  .openapi("ConfirmPublicOrder");

const companySchema = z.object({
  name: z.string(),
  address: z.array(z.string()),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  website: z.string().nullable(),
});
const day = z.string().nullable();

export const publicQuoteSchema = z
  .object({
    company: companySchema,
    supplierName: z.string(),
    buyerName: z.string().nullable(),
    number: z.string(),
    title: z.string().nullable(),
    note: z.string().nullable(),
    dueDate: day,
    requiredDate: day,
    currency: z.string(),
    currencyDigits: z.number().int(),
    status: z.enum(["open", "submitted", "declined", "closed"]),
    canAnswer: z.boolean(),
    answer: z.object({
      submittedAt: nullableResponseTimestamp,
      name: z.string().nullable(),
      reference: z.string().nullable(),
      validUntil: day,
      shippingCost: z.string(),
      note: z.string().nullable(),
    }),
    lines: z.array(
      z.object({
        id: z.string(),
        itemNumber: z.string().nullable(),
        description: z.string(),
        unitCode: z.string().nullable(),
        note: z.string().nullable(),
        supplierPartNumber: z.string().nullable(),
        noBid: z.boolean(),
        supplierNote: z.string().nullable(),
        prices: z.array(
          z.object({
            quantity: z.string(),
            unitPrice: z.string().nullable(),
            setupPrice: z.string(),
            leadTimeDays: z.number().int().nullable(),
          }),
        ),
      }),
    ),
  })
  .openapi("PublicSupplierQuote");

export const publicOrderSchema = z
  .object({
    company: companySchema,
    number: z.string(),
    revision: z.number().int(),
    currency: z.string(),
    currencyDigits: z.number().int(),
    orderDate: day,
    requiredDate: day,
    promisedDate: day,
    supplierReference: z.string().nullable(),
    paymentTerms: z.string().nullable(),
    supplierNotes: z.string().nullable(),
    supplierName: z.string(),
    contactName: z.string().nullable(),
    buyerName: z.string().nullable(),
    shipTo: z.string().nullable(),
    shippingCost: z.string(),
    taxAmount: z.string(),
    subtotal: z.string(),
    total: z.string(),
    confirmedAt: nullableResponseTimestamp,
    confirmedBy: z.string().nullable(),
    confirmationNote: z.string().nullable(),
    canConfirm: z.boolean(),
    lines: z.array(
      z.object({
        id: z.string(),
        itemNumber: z.string().nullable(),
        description: z.string(),
        supplierPartNumber: z.string().nullable(),
        quantity: z.string(),
        unitCode: z.string().nullable(),
        unitPrice: z.string(),
        setupPrice: z.string(),
        amount: z.string(),
        requiredDate: day,
        promisedDate: day,
        note: z.string().nullable(),
      }),
    ),
  })
  .openapi("PublicPurchaseOrder");

/** Names every field, so a new one in the view never leaks by itself. */
export function orderAnswer(
  view: SupplierOrderView,
  company: Awaited<ReturnType<typeof publicCompany>>,
) {
  return {
    company,
    number: view.number,
    revision: view.revision,
    currency: view.currency,
    currencyDigits: currencyDigits(view.currency),
    orderDate: view.orderDate,
    requiredDate: view.requiredDate,
    promisedDate: view.promisedDate,
    supplierReference: view.supplierReference,
    paymentTerms: view.paymentTerms,
    supplierNotes: view.supplierNotes,
    supplierName: view.supplierName,
    contactName: view.contactName,
    buyerName: view.buyerName,
    shipTo: view.shipTo,
    shippingCost: view.shippingCost,
    taxAmount: view.taxAmount,
    subtotal: view.subtotal,
    total: view.total,
    confirmedAt: view.acknowledgedAt,
    confirmedBy: view.acknowledgedBy,
    confirmationNote: view.acknowledgementNote,
    canConfirm: view.canAcknowledge,
    lines: view.lines.map((line) => ({
      id: line.id,
      itemNumber: line.itemNumber,
      description: line.description,
      supplierPartNumber: line.supplierPartNumber,
      quantity: line.quantity,
      unitCode: line.unitCode,
      unitPrice: line.unitPrice,
      setupPrice: line.setupPrice,
      amount: line.amount,
      requiredDate: line.requiredDate,
      promisedDate: line.promisedDate,
      note: line.note,
    })),
  };
}
