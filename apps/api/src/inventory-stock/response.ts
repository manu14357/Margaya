import { INVENTORY_ENTRY_TYPES, ITEM_TRACKINGS } from "../database/schema";
import { lotRefSchema } from "../lot/fields";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { recordImportReportSchema } from "../record-import";
import { BIN_USES } from "./bin-use";
import { KANBAN_REFILL_STATES, OFFERED_KANBAN_ACTIONS } from "./types";

// Quantities travel as decimal text, so a large or precise one is never
// rounded on the way. No response here carries a cost or a price.

const nextCursor = z.string().nullable();
const amount = z.string().openapi({ example: "12.5" });
const siteRef = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});
const namedRef = z.object({ id: z.string(), name: z.string() });
const unitRef = z.object({
  id: z.string(),
  code: z.string(),
  decimals: z.number().int(),
});
const itemRef = z.object({
  id: z.string(),
  number: z.string(),
  revision: z.string(),
  name: z.string(),
  unitCode: z.string(),
});
const binRef = z.object({ id: z.string(), code: z.string() });
const taskRef = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  projectId: z.string(),
});

// --- pickers ----------------------------------------------------------------

export const itemOptionsSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        revision: z.string(),
        name: z.string(),
        tracking: z.enum(ITEM_TRACKINGS).openapi({
          description: "batch and serial: every movement names its lots.",
        }),
        unit: unitRef,
        onHand: amount,
        available: amount,
      }),
    ),
  })
  .openapi("StockItemOptions");

export const binOptionsSchema = z
  .object({
    bins: z.array(
      z.object({
        id: z.string(),
        code: z.string(),
        name: z.string(),
        path: z.string().nullable().openapi({
          description: 'The codes above it, "WH / AISLE-1". Null at the top.',
        }),
        siteId: z.string(),
        nettable: z.boolean(),
        active: z.boolean(),
        storageTypes: z.array(z.string()),
        onHand: amount.nullable().openapi({
          description: "How much of `itemId` it holds; null when it never did.",
        }),
      }),
    ),
  })
  .openapi("StockLocationOptions");

// --- stock ------------------------------------------------------------------

export const stockListSchema = z
  .object({
    items: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        revision: z.string(),
        name: z.string(),
        kind: z.string(),
        unit: unitRef,
        category: namedRef.nullable(),
        onHand: amount,
        available: amount,
        expired: amount.openapi({
          description:
            "In lots past their expiry date: not available, shown apart.",
        }),
        minQuantity: amount.nullable().openapi({
          description:
            "The minimum at the chosen site, or of the only site that has one.",
        }),
        belowSites: z.array(siteRef).openapi({
          description: "Sites where available stock is under the minimum.",
        }),
        siteCount: z.number().int().openapi({
          description: "Sites with stock on hand.",
        }),
        negative: z.boolean(),
      }),
    ),
    nextCursor,
  })
  .openapi("StockList");

export const stockSettingsSchema = z
  .object({
    minQuantity: amount.nullable(),
    maxQuantity: amount.nullable(),
    reorderQuantity: amount.nullable(),
    leadTimeDays: z.number().int().nullable(),
    defaultBin: binRef.nullable(),
    reorderProject: namedRef.nullable().openapi({
      description: "Null when none is set or the caller can't see it.",
    }),
    hiddenReorderProject: z.boolean(),
    reorderTask: taskRef.nullable(),
    belowMinimumSince: nullableResponseTimestamp,
    inspectOnReceipt: z.boolean(),
    inspectionChecklist: namedRef.nullable().openapi({
      description: "Null when none is set or the caller can't see it.",
    }),
    hiddenInspectionChecklist: z.boolean(),
  })
  .openapi("StockSettings");

export const itemStockSchema = z
  .object({
    item: itemRef.extend({
      unitDecimals: z.number().int(),
      tracking: z.string(),
      stocked: z.boolean(),
    }),
    onHand: amount,
    available: amount,
    expired: amount.openapi({
      description:
        "In lots past their expiry date: not available, shown apart.",
    }),
    sites: z.array(
      z.object({
        site: siteRef.extend({ archived: z.boolean() }),
        onHand: amount,
        available: amount,
        expired: amount,
        bins: z.array(
          z.object({
            bin: binRef
              .extend({
                name: z.string(),
                path: z.string().nullable(),
                nettable: z.boolean(),
                active: z.boolean(),
              })
              .nullable()
              .openapi({ description: "Null: at the site, in no bin." }),
            onHand: amount,
            available: amount,
            expired: amount,
          }),
        ),
        settings: stockSettingsSchema.nullable(),
      }),
    ),
    moreBins: z.boolean().openapi({
      description: "More bins than are listed; the totals count them all.",
    }),
  })
  .openapi("ItemStock");

export const movementListSchema = z
  .object({
    movements: z.array(
      z.object({
        id: z.string(),
        entryNumber: z.number().int(),
        postingDate: z.string(),
        createdAt: responseTimestamp,
        entryType: z.enum(INVENTORY_ENTRY_TYPES),
        quantity: amount.openapi({
          description: "Signed: in is above zero, out is below.",
        }),
        item: itemRef,
        site: siteRef,
        bin: binRef.nullable(),
        lot: z.object({ id: z.string(), number: z.string() }).nullable(),
        document: z
          .object({ id: z.string(), number: z.string(), kind: z.string() })
          .nullable(),
        count: z.object({ id: z.string(), number: z.string() }).nullable(),
        reason: z.string().nullable(),
        comment: z.string().nullable(),
        user: namedRef.nullable(),
        reversal: z.boolean().openapi({
          description: "It takes back an earlier movement.",
        }),
        reversed: z.boolean().openapi({
          description: "A later movement took it back.",
        }),
      }),
    ),
    nextCursor,
  })
  .openapi("StockMovementList");

const problemValues = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
);
/** The shared import report, with what posting stock adds. */
export const openingImportSchema = recordImportReportSchema
  .extend({
    warnings: z
      .array(
        z.object({
          code: z.string(),
          severity: z.enum(["warn", "block"]),
          message: z.string(),
          values: problemValues.optional(),
          target: z.object({ type: z.string(), id: z.string() }).nullish(),
        }),
      )
      .openapi({
        description:
          "Checks to accept before importing: send their codes as acknowledgedWarnings.",
      }),
    documents: z
      .array(z.object({ id: z.string(), number: z.string() }))
      .openapi({
        description:
          "The posted receipts that hold the stock: one per site, at most 500 lines each.",
      }),
  })
  .openapi("OpeningStockReport");

// --- bins -------------------------------------------------------------------

const binFields = {
  id: z.string(),
  code: z.string(),
  name: z.string(),
  site: siteRef,
  nettable: z.boolean(),
  storageTypes: z.array(z.string()),
  workCenter: namedRef.nullable(),
  active: z.boolean(),
  lastCountedAt: nullableResponseTimestamp,
};
export const binListSchema = z
  .object({
    locations: z.array(
      z.object({
        ...binFields,
        path: z.string().nullable(),
        itemCount: z.number().int().openapi({
          description: "Different items in this very bin.",
        }),
      }),
    ),
    nextCursor,
  })
  .openapi("StockLocationList");

export const binDetailSchema = z
  .object({
    ...binFields,
    notes: z.string().nullable(),
    parentId: z.string().nullable(),
    parents: z.array(
      z.object({ id: z.string(), code: z.string(), name: z.string() }),
    ),
    childCount: z.number().int(),
    nettableLocked: z.boolean().openapi({
      description:
        "A location around it is kept out of available stock, so this one is too.",
    }),
    deleteBlockedBy: z.enum(BIN_USES).nullable().openapi({
      description: "Why it can't be deleted; null when it can.",
    }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("StockLocation");

export const binContentsSchema = z
  .object({
    stock: z.array(
      z.object({
        item: itemRef,
        bin: binRef.extend({ nettable: z.boolean() }),
        lot: lotRefSchema.nullable().openapi({
          description: "Batch and serial items: one row per lot.",
        }),
        onHand: amount,
      }),
    ),
    nextCursor,
  })
  .openapi("StockLocationContents");

export const adoptableSchema = z
  .object({
    locations: z.array(
      z.object({
        id: z.string(),
        code: z.string(),
        name: z.string(),
        path: z.string().nullable(),
      }),
    ),
    truncated: z.boolean(),
  })
  .openapi("AdoptableLocations");
export const adoptedSchema = z
  .object({ added: z.number().int() })
  .openapi("AdoptedLocations");
export const deletedSchema = z
  .object({ id: z.string() })
  .openapi("DeletedStockRecord");

// --- kanban -----------------------------------------------------------------

const refill = z.object({
  type: z.enum(["task", "transfer", "work_order", "purchase_order"]),
  id: z.string(),
  label: z.string(),
  projectId: z.string().nullable(),
  state: z.enum(KANBAN_REFILL_STATES),
});
export const kanbanCardSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    item: itemRef,
    site: siteRef,
    bin: binRef.nullable(),
    fromBin: binRef.nullable(),
    quantity: amount,
    levelQuantity: amount.nullable(),
    action: z.enum(OFFERED_KANBAN_ACTIONS),
    supplier: namedRef.nullable().openapi({
      description: "Who a purchase card orders from.",
    }),
    project: namedRef.nullable(),
    hiddenProject: z.boolean(),
    active: z.boolean(),
    openRefill: refill.nullable().openapi({
      description: "The refill still under way; a scan answers with it.",
    }),
    lastScannedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
  })
  .openapi("KanbanCard");
export const kanbanListSchema = z
  .object({ cards: z.array(kanbanCardSchema), nextCursor })
  .openapi("KanbanCardList");
export const kanbanScanSchema = z
  .object({
    created: z.boolean().openapi({
      description: "False: the card's refill was already under way.",
    }),
    refill,
  })
  .openapi("KanbanScanResult");
