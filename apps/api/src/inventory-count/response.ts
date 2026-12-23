import { INVENTORY_COUNT_STATUSES, ITEM_TRACKINGS } from "../database/schema";
import { lotRefSchema } from "../lot/fields";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { allowedActionsField } from "../utils/posting";

const quantity = z.string().openapi({
  description: "Decimal text in the item's own unit.",
});
const hidden = quantity.nullable().openapi({
  description:
    "Null when not counted yet, or hidden: see expectedVisible on the count.",
});
const named = z.object({ id: z.string(), name: z.string() });
const person = named.nullable();

const itemRef = z
  .object({
    id: z.string(),
    number: z.string(),
    revision: z.string(),
    name: z.string(),
    unit: z.string(),
    decimals: z.number().int(),
    tracking: z.enum(ITEM_TRACKINGS),
  })
  .openapi("StockCountItem");
const binRef = z
  .object({ id: z.string(), code: z.string(), name: z.string() })
  .openapi("StockCountBin");

const progress = z.object({
  lines: z.number().int(),
  counted: z.number().int(),
  found: z.number().int().openapi({
    description: "Lines a counter added: not expected at the freeze.",
  }),
  different: z.number().int().nullable().openapi({
    description: "Lines that differ; null while that is hidden from you.",
  }),
});

const countSummary = {
  id: z.string(),
  number: z.string(),
  name: z.string().nullable(),
  status: z.enum(INVENTORY_COUNT_STATUSES),
  blind: z.boolean(),
  site: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  snapshotAt: nullableResponseTimestamp,
  postedAt: nullableResponseTimestamp,
  createdAt: responseTimestamp,
  createdBy: person,
  progress,
};

export const countListSchema = z
  .object({
    counts: z.array(z.object(countSummary).openapi("StockCountSummary")),
    nextCursor: z.string().nullable(),
  })
  .openapi("StockCountList");

export const countSchema = z
  .object({
    ...countSummary,
    scope: z.object({
      bins: z.array(binRef),
      items: z.array(itemRef),
      categories: z.array(named),
      includeZero: z.boolean(),
    }),
    notes: z.string().nullable(),
    task: z
      .object({
        id: z.string(),
        projectId: z.string(),
        key: z.string(),
        title: z.string(),
      })
      .nullable()
      .openapi({ description: "The linked task, when you can see it." }),
    approval: z
      .object({
        status: z.string(),
        taskId: z.string(),
        projectId: z.string(),
        canSee: z.boolean(),
      })
      .nullable(),
    confirmedBy: person,
    confirmedAt: nullableResponseTimestamp,
    postedBy: person,
    expectedVisible: z.boolean().openapi({
      description:
        "Whether you see what the books expect. In a blind count only people with stock:adjust see it before it is posted.",
    }),
    allowedActions: allowedActionsField,
  })
  .openapi("StockCount");

export const countLineSchema = z
  .object({
    id: z.string(),
    item: itemRef,
    bin: binRef.nullable(),
    lot: lotRefSchema.nullable().openapi({
      description: "Batch and serial items: one line per lot.",
    }),
    found: z.boolean(),
    countedQuantity: quantity.nullable().openapi({
      description: "Null is not counted yet; zero is a real result.",
    }),
    countedBy: person,
    countedAt: nullableResponseTimestamp,
    note: z.string().nullable(),
    systemQuantity: hidden,
    expectedQuantity: hidden,
    difference: hidden,
    onHand: hidden,
  })
  .openapi("StockCountLine");

export const countLineListSchema = z
  .object({
    lines: z.array(countLineSchema),
    nextCursor: z.string().nullable(),
  })
  .openapi("StockCountLineList");

export const countEntrySchema = z
  .object({
    line: countLineSchema,
    added: z.boolean().openapi({
      description: "The item was not on the list for this bin; it is now.",
    }),
  })
  .openapi("StockCountEntry");

export const alreadyCountedSchema = z
  .object({
    code: z.string(),
    message: z.string(),
    countedQuantity: quantity.nullable(),
    countedBy: person,
    countedAt: z.string().nullable(),
  })
  .openapi("StockCountAlreadyCounted");

export const deletedCountSchema = z
  .object({ id: z.string() })
  .openapi("DeletedStockCount");

export const floorBinSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    site: z.object({ id: z.string(), name: z.string() }),
    active: z.boolean(),
    nettable: z.boolean(),
  })
  .openapi("FloorBin");
export const floorItemSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    revision: z.string(),
    name: z.string(),
    unit: z.string(),
    decimals: z.number().int(),
    stocked: z.boolean().openapi({
      description: "False: the item is not kept in stock, so it can't move.",
    }),
    tracking: z.enum(ITEM_TRACKINGS).openapi({
      description: "batch and serial: a move or a count names the lot.",
    }),
  })
  .openapi("FloorItem");

export const floorScanSchema = z
  .object({
    exact: z.boolean().openapi({
      description: "False: nothing has this code; these come close to it.",
    }),
    bins: z.array(floorBinSchema),
    items: z.array(floorItemSchema),
    lots: z
      .array(lotRefSchema.extend({ item: floorItemSchema }))
      .openapi({ description: "Lots and serial numbers, with their item." }),
  })
  .openapi("FloorScan");

const floorQuantity = quantity.nullable().openapi({
  description:
    "Null while a blind count covers this place, or without stock:read.",
});

export const floorBinStockSchema = z
  .object({
    bin: floorBinSchema,
    stock: z.array(
      z.object({
        item: floorItemSchema,
        lot: lotRefSchema.nullable(),
        onHand: floorQuantity,
      }),
    ),
    more: z.boolean(),
  })
  .openapi("FloorBinStock");

export const floorItemStockSchema = z
  .object({
    item: floorItemSchema,
    places: z.array(
      z.object({
        site: z.object({ id: z.string(), name: z.string() }),
        bin: floorBinSchema.nullable(),
        lot: lotRefSchema.nullable(),
        onHand: floorQuantity,
      }),
    ),
    more: z.boolean(),
  })
  .openapi("FloorItemStock");
