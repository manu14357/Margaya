import {
  INVENTORY_DOCUMENT_KINDS,
  INVENTORY_DOCUMENT_STATUSES,
  INVENTORY_ENTRY_TYPES,
  INVENTORY_LINE_INSPECTIONS,
  INVENTORY_REASON_KINDS,
  INVENTORY_SOURCE_TYPES,
  NEGATIVE_STOCK_MODES,
  WITHIN_TOLERANCE_MODES,
} from "../database/schema";
import { lotPropertyValues, lotRefSchema } from "../lot/fields";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { allowedActionsField } from "../utils/posting";

const quantity = z.string().openapi({
  description: "Decimal text in the item's own unit.",
});
const person = z.object({ id: z.string(), name: z.string() }).nullable();
const site = z
  .object({ id: z.string(), code: z.string(), name: z.string() })
  .openapi("StockSite");
const bin = z
  .object({ id: z.string(), code: z.string(), name: z.string() })
  .openapi("StockBinRef");
const task = z
  .object({
    id: z.string(),
    projectId: z.string(),
    key: z.string(),
    title: z.string(),
  })
  .nullable();

const head = {
  id: z.string(),
  number: z.string(),
  kind: z.enum(INVENTORY_DOCUMENT_KINDS),
  status: z.enum(INVENTORY_DOCUMENT_STATUSES),
  site: site.nullable(),
  toSite: site.nullable().openapi({
    description: "Set on a transfer to another site.",
  }),
  purpose: z.string().nullable(),
  partnerName: z.string().nullable(),
  reference: z.string().nullable(),
  source: z
    .object({
      type: z.enum(INVENTORY_SOURCE_TYPES),
      id: z.string(),
      number: z.string().nullable(),
    })
    .nullable()
    .openapi({
      description:
        "The order this document belongs to. Null when you may not read it.",
    }),
  postingDate: z.string().nullable(),
  createdAt: responseTimestamp,
  createdBy: person,
};

export const documentListSchema = z
  .object({
    documents: z.array(
      z
        .object({
          ...head,
          lines: z.number().int(),
          waiting: z.number().int().openapi({
            description: "Lines waiting for an inspection result.",
          }),
          firstItem: z.string().nullable(),
        })
        .openapi("StockDocumentSummary"),
    ),
    nextCursor: z.string().nullable(),
  })
  .openapi("StockDocumentList");

const line = z
  .object({
    id: z.string(),
    item: z
      .object({
        id: z.string(),
        number: z.string(),
        revision: z.string(),
        name: z.string(),
        tracking: z.string(),
        unitId: z.string(),
        unit: z.string(),
        decimals: z.number().int(),
      })
      .nullable(),
    description: z.string().nullable(),
    quantity,
    correctedQuantity: quantity.nullable().openapi({
      description: "What counts after a correction; null when never corrected.",
    }),
    entered: z
      .object({ quantity: z.string(), unitId: z.string(), unit: z.string() })
      .nullable()
      .openapi({ description: "What was typed, when in another unit." }),
    direction: z.enum(["in", "out"]).nullable(),
    fromBin: bin.nullable(),
    toBin: bin.nullable(),
    onHand: quantity.nullable().openapi({
      description: "What the place it leaves holds now.",
    }),
    reason: z
      .object({
        id: z.string(),
        name: z.string(),
        kind: z.enum(INVENTORY_REASON_KINDS),
      })
      .nullable(),
    note: z.string().nullable(),
    moved: z.boolean().openapi({
      description: "Its stock has moved, and was not taken back.",
    }),
    pickState: z
      .enum(["to_pick", "picked", "short", "no_stock"])
      .nullable()
      .openapi({
        description:
          "Picking lists only: picked once its stock moved; short or no_stock as the picker marked it.",
      }),
    arrived: quantity.nullable().openapi({
      description: "Transfers between sites: what arrived so far.",
    }),
    inTransit: quantity.nullable(),
    lots: z
      .array(
        z
          .object({
            id: z.string(),
            lot: lotRefSchema.nullable().openapi({
              description: "Null until a receipt with a new number posts.",
            }),
            number: z.string(),
            quantity,
            correctedQuantity: quantity.nullable(),
            onHand: quantity.nullable().openapi({
              description:
                "What the place the line leaves holds of it now. Null on a shared device.",
            }),
            inTransit: quantity.nullable(),
            leftToPutAway: quantity.nullable(),
            expiresOn: z.string().nullable().openapi({
              description: "As typed on the line.",
            }),
            manufacturedOn: z.string().nullable(),
            supplierLot: z.string().nullable(),
            properties: lotPropertyValues,
            overrideReason: z.string().nullable(),
          })
          .openapi("StockDocumentLineLot"),
      )
      .openapi({ description: "Batch and serial items: which lots." }),
    canUndo: z.boolean(),
    inspection: z
      .object({
        state: z.enum(INVENTORY_LINE_INSPECTIONS),
        needsChecklist: z.boolean().openapi({
          description: "Only an inspection with the item's checklist decides.",
        }),
        putAway: quantity,
        leftToPutAway: quantity,
        run: z
          .object({
            id: z.string().nullable(),
            status: z.string(),
            outcome: z.string().nullable(),
            taskId: z.string().nullable(),
            projectId: z.string().nullable(),
          })
          .nullable(),
        issue: z
          .object({ id: z.string().nullable(), number: z.string().nullable() })
          .nullable(),
      })
      .nullable()
      .openapi({ description: "Set on receipt lines inspected on arrival." }),
  })
  .openapi("StockDocumentLine");

const movement = z
  .object({
    id: z.string(),
    postingDate: z.string(),
    createdAt: responseTimestamp,
    entryType: z.enum(INVENTORY_ENTRY_TYPES),
    quantity: z.string().openapi({
      description: "Signed, in the item's own unit.",
    }),
    reversal: z.boolean(),
    comment: z.string().nullable(),
    item: z.object({
      id: z.string(),
      number: z.string(),
      revision: z.string(),
      name: z.string(),
    }),
    unit: z.string(),
    site,
    bin: bin.nullable(),
    lot: z.object({ id: z.string(), number: z.string() }).nullable(),
    createdBy: person,
  })
  .openapi("StockDocumentMovement");

export const documentSchema = z
  .object({
    ...head,
    shippingMethod: z.string().nullable(),
    incoterm: z.string().nullable().openapi({
      description: "Delivery terms, a standard code such as FCA.",
    }),
    carrier: z.string().nullable(),
    trackingNumber: z.string().nullable(),
    notes: z.string().nullable(),
    stockPosted: z.boolean(),
    shippedAt: nullableResponseTimestamp,
    shippedBy: person,
    postedAt: nullableResponseTimestamp,
    postedBy: person,
    voidedAt: nullableResponseTimestamp,
    voidedBy: person,
    voidReason: z.string().nullable(),
    linkedDocument: z
      .object({ id: z.string(), number: z.string(), kind: z.string() })
      .nullable()
      .openapi({
        description:
          "A drop shipment's other half (the receipt or the shipment), booked and voided together with this one.",
      }),
    task: task.openapi({
      description: "The linked task, when you can see it.",
    }),
    needsApproval: z.boolean().openapi({
      description: "An approval policy covers this adjustment.",
    }),
    approval: z.object({ status: z.string(), task }).nullable(),
    qualityOn: z.boolean(),
    picking: z
      .object({
        assignee: person,
        workOrder: z.object({ id: z.string(), number: z.string() }).nullable(),
        toPick: z.number().int(),
        picked: z.number().int(),
        short: z.number().int(),
        noStock: z.number().int(),
      })
      .nullable()
      .openapi({
        description:
          "Set on a picking list (purpose picking): who picks it, its work order and how far it is.",
      }),
    lines: z.array(line),
    movements: z.array(movement),
    moreMovements: z.boolean(),
    allowedActions: allowedActionsField,
  })
  .openapi("StockDocument");

export const documentRefSchema = z
  .object({ id: z.string(), number: z.string() })
  .openapi("StockDocumentRef");

export const quickAdjustmentSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status: z.enum(["posted", "in_approval"]).openapi({
      description: "in_approval: a policy asks for approval before it posts.",
    }),
  })
  .openapi("QuickStockAdjustment");

export const lineIssueSchema = z
  .object({ issueId: z.string() })
  .openapi("ReceiptLineIssue");

export const settingsSchema = z
  .object({
    defaultNegativeStock: z.enum(NEGATIVE_STOCK_MODES),
    overShipmentTolerancePct: z.string(),
    overShipmentWithinTolerance: z.enum(WITHIN_TOLERANCE_MODES),
    approvalProjectId: z.string().nullable(),
    adjustmentsNeedApproval: z.boolean().openapi({
      description: "An approval policy covers stock adjustments.",
    }),
  })
  .openapi("InventorySettings");

export const siteSettingsSchema = z
  .object({
    sites: z.array(
      z
        .object({
          id: z.string(),
          code: z.string(),
          name: z.string(),
          negativeStock: z.enum(NEGATIVE_STOCK_MODES).nullable().openapi({
            description: "Null: the workspace's setting applies.",
          }),
          receivingBin: bin.nullable(),
          inspectionBin: bin.nullable(),
          rejectBin: bin.nullable(),
        })
        .openapi("InventorySiteSettings"),
    ),
  })
  .openapi("InventorySiteSettingsList");

export const reasonListSchema = z
  .object({
    reasons: z.array(
      z
        .object({
          id: z.string(),
          kind: z.enum(INVENTORY_REASON_KINDS),
          name: z.string(),
          active: z.boolean(),
          position: z.number().int(),
        })
        .openapi("StockReason"),
    ),
  })
  .openapi("StockReasonList");

export const ruleListSchema = z
  .object({
    rules: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          storageTypes: z.array(z.string()),
          severity: z.enum(["warn", "block"]),
          active: z.boolean(),
          item: z
            .object({ id: z.string(), label: z.string(), name: z.string() })
            .nullable(),
          category: z.object({ id: z.string(), name: z.string() }).nullable(),
        })
        .openapi("StorageRule"),
    ),
    storageTypes: z.array(z.string()).openapi({
      description: "The types your locations carry today.",
    }),
  })
  .openapi("StorageRuleList");
