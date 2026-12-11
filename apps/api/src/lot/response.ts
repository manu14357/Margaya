import {
  EXPIRED_POLICIES,
  INVENTORY_DOCUMENT_KINDS,
  LOT_HOLD_SOURCES,
  LOT_KINDS,
  LOT_PROPERTY_TYPES,
  LOT_RECALL_STATUSES,
  LOT_STATUSES,
} from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { LOT_ACTIONS } from "./queries";

// Quantities travel as decimal text in the item's own unit. They are null
// without stock:read. No response carries a cost or a price.

const amount = z.string().nullable().openapi({
  example: "12.5",
  description: "Null without stock:read.",
});
const day = z.string().nullable().openapi({ format: "date" });

export const lotItemSchema = z.object({
  id: z.string(),
  number: z.string(),
  revision: z.string(),
  name: z.string(),
  unitCode: z.string(),
});

export const lotSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    kind: z.enum(LOT_KINDS),
    status: z.enum(LOT_STATUSES),
    item: lotItemSchema,
    expiresOn: day,
    expiry: z.enum(["expired", "soon"]).nullable().openapi({
      description: "soon: inside the notice days of the item.",
    }),
    manufacturedOn: day,
    supplierLot: z.string().nullable(),
    supplierName: z.string().nullable(),
    createdAt: responseTimestamp,
    onHand: amount,
    available: amount,
    places: z.number().int().nullable(),
  })
  .openapi("Lot");

export const lotListSchema = z
  .object({
    lots: z.array(lotSummarySchema),
    nextCursor: z.string().nullable(),
    hasAny: z.boolean().openapi({
      description: "Whether the workspace has any lot, whatever the filters.",
    }),
  })
  .openapi("LotList");

export const lotDetailSchema = lotSummarySchema
  .extend({
    notes: z.string().nullable(),
    createdBy: z.string().nullable(),
    expiredPolicy: z.enum(EXPIRED_POLICIES),
    properties: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        type: z.enum(LOT_PROPERTY_TYPES),
        options: z.array(z.string()),
        required: z.boolean(),
        value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
      }),
    ),
    stock: z
      .array(
        z.object({
          site: z.object({
            id: z.string(),
            code: z.string(),
            name: z.string(),
          }),
          bin: z
            .object({ id: z.string(), code: z.string(), name: z.string() })
            .nullable(),
          onHand: z.string(),
          available: z.boolean(),
        }),
      )
      .nullable(),
    holds: z.array(
      z.object({
        id: z.string(),
        source: z.enum(LOT_HOLD_SOURCES),
        sourceId: z.string().nullable(),
        sourceNumber: z.string().nullable(),
        reason: z.string().nullable().openapi({
          description: "Null for an NCR you may not open.",
        }),
        createdAt: responseTimestamp,
        createdBy: z.string().nullable(),
        releasedAt: nullableResponseTimestamp,
        releasedBy: z.string().nullable(),
        releaseNote: z.string().nullable(),
      }),
    ),
    sourceDocument: z
      .object({
        id: z.string(),
        number: z.string(),
        kind: z.enum(INVENTORY_DOCUMENT_KINDS),
      })
      .nullable(),
    workOrder: z.object({ id: z.string(), number: z.string() }).nullable(),
    recalls: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        title: z.string(),
        status: z.enum(LOT_RECALL_STATUSES),
      }),
    ),
    allowedActions: z.array(z.enum(LOT_ACTIONS)),
  })
  .openapi("LotDetail");

export const lotSplitSchema = z
  .object({ lotId: z.string(), number: z.string() })
  .openapi("LotSplit");
