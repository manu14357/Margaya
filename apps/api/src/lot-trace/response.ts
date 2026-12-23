import {
  LOT_LINK_KINDS,
  LOT_RECALL_STATUSES,
  WORK_ORDER_STATUSES,
} from "../database/schema";
import { lotItemSchema, lotSummarySchema } from "../lot/response";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { allowedActionsField } from "../utils/posting";

// Quantities are decimal text, empty or null without stock:read. No cost.

const tracedLot = lotSummarySchema.extend({
  depth: z.number().int().openapi({
    description: "Steps from the nearest starting lot, which is 0.",
  }),
});

const orderSchema = z.object({
  id: z.string(),
  number: z.string().nullable().openapi({
    description: "Null: a work order the caller may not see.",
  }),
  status: z.enum(WORK_ORDER_STATUSES).nullable(),
  item: lotItemSchema
    .extend({
      tracked: z.boolean().openapi({
        description:
          "False: what it makes has no lots, so the trace ends there.",
      }),
    })
    .nullable(),
});

const linkSchema = z.union([
  z.object({
    kind: z.enum(LOT_LINK_KINDS),
    fromLotId: z.string(),
    toLotId: z.string(),
    quantity: z.string(),
  }),
  z.object({
    kind: z.enum(["issued", "made"]),
    orderId: z.string(),
    lotId: z.string(),
    quantity: z.string(),
  }),
]);

const documentSchema = z.object({
  documentId: z.string(),
  number: z.string(),
  purpose: z.string().nullable(),
  partnerName: z.string().nullable(),
  postingDate: z.string(),
  lotId: z.string(),
  quantity: z.string(),
});

const stopped = z.enum(["depth", "size"]).nullable().openapi({
  description: "Not null: there is more than the trace shows.",
});

const tracedSchema = z
  .object({
    lots: z.array(tracedLot),
    orders: z.array(orderSchema),
    links: z.array(linkSchema),
    stopped,
    documents: z.array(documentSchema).nullable().openapi({
      description:
        "Going up, the receipts that brought lots in; going down, the shipments that sent them out. Null without stock:read.",
    }),
    documentsCut: z.boolean(),
  })
  .openapi("TracedLots");

export const traceSchema = z
  .object({ up: tracedSchema.nullable(), down: tracedSchema.nullable() })
  .openapi("LotTrace");

const reachFields = {
  totals: z.object({
    lots: z.number().int(),
    inStock: z.number().int().nullable(),
    unavailable: z.number().int().openapi({
      description: "On hold or rejected.",
    }),
    shipped: z.number().int().nullable(),
  }),
  partners: z
    .array(z.object({ name: z.string(), lots: z.number().int() }))
    .nullable(),
  orders: z.array(orderSchema),
  documents: z.array(documentSchema).nullable(),
  stopped,
  cut: z.boolean().openapi({
    description: "The lists hold 500 rows at most; the CSV has them all.",
  }),
};

export const recallPreviewSchema = z
  .object({ ...reachFields, lots: z.array(tracedLot) })
  .openapi("RecallPreview");

const recallFields = {
  id: z.string(),
  number: z.string(),
  title: z.string(),
  status: z.enum(LOT_RECALL_STATUSES),
  createdAt: responseTimestamp,
  createdBy: z.string().nullable(),
  closedAt: nullableResponseTimestamp,
};

export const recallListSchema = z
  .object({
    recalls: z.array(
      z.object({
        ...recallFields,
        lots: z.number().int(),
        held: z.number().int(),
      }),
    ),
    nextCursor: z.string().nullable(),
  })
  .openapi("RecallList");

export const recallDetailSchema = z
  .object({
    ...recallFields,
    reason: z.string(),
    closedBy: z.string().nullable(),
    task: z
      .object({ id: z.string(), key: z.string(), title: z.string() })
      .nullable(),
    ...reachFields,
    lots: z.array(tracedLot.extend({ root: z.boolean(), held: z.boolean() })),
    held: z.number().int(),
    stock: z
      .array(
        z.object({
          lotId: z.string(),
          site: z.object({ id: z.string(), name: z.string() }),
          bin: z.object({ id: z.string(), code: z.string() }).nullable(),
          onHand: z.string(),
        }),
      )
      .nullable(),
    newLots: z.number().int().openapi({
      description: "Lots made since that are not in the recall yet.",
    }),
    allowedActions: allowedActionsField,
  })
  .openapi("Recall");

export const openedRecallSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    taskCreated: z.boolean(),
  })
  .openapi("OpenedRecall");

export const recallCountSchema = z
  .object({ lots: z.number().int() })
  .openapi("RecallLotCount");
