import { WORK_ORDER_CONSUME_MODES } from "../database/schema";
import { z } from "../openapi";
import { isValidDateString } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting";

const MAX_LINES = 200;
const MAX_LOTS = 500;

const id = z.string().min(1).max(64);
const decimal = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,12})?$/, {
    message: "A decimal number as text, zero or above",
  })
  .openapi({ description: "A decimal number as text, for example 12.5." });
const percent = z
  .string()
  .regex(/^\d{1,2}(\.\d{1,3})?$/, { message: "0 to 99.999" })
  .openapi({ description: "0 up to 99.999, as text." });
const day = z
  .string()
  .refine(isValidDateString, { message: "Not a calendar date (YYYY-MM-DD)" })
  .openapi({
    description: "A calendar date, YYYY-MM-DD. Today when left out.",
  });
const note = z.string().trim().max(500).nullable();
const idempotencyKey = z.string().min(8).max(200).openapi({
  description:
    "A key of your own per submission: sending the same one again does nothing new and answers with the first result.",
});

export const workspaceParam = z.object({ workspaceId: z.string() });
export const orderParam = workspaceParam.extend({ orderId: z.string() });
export const materialParam = orderParam.extend({ materialId: z.string() });
export const itemParam = workspaceParam.extend({ itemId: z.string() });

const materialFields = {
  quantityPer: decimal.openapi({
    description: "For one piece, in the component's own unit, without loss.",
  }),
  scrapPercent: percent.openapi({
    description: "Expected loss, 0 up to 99.999.",
  }),
  operationId: id.nullable().openapi({
    description: "The operation of this order that uses it.",
  }),
  binId: id.nullable().openapi({
    description: "The stock location it is taken from; null: the best one.",
  }),
  consume: z.enum(WORK_ORDER_CONSUME_MODES).openapi({
    description:
      "manual: someone issues it. backflush: taken by itself when finished goods are received.",
  }),
  note,
};

export const addMaterialBody = z
  .object({
    itemId: id,
    quantityPer: materialFields.quantityPer,
    scrapPercent: materialFields.scrapPercent.default("0"),
    operationId: materialFields.operationId.default(null),
    binId: materialFields.binId.default(null),
    consume: materialFields.consume.default("manual"),
    note: note.default(null),
  })
  .openapi("AddWorkOrderMaterialInput");

export const updateMaterialBody = z
  .object(materialFields)
  .partial()
  .openapi("UpdateWorkOrderMaterialInput");

const lot = z.object({
  lotId: id,
  quantity: decimal,
  overrideReason: note.optional().openapi({
    description: "Why an expired lot is used, when the policy asks for it.",
  }),
});

const moveBody = {
  postingDate: day.optional(),
  acknowledgedWarnings: acknowledgedWarningsField,
  idempotencyKey: idempotencyKey.optional(),
};

const moveLine = {
  materialId: id,
  quantity: decimal.openapi({ description: "In the item's own unit." }),
  binId: id.nullable().optional(),
  lots: z.array(lot).max(MAX_LOTS).optional().openapi({
    description:
      "Batch and serial items: which lots, adding up to the quantity.",
  }),
  note: note.optional(),
};

export const issueBody = z
  .object({
    lines: z
      .array(
        z.object({
          ...moveLine,
          scanned: z.boolean().optional().openapi({
            description:
              "The lots were scanned. Required for batch and serial items when the workspace asks for a scan.",
          }),
        }),
      )
      .min(1)
      .max(MAX_LINES),
    ...moveBody,
  })
  .openapi("IssueWorkOrderMaterialInput");

export const returnBody = z
  .object({
    lines: z.array(z.object(moveLine)).min(1).max(MAX_LINES),
    ...moveBody,
  })
  .openapi("ReturnWorkOrderMaterialInput");

export const scanQuery = z.object({
  code: z.string().min(1).max(512).openapi({
    description: "What the scanner read: a lot or item label, or its link.",
  }),
  operationId: id.optional().openapi({
    description: "The operation someone works at: its material comes first.",
  }),
});

export const pickingBody = z
  .object({
    toBinId: id.nullable().optional().openapi({
      description:
        "Where to bring it. Left out: the stock location of each operation's work center.",
    }),
    operationId: id.nullable().optional().openapi({
      description:
        "Only this operation's material. Left out: the whole order's.",
    }),
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("CreateWorkOrderPickingListInput");

export const receiveBody = z
  .object({
    quantity: decimal.optional().openapi({
      description:
        "Good pieces to take into stock. Left out: all that are finished and not received yet.",
    }),
    binId: id.nullable().optional(),
    lots: z
      .array(
        z.object({
          lotId: id.optional(),
          number: z.string().trim().min(1).max(100).optional(),
          quantity: decimal,
          expiresOn: day.nullable().optional(),
          manufacturedOn: day.nullable().optional(),
          properties: z
            .record(
              z.string().max(64),
              z.union([z.string().max(500), z.number(), z.boolean()]),
            )
            .optional()
            .openapi({
              description: "What the item asks to record on its lots, by id.",
            }),
        }),
      )
      .max(MAX_LOTS)
      .optional()
      .openapi({
        description:
          "Batch and serial items. Left out: the batch or the next units made at release.",
      }),
    ...moveBody,
  })
  .openapi("ReceiveWorkOrderOutputInput");

export const demandQuery = z.object({
  itemIds: z
    .string()
    .max(16_000)
    .transform((value) => value.split(",").filter(Boolean))
    .pipe(z.array(id).min(1).max(250))
    .openapi({
      type: "string",
      description: "Item ids, separated by commas; at most 250.",
    }),
});

export const issueDocumentParam = orderParam.extend({ documentId: z.string() });

export const undoIssueBody = z
  .object({
    reason: z.string().trim().max(500).nullable().optional().openapi({
      description:
        "Why, for the document's history. Left out: a standard text.",
    }),
    idempotencyKey: idempotencyKey.optional(),
  })
  .openapi("UndoWorkOrderIssue");
