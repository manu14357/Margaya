import {
  SERVICE_DISPOSITIONS,
  SERVICE_JOB_STATUSES,
  SERVICE_RETURN_STATUSES,
  SERVICE_UNIT_STATUSES,
} from "../database/schema";
import { z } from "../openapi";
import { GOODS_TO } from "./types";

const time = z.coerce.date();
const person = z.object({ id: z.string(), name: z.string() }).nullable();

export const returnSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status: z.enum(SERVICE_RETURN_STATUSES),
    customer: z.object({
      id: z.string(),
      number: z.string(),
      name: z.string(),
    }),
    reference: z.string().nullable(),
    lineCount: z.number().int(),
    /** Its first line, so a list says what it is about. */
    firstLine: z.string().nullable(),
    waitingForDecision: z.number().int().openapi({
      description: "Lines that came in and are not decided yet.",
    }),
    createdAt: time,
    authorizedAt: time.nullable(),
    receivedAt: time.nullable(),
    closedAt: time.nullable(),
  })
  .openapi("ServiceReturn");

export const returnListSchema = z
  .object({
    returns: z.array(returnSummarySchema),
    nextCursor: z.string().nullable(),
    hasAny: z.boolean().openapi({
      description:
        "Whether the workspace has any return, whatever the filters.",
    }),
  })
  .openapi("ServiceReturnList");

const lineSchema = z
  .object({
    id: z.string(),
    description: z.string(),
    serialNumber: z.string().nullable(),
    quantity: z.string(),
    receivedQuantity: z.string(),
    reason: z.string().nullable(),
    item: z
      .object({
        id: z.string(),
        number: z.string(),
        revision: z.string(),
        name: z.string(),
        unit: z.string(),
        decimals: z.number().int(),
        tracking: z.string(),
      })
      .nullable(),
    unit: z
      .object({
        id: z.string(),
        name: z.string(),
        serialNumber: z.string().nullable(),
        status: z.enum(SERVICE_UNIT_STATUSES),
        labourWarrantyEnds: z.string().nullable(),
        partsWarrantyEnds: z.string().nullable(),
        warranty: z.object({ labour: z.boolean(), parts: z.boolean() }),
      })
      .nullable()
      .openapi({ description: "Needs service_unit:read." }),
    disposition: z.enum(SERVICE_DISPOSITIONS).nullable(),
    dispositionNote: z.string().nullable(),
    job: z
      .object({
        id: z.string(),
        number: z.string(),
        status: z.enum(SERVICE_JOB_STATUSES),
      })
      .nullable()
      .openapi({
        description: "The repair job, when the caller may see its project.",
      }),
    creditNote: z
      .object({ id: z.string(), number: z.string(), status: z.string() })
      .nullable()
      .openapi({
        description: "The credit note it made. Needs sales_invoice:read.",
      }),
    replacementOrder: z
      .object({ id: z.string(), number: z.string(), status: z.string() })
      .nullable()
      .openapi({
        description: "The replacement order it made. Needs sales_order:read.",
      }),
    onHold: z.string().openapi({
      description: "How much of it is on hold in stock; 0 with Inventory off.",
    }),
    allowedActions: z.array(z.enum(["decide", "send_back", "undo_decision"])),
    goodsChoices: z.array(z.enum(GOODS_TO)).openapi({
      description:
        "Where its goods can go when it is decided; empty while none are on hold. Scrap needs stock:adjust while Inventory is on.",
    }),
  })
  .openapi("ServiceReturnLine");

export const returnDetailSchema = returnSummarySchema
  .extend({
    contact: z.object({ id: z.string(), name: z.string() }).nullable(),
    order: z
      .object({ id: z.string(), number: z.string() })
      .nullable()
      .openapi({ description: "Needs sales_order:read." }),
    site: z
      .object({ id: z.string(), code: z.string(), name: z.string() })
      .nullable(),
    customerNotes: z.string().nullable(),
    internalNotes: z.string().nullable(),
    cancelReason: z.string().nullable(),
    restockFeePercent: z.string().openapi({
      description:
        "Kept back from a credit note made from this return, in percent; 0 for none.",
    }),
    inventoryOn: z.boolean().openapi({
      description:
        "Whether receiving and deciding move stock (the Inventory app).",
    }),
    createdBy: person,
    authorizedBy: person,
    receivedBy: person,
    closedBy: person,
    lines: z.array(lineSchema),
    salesActions: z
      .array(z.enum(["credit_note", "replacement_order"]))
      .openapi({
        description:
          "What the caller may make in Sales now: a credit note for lines decided Credit, an order for lines decided Replace.",
      }),
    documents: z
      .array(
        z.object({
          id: z.string(),
          number: z.string(),
          kind: z.string(),
          voided: z.boolean(),
          postingDate: z.string().nullable(),
          carrier: z.string().nullable(),
          trackingNumber: z.string().nullable(),
        }),
      )
      .openapi({
        description:
          "Its receipts and what moved goods since. Needs stock:read.",
      }),
    allowedActions: z.array(
      z.enum([
        "update",
        "authorize",
        "revise",
        "receive",
        "close",
        "reopen",
        "cancel",
        "delete",
      ]),
    ),
  })
  .openapi("ServiceReturnDetail");

export const deletedReturnSchema = z.object({ id: z.string() });
