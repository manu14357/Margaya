import { isDecimalString } from "@margaya/apps";
import { INVENTORY_COUNT_STATUSES } from "../database/schema";
import { MAX_LOT_NUMBER } from "../lot/rules";
import { z } from "../openapi";
import { recordImportBody } from "../record-import";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting";
import {
  COUNT_VIEWS,
  DEFAULT_PAGE,
  MAX_COUNT_LINES,
  MAX_PAGE,
  MAX_SCOPE_IDS,
} from "./types";

const id = z.string().min(1).max(64);

/** Zero or more, as decimal text. Zero is a real result: "none here". */
const countedQuantity = z
  .string()
  .max(20)
  .refine((value) => isDecimalString(value) && !value.startsWith("-"), {
    message: "Enter a number, zero or more",
  })
  .openapi({
    description: "Decimal text in the item's own unit, zero or more.",
    example: "12.5",
  });

const idempotencyKey = z.string().min(8).max(200).optional().openapi({
  description:
    "A key of your own per submission: sending the same one again returns the first result and writes nothing.",
});

export const workspaceParam = z.object({ workspaceId: z.string() });
export const countParam = workspaceParam.extend({ countId: z.string() });
export const countLineParam = countParam.extend({ lineId: z.string() });
export const floorBinParam = workspaceParam.extend({ binId: z.string() });
export const floorItemParam = workspaceParam.extend({ itemId: z.string() });

const scopeSchema = z.object({
  binIds: z.array(id).max(MAX_SCOPE_IDS).optional().openapi({
    description:
      "Count these bins and everything below them; empty counts the whole site.",
  }),
  itemIds: z.array(id).max(MAX_SCOPE_IDS).optional().openapi({
    description: "Count only these items.",
  }),
  categoryIds: z.array(id).max(MAX_SCOPE_IDS).optional().openapi({
    description: "Count only items of these categories.",
  }),
  includeZero: z.boolean().optional().openapi({
    description: "Also list places that held the item before and are empty.",
  }),
});

const name = z.string().trim().max(200).nullable();
const notes = z.string().trim().max(4_000).nullable();

export const createCountBody = z
  .object({
    name: name.optional(),
    siteId: id,
    scope: scopeSchema.optional(),
    blind: z.boolean().optional().openapi({
      description:
        "Hide the expected quantity from people who count. On unless you turn it off.",
    }),
    notes: notes.optional(),
    taskId: id.nullable().optional(),
  })
  .openapi("CreateStockCountRequest");

export const updateCountBody = z
  .object({
    name: name.optional(),
    notes: notes.optional(),
    taskId: id.nullable().optional(),
    siteId: id.optional(),
    scope: scopeSchema.optional(),
    blind: z.boolean().optional(),
  })
  .openapi("UpdateStockCountRequest");

const page = {
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(DEFAULT_PAGE),
};

export const listCountsQuery = z.object({
  q: z.string().max(200).optional(),
  status: z
    .enum(["open", ...INVENTORY_COUNT_STATUSES])
    .optional()
    .openapi({
      description: 'A status, or "open" for draft to waiting for approval.',
    }),
  siteId: id.optional(),
  ...page,
});

export const listLinesQuery = z.object({
  q: z.string().max(200).optional().openapi({
    description: "Text in the item number, item name or bin code.",
  }),
  binId: z.string().max(64).optional().openapi({
    description: 'One bin; "none" for stock in no bin.',
  }),
  view: z.enum(COUNT_VIEWS).default("all").openapi({
    description:
      '"different" needs the right to see the expected quantity (403 otherwise).',
  }),
  ...page,
});

export const countEntryBody = z
  .object({
    itemId: id,
    binId: id.nullable(),
    lot: z
      .object({
        lotId: id.nullish(),
        lotNumber: z.string().trim().max(MAX_LOT_NUMBER).nullish(),
        newLot: z.boolean().optional().openapi({
          description:
            "The number is not in the books; add it. Without this an unknown number answers 409 LOT_UNKNOWN.",
        }),
        expiresOn: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
          .refine(isInputDay, INPUT_DAY_MESSAGE)
          .nullish()
          .openapi({ description: "On the label of a new lot." }),
      })
      .optional()
      .openapi({ description: "Batch and serial items: which lot." }),
    quantity: countedQuantity,
    mode: z.enum(["first", "add", "replace"]).default("first").openapi({
      description:
        "first: refuse when the line has a result already (409 ALREADY_COUNTED). add: add to it. replace: put this in its place.",
    }),
    note: z.string().trim().max(500).nullable().optional(),
    idempotencyKey,
  })
  .openapi("StockCountEntryRequest");

export const updateLineBody = z
  .object({
    quantity: countedQuantity.nullable().optional().openapi({
      description: "The result; null clears it, so the line is not counted.",
    }),
    previous: countedQuantity.nullable().optional().openapi({
      description:
        "The result you saw. When it changed since, the answer is 409 ALREADY_COUNTED and nothing is written.",
    }),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .openapi("UpdateStockCountLineRequest");

export const confirmCountBody = z
  .object({ acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("ConfirmStockCountRequest");

export const reopenCountBody = z
  .object({
    recountLineIds: z.array(id).max(MAX_COUNT_LINES).optional().openapi({
      description: "Clear the results of these lines, to count them again.",
    }),
  })
  .openapi("ReopenStockCountRequest");

export const postCountBody = z
  .object({
    postingDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
      .refine(isInputDay, INPUT_DAY_MESSAGE)
      .optional()
      .openapi({
        description:
          "The day the corrections count for, YYYY-MM-DD; today when left out.",
      }),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("PostStockCountRequest");

export const importCountBody = recordImportBody
  .extend({
    countedAt: z.string().datetime({ offset: true }).optional().openapi({
      description:
        "When the shelves were counted, between the start of the count and now; now when left out. Stock that moved after it is left alone.",
    }),
  })
  .openapi("ImportStockCountRequest");

export const floorScanQuery = z.object({
  code: z.string().min(1).max(512).openapi({
    description:
      "A scanned or typed code: a bin code, an item number, a lot or serial number, or the link on a label.",
  }),
});
