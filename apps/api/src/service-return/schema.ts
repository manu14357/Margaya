import {
  SERVICE_DISPOSITIONS,
  SERVICE_RETURN_STATUSES,
} from "../database/schema";
import { lineLotsField } from "../lot/fields";
import { isCalendarDay } from "../lot/rules";
import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting";
import {
  GOODS_TO,
  MAX_DESCRIPTION,
  MAX_LINE_REASON,
  MAX_NOTE,
  MAX_NOTES,
  MAX_RETURN_LINES,
  RECEIVE_TO,
} from "./types";

const id = z.string().min(1).max(64);
const quantity = z.string().max(40).openapi({
  description: "A decimal number above zero, in the item's unit.",
});
const day = z
  .string()
  .max(10)
  .refine(isCalendarDay, { message: "Not a calendar date" })
  .openapi({ description: "A calendar date, YYYY-MM-DD; today by default." });
const idempotencyKey = z.string().min(8).max(200).optional().openapi({
  description:
    "The same key answers with the first result and writes nothing again.",
});

/** A restocking fee: the part of a credit kept back, in percent. */
export const restockFeeField = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, "A percent from 0 to 100")
  .refine((value) => Number(value) <= 100, "A percent from 0 to 100")
  .openapi({ description: "Percent, 0 to 100, up to two decimals." });

export const workspaceParam = z.object({ workspaceId: z.string() });
export const returnParam = workspaceParam.extend({ returnId: z.string() });
export const returnLineParam = returnParam.extend({ lineId: z.string() });

/** The list's filters; the CSV export reads the same ones. */
export const listReturnsFilters = {
  q: z.string().max(200).optional().openapi({
    description: "Number, reference, customer, product or serial number.",
  }),
  customerId: id.optional(),
  status: z
    .enum([...SERVICE_RETURN_STATUSES, "open"])
    .optional()
    .openapi({
      description:
        "One status, or open for every return that is not closed or cancelled.",
    }),
};
export const listReturnsQuery = z.object({
  ...listReturnsFilters,
  cursor: z.string().max(1_000).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const returnLineBody = z
  .object({
    unitId: id.nullable().optional().openapi({
      description:
        "One unit of this customer; its item, name and serial number are taken over and the quantity is 1.",
    }),
    itemId: id.nullable().optional(),
    description: z.string().max(MAX_DESCRIPTION).nullable().optional().openapi({
      description: "What it is; needed without a unit and an item.",
    }),
    serialNumber: z.string().max(120).nullable().optional(),
    quantity: quantity.optional().openapi({ description: "1 when left out." }),
    reason: z.string().max(MAX_LINE_REASON).nullable().optional().openapi({
      description: "Why it comes back, in the customer's words.",
    }),
  })
  .openapi("ServiceReturnLineInput");

const lines = z.array(returnLineBody).max(MAX_RETURN_LINES);
const details = {
  contactId: id.nullable().optional(),
  reference: z.string().max(200).nullable().optional().openapi({
    description: "The customer's own number for it.",
  }),
  siteId: id.nullable().optional().openapi({
    description: "The site the goods come to.",
  }),
  customerNotes: z.string().max(MAX_NOTES).nullable().optional().openapi({
    description: "Printed on the return slip.",
  }),
  internalNotes: z.string().max(MAX_NOTES).nullable().optional(),
  restockFeePercent: restockFeeField.optional().openapi({
    description:
      "Kept back from the credit note as a restocking fee, in percent. A new return starts with the Service settings' fee. Changes only credit notes made after it.",
  }),
};

export const createReturnBody = z
  .object({
    customerId: id,
    orderId: id.nullable().optional().openapi({
      description:
        "The sales order it comes from. No more than it shipped can be authorized then. Needs sales_order:read.",
    }),
    ...details,
    lines: lines.optional(),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("CreateServiceReturnRequest");

export const updateReturnBody = z
  .object({
    orderId: id.nullable().optional(),
    ...details,
    lines: lines.optional().openapi({
      description:
        "All lines as they should be; they replace the old ones. Only while the return is a draft, as for orderId.",
    }),
  })
  .openapi("UpdateServiceReturnRequest");

export const authorizeReturnBody = z
  .object({ acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("AuthorizeServiceReturnRequest");

export const cancelReturnBody = z
  .object({ reason: z.string().min(1).max(MAX_NOTE) })
  .openapi("CancelServiceReturnRequest");

const jobProjectId = id.optional().openapi({
  description:
    "The project of a repair job; the Service settings' project when left out.",
});

export const receiveReturnBody = z
  .object({
    idempotencyKey,
    siteId: id.nullable().optional().openapi({
      description: "Left out: the return's site. Needed when stock moves.",
    }),
    postingDate: day.optional(),
    notes: z.string().max(MAX_NOTE).nullable().optional(),
    jobProjectId,
    lines: z
      .array(
        z.object({
          lineId: id,
          quantity,
          to: z.enum(RECEIVE_TO).default("hold").openapi({
            description:
              "hold: waits for a decision, on hold in stock when the Inventory app is on. repair: stays the customer's, out of stock, and a repair job is made at once (needs service_job:create).",
          }),
          binId: id.nullable().optional().openapi({
            description:
              "Where it is put; the site's inspection location when left out. A location whose stock is available is refused, except for batches and serial numbers.",
          }),
          lots: lineLotsField.openapi({
            description:
              "Batch and serial items; the unit's serial number when left out.",
          }),
        }),
      )
      .min(1)
      .max(MAX_RETURN_LINES),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("ReceiveServiceReturnRequest");

export const decideReturnLineBody = z
  .object({
    idempotencyKey,
    disposition: z.enum(SERVICE_DISPOSITIONS).openapi({
      description:
        "repair makes a service job (needs service_job:create); restock and scrap settle the goods; replace and credit say what the customer gets, as a note.",
    }),
    note: z.string().max(MAX_NOTE).nullable().optional().openapi({
      description:
        "For replace and credit: the number of the new order or the credit note.",
    }),
    goods: z.enum(GOODS_TO).optional().openapi({
      description:
        "Where goods on hold in stock go with replace, credit and no_action: back to stock, to scrap or to the customer. restock and scrap say so themselves; repair keeps them on hold until they are sent back.",
    }),
    binId: id.nullable().optional().openapi({
      description: "Back to stock: the location; the usual one when left out.",
    }),
    reasonId: id.nullable().optional().openapi({
      description: "Scrap: an adjustment reason of the Inventory app.",
    }),
    jobProjectId,
    postingDate: day.optional(),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("DecideServiceReturnLineRequest");

export const sendBackBody = z
  .object({
    idempotencyKey,
    carrier: z.string().max(200).nullable().optional(),
    trackingNumber: z.string().max(200).nullable().optional(),
    postingDate: day.optional(),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("SendBackServiceReturnLineRequest");
