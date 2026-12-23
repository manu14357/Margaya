import { isDecimalString } from "@margaya/apps";
import {
  INCOTERMS,
  INVENTORY_DOCUMENT_KINDS,
  INVENTORY_DOCUMENT_STATUSES,
  INVENTORY_REASON_KINDS,
  INVENTORY_SOURCE_TYPES,
  NEGATIVE_STOCK_MODES,
  WITHIN_TOLERANCE_MODES,
} from "../database/schema";
import {
  knownLotsField,
  lineLotsField,
  MAX_LOTS_PER_LINE,
} from "../lot/fields";
import { z } from "../openapi";
import { acknowledgedWarningsField } from "../utils/posting";
import {
  ADJUST_MODES,
  DEFAULT_LIST_LIMIT,
  DOCUMENT_PURPOSES,
  MAX_DOCUMENT_LINES,
  MAX_LIST_LIMIT,
  MAX_LONG_TEXT,
  MAX_SHORT_TEXT,
} from "./types";

const id = z.string().min(1).max(64);

const quantity = z
  .string()
  .max(20)
  .refine((value) => isDecimalString(value) && !value.startsWith("-"), {
    message: "Enter a number, zero or more",
  })
  .openapi({ description: "Decimal text.", example: "12.5" });

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) => {
      const date = new Date(`${value}T00:00:00Z`);
      return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value
      );
    },
    { message: "Not a calendar day" },
  )
  .openapi({ example: "2026-12-10" });

const idempotencyKey = z.string().min(8).max(200).optional().openapi({
  description:
    "A key of your own per submission: sending the same one again returns the first result and writes nothing.",
});
const usualBin = id.nullable().optional().openapi({
  description:
    "A stock location of the site. Left out: the item's usual one. Null: at the site, in no location.",
});
const shortText = z.string().trim().max(MAX_SHORT_TEXT).nullable().optional();
const longText = z.string().trim().max(MAX_LONG_TEXT).nullable().optional();

export const workspaceParam = z.object({ workspaceId: z.string() });
export const documentParam = workspaceParam.extend({ documentId: z.string() });
export const lineParam = documentParam.extend({ lineId: z.string() });
export const siteParam = workspaceParam.extend({ siteId: z.string() });
export const reasonParam = workspaceParam.extend({ reasonId: z.string() });
export const ruleParam = workspaceParam.extend({ ruleId: z.string() });

export const listDocumentsQuery = z.object({
  q: z.string().max(200).optional().openapi({
    description: "Text in the number, reference, partner or tracking number.",
  }),
  kind: z.enum(INVENTORY_DOCUMENT_KINDS).optional(),
  status: z
    .enum(["open", ...INVENTORY_DOCUMENT_STATUSES])
    .optional()
    .openapi({
      description:
        'A status, or "open" for drafts, waiting for approval and in transit.',
    }),
  siteId: id.optional().openapi({
    description: "Documents of this site; transfers at either end.",
  }),
  itemId: id.optional(),
  sourceType: z.enum(INVENTORY_SOURCE_TYPES).optional(),
  sourceId: id.optional(),
  waiting: z.enum(["inspection"]).optional().openapi({
    description: "Receipts with a line waiting for an inspection result.",
  }),
  from: day.optional(),
  to: day.optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_LIST_LIMIT)
    .default(DEFAULT_LIST_LIMIT),
});

const lineFields = {
  itemId: id,
  quantity,
  unitId: id.nullable().optional().openapi({
    description: "The unit `quantity` is in; the item's own when left out.",
  }),
  direction: z.enum(["in", "out"]).nullable().optional().openapi({
    description: "Adjustments only: whether stock is added or taken away.",
  }),
  fromBinId: usualBin,
  toBinId: usualBin,
  reasonId: id.nullable().optional(),
  lots: lineLotsField,
  note: longText,
};
const lineBody = z.object(lineFields).openapi("StockDocumentLineInput");

const headFields = {
  purpose: z.enum(DOCUMENT_PURPOSES).nullable().optional(),
  reference: shortText,
  partnerName: shortText,
  shippingMethod: shortText.openapi({ description: "How the goods travel." }),
  incoterm: z.enum(INCOTERMS).nullable().optional().openapi({
    description: "Delivery terms.",
  }),
  carrier: shortText,
  trackingNumber: shortText,
  notes: longText,
};

export const createDocumentBody = z
  .object({
    kind: z
      .enum(["receipt", "shipment", "transfer", "adjustment"])
      .openapi({ description: "Issues are made by work orders only." }),
    siteId: id,
    toSiteId: id.nullable().optional().openapi({
      description: "Transfers: another site the stock goes to.",
    }),
    ...headFields,
    taskId: id.nullable().optional(),
    lines: z.array(lineBody).max(MAX_DOCUMENT_LINES).default([]),
    idempotencyKey,
  })
  .openapi("CreateStockDocumentRequest");

export const updateDocumentBody = z
  .object({
    siteId: id.optional(),
    toSiteId: id.nullable().optional(),
    ...headFields,
  })
  .openapi("UpdateStockDocumentRequest");

export const addLinesBody = z
  .object({ lines: z.array(lineBody).min(1).max(MAX_DOCUMENT_LINES) })
  .openapi("AddStockDocumentLinesRequest");

export const updateLineBody = z
  .object(lineFields)
  .partial()
  .openapi("UpdateStockDocumentLineRequest");

const posting = {
  postingDate: day.optional().openapi({
    description: "The day the movement counts for; today when left out.",
  }),
  acknowledgedWarnings: acknowledgedWarningsField,
  idempotencyKey,
};

export const postDocumentBody = z
  .object(posting)
  .openapi("PostStockDocumentRequest");

export const submitDocumentBody = z
  .object({ acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("SubmitStockDocumentRequest");

export const voidDocumentBody = z
  .object({
    reason: z.string().trim().min(1).max(MAX_LONG_TEXT),
    idempotencyKey,
  })
  .openapi("VoidStockDocumentRequest");

export const correctLineBody = z
  .object({
    quantity: quantity.openapi({
      description: "What the line should have said, in the item's own unit.",
    }),
    lots: z
      .array(z.object({ id, quantity }))
      .max(MAX_LOTS_PER_LINE)
      .optional()
      .openapi({
        description:
          "What each lot of the line should have said, by the id the line gives it; those left out stay. Needed when the line has more than one lot, unless the quantity is 0.",
      }),
    note: z.string().trim().min(1).max(MAX_LONG_TEXT),
    idempotencyKey,
  })
  .openapi("CorrectStockDocumentLineRequest");

export const pickLineBody = z
  .object({
    quantity: quantity.optional().openapi({
      description: "Less than the line asks for leaves the rest open.",
    }),
    fromBinId: id.nullable().optional(),
    toBinId: id.nullable().optional(),
    lots: lineLotsField,
    ...posting,
  })
  .openapi("PickStockDocumentLineRequest");

export const receiveTransferBody = z
  .object({
    lines: z
      .array(
        z.object({
          lineId: id,
          quantity,
          binId: usualBin,
          lots: knownLotsField,
        }),
      )
      .max(MAX_DOCUMENT_LINES)
      .optional()
      .openapi({
        description: "What arrived. Left out: everything still on its way.",
      }),
    ...posting,
  })
  .openapi("ReceiveStockTransferRequest");

export const closeTransitBody = z
  .object({
    outcome: z.enum(["returned", "lost"]),
    reasonId: id.nullable().optional(),
    note: longText,
    idempotencyKey,
  })
  .openapi("CloseStockTransferRequest");

export const putAwayBody = z
  .object({
    lines: z
      .array(
        z.object({
          lineId: id,
          quantity,
          toBinId: id.nullable(),
          lots: knownLotsField,
        }),
      )
      .min(1)
      .max(MAX_DOCUMENT_LINES),
    ...posting,
  })
  .openapi("PutAwayRequest");

export const inspectLineBody = z
  .object({ result: z.enum(["passed", "failed"]), note: longText })
  .openapi("InspectReceiptLineRequest");

export const lineIssueBody = z
  .object({
    projectId: id.optional().openapi({
      description:
        "Where the NCR's task opens. Needed unless an inspection failed the line.",
    }),
  })
  .openapi("OpenReceiptLineIssueRequest");

export const quickMoveBody = z
  .object({
    itemId: id,
    siteId: id,
    fromBinId: id.nullable(),
    toBinId: id.nullable(),
    quantity,
    unitId: id.nullable().optional(),
    lots: lineLotsField,
    comment: longText,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("QuickStockMoveRequest");

export const quickAdjustBody = z
  .object({
    itemId: id,
    siteId: id,
    binId: id.nullable(),
    mode: z.enum(ADJUST_MODES).openapi({
      description:
        '"set" writes the difference to what is on hand at that moment.',
    }),
    quantity,
    unitId: id.nullable().optional(),
    lots: lineLotsField.openapi({
      description:
        'Batch and serial items: the lots added or taken away. "set" sets one lot that exists.',
    }),
    reasonId: id.nullable().optional(),
    note: longText,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("QuickStockAdjustmentRequest");

export const updateSettingsBody = z
  .object({
    defaultNegativeStock: z.enum(NEGATIVE_STOCK_MODES).optional(),
    overShipmentTolerancePct: z.string().max(10).optional().openapi({
      description: "Percent, 0 to 100.",
      example: "5",
    }),
    overShipmentWithinTolerance: z.enum(WITHIN_TOLERANCE_MODES).optional(),
    approvalProjectId: id.nullable().optional(),
  })
  .openapi("UpdateInventorySettingsRequest");

export const updateSiteSettingsBody = z
  .object({
    negativeStock: z.enum(NEGATIVE_STOCK_MODES).nullable().optional(),
    receivingBinId: id.nullable().optional(),
    inspectionBinId: id.nullable().optional(),
    rejectBinId: id.nullable().optional().openapi({
      description:
        "Where goods an inspection lot rejects are moved to; a location marked as not available. Null keeps them in the inspection location.",
    }),
  })
  .openapi("UpdateInventorySiteSettingsRequest");

const name = z.string().trim().min(1).max(100);

export const createReasonBody = z
  .object({ kind: z.enum(INVENTORY_REASON_KINDS), name })
  .openapi("CreateStockReasonRequest");
export const updateReasonBody = z
  .object({
    name: name.optional(),
    active: z.boolean().optional(),
    position: z.number().int().min(0).max(100_000).optional(),
  })
  .openapi("UpdateStockReasonRequest");

const ruleFields = {
  name,
  itemId: id.nullable().optional(),
  categoryId: id.nullable().optional(),
  storageTypes: z.array(z.string().trim().min(1).max(50)).min(1).max(20),
  severity: z.enum(["warn", "block"]),
  active: z.boolean().optional(),
};
export const createRuleBody = z
  .object(ruleFields)
  .openapi("CreateStorageRuleRequest");
export const updateRuleBody = z
  .object(ruleFields)
  .partial()
  .openapi("UpdateStorageRuleRequest");
