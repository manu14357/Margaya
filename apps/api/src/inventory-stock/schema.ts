import { compareDecimal, isDecimalString } from "@margaya/apps";
import { z } from "../openapi";
import { recordImportBody } from "../record-import";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting";
import {
  BIN_VIEWS,
  DEFAULT_PAGE,
  KANBAN_VIEWS,
  MAX_ADOPT,
  MAX_LEAD_TIME_DAYS,
  MAX_OPTION_IDS,
  MAX_PAGE,
  MAX_STORAGE_TYPE,
  MAX_STORAGE_TYPES,
  MOVEMENT_KINDS,
  OFFERED_KANBAN_ACTIONS,
  STOCK_VIEWS,
} from "./types";

const id = z.string().min(1).max(64);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE);

/** numeric(18, 6): at most twelve digits before the point. */
const quantity = (zero: boolean) =>
  z
    .string()
    .max(20)
    .refine(
      (value) =>
        isDecimalString(value) &&
        /^\d{1,12}(\.\d{1,6})?$/.test(value) &&
        (zero || compareDecimal(value, "0") > 0),
      {
        message: zero
          ? "Enter a number, zero or more"
          : "Enter a number above zero",
      },
    )
    .openapi({
      description: "Decimal text in the item's own unit.",
      example: "12.5",
    });

const ids = z
  .string()
  .max(MAX_OPTION_IDS * 65)
  .transform((value) => [
    ...new Set(
      value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ])
  .refine((value) => value.length <= MAX_OPTION_IDS, {
    message: `At most ${MAX_OPTION_IDS} ids`,
  })
  .openapi({ type: "string", description: "Ids, separated by commas." });

export const workspaceParam = z.object({ workspaceId: z.string() });
export const stockItemParam = workspaceParam.extend({ itemId: z.string() });
export const stockItemSiteParam = stockItemParam.extend({
  siteId: z.string(),
});
export const binParam = workspaceParam.extend({ binId: z.string() });
export const kanbanParam = workspaceParam.extend({ kanbanId: z.string() });

const page = {
  cursor: z.string().max(600).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(DEFAULT_PAGE),
};
const q = z.string().max(200).optional();

// --- pickers ----------------------------------------------------------------

export const itemOptionsQuery = z.object({
  q,
  siteId: id.optional().openapi({ description: "Count stock at this site." }),
  ids: ids.optional().openapi({
    description: "Answer these items, in any state, instead of a search.",
  }),
});
export const binOptionsQuery = z.object({
  q,
  siteId: id.optional(),
  itemId: id.optional().openapi({
    description: "List bins holding this item first, with how much.",
  }),
  ids: ids.optional().openapi({
    description: "Answer these bins, in any state, instead of a search.",
  }),
});

// --- stock ------------------------------------------------------------------

export const listStockQuery = z.object({
  q,
  siteId: id.optional(),
  categoryId: id.optional(),
  view: z.enum(STOCK_VIEWS).default("all").openapi({
    description:
      "all items that can be stocked, in_stock, below (under their minimum) or negative.",
  }),
  ...page,
});

const movementFilters = {
  itemId: id.optional(),
  siteId: id.optional(),
  binId: id.optional().openapi({
    description: "This bin and every place inside it.",
  }),
  lotId: id.optional(),
  kind: z.enum(MOVEMENT_KINDS).optional(),
  from: day.optional().openapi({ description: "First posting date." }),
  to: day.optional().openapi({ description: "Last posting date." }),
};
export const listMovementsQuery = z.object({ ...movementFilters, ...page });
export const exportMovementsQuery = z.object(movementFilters);

export const itemSettingsBody = z
  .object({
    minQuantity: quantity(true).nullable().optional(),
    maxQuantity: quantity(true).nullable().optional(),
    reorderQuantity: quantity(false).nullable().optional().openapi({
      description: "Order this much, or a whole multiple of it, each time.",
    }),
    leadTimeDays: z
      .number()
      .int()
      .min(0)
      .max(MAX_LEAD_TIME_DAYS)
      .nullable()
      .optional(),
    defaultBinId: id.nullable().optional(),
    reorderProjectId: id.nullable().optional().openapi({
      description:
        "Where a task is created when available stock falls below the minimum. Null creates none.",
    }),
    inspectOnReceipt: z.boolean().optional(),
    inspectionChecklistId: id.nullable().optional(),
  })
  .openapi("UpdateStockSettingsRequest");

export const openingImportBody = recordImportBody
  .extend({
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: z.string().min(8).max(200).optional(),
    fileName: z.string().max(200).optional().openapi({
      description: "Kept as the documents' reference.",
    }),
    postingDate: day.optional().openapi({
      description: "The day the stock counts for; today when left out.",
    }),
  })
  .openapi("ImportOpeningStockRequest");

// --- bins -------------------------------------------------------------------

export const listBinsQuery = z.object({
  q,
  siteId: id.optional(),
  parentId: id.optional(),
  view: z.enum(BIN_VIEWS).default("active"),
  ...page,
});
export const adoptableQuery = z.object({ q });
export const binContentsQuery = z.object(page);

const storageTypes = z
  .array(z.string().max(MAX_STORAGE_TYPE * 2))
  .max(MAX_STORAGE_TYPES * 2)
  .openapi({
    description:
      "Free tags a storage rule can ask for, kept in lower case: cold, hazmat, rack.",
  });
const binFields = {
  siteId: id,
  code: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(200),
  parentId: id.nullable(),
  nettable: z.boolean().openapi({
    description:
      "False: stock here is on hand but not available (quarantine, inspection).",
  }),
  storageTypes,
  workCenterId: id.nullable(),
  notes: z.string().max(4_000).nullable(),
};
export const createBinBody = z
  .object({
    ...binFields,
    parentId: binFields.parentId.optional(),
    nettable: binFields.nettable.optional(),
    storageTypes: binFields.storageTypes.optional(),
    workCenterId: binFields.workCenterId.optional(),
    notes: binFields.notes.optional(),
  })
  .openapi("CreateStockLocationRequest");
export const updateBinBody = z
  .object({ ...binFields, active: z.boolean() })
  .partial()
  .openapi("UpdateStockLocationRequest");
export const adoptBody = z
  .object({
    siteId: id,
    registerItemIds: z.array(id).min(1).max(MAX_ADOPT),
  })
  .openapi("AdoptStockLocationsRequest");
export const deleteBinQuery = z.object({
  keepInRegister: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true")
    .openapi({
      type: "string",
      enum: ["true", "false"],
      description:
        "Only stop it holding stock; the location stays in the asset register.",
    }),
});

// --- kanban -----------------------------------------------------------------

export const listKanbanQuery = z.object({
  q,
  siteId: id.optional(),
  itemId: id.optional(),
  view: z.enum(KANBAN_VIEWS).default("active"),
  ...page,
});
const kanbanFields = {
  itemId: id,
  siteId: id,
  binId: id.nullable().openapi({
    description: "Where the goods are used; the card hangs here.",
  }),
  fromBinId: id.nullable().openapi({
    description: "Where a transfer takes the goods from.",
  }),
  quantity: quantity(false).openapi({
    description: "How much one card asks for.",
  }),
  levelQuantity: quantity(false).nullable().openapi({
    description:
      "Below this much in the bin the card asks by itself. Null waits for a scan.",
  }),
  action: z.enum(OFFERED_KANBAN_ACTIONS).openapi({
    description:
      "Create a task, prepare a transfer between two bins, start a draft work order (make, needs work_order:create) or a draft purchase order (purchase, needs purchase_order:create).",
  }),
  supplierId: id.nullable().openapi({
    description:
      "Who a purchase card orders from; needed for the purchase action.",
  }),
  projectId: id.nullable().openapi({
    description:
      "Where the card's tasks go; needed for the task action. A make card's work orders go here too, else to Production's default project.",
  }),
};
export const createKanbanBody = z
  .object({
    ...kanbanFields,
    binId: kanbanFields.binId.optional(),
    fromBinId: kanbanFields.fromBinId.optional(),
    levelQuantity: kanbanFields.levelQuantity.optional(),
    projectId: kanbanFields.projectId.optional(),
    supplierId: kanbanFields.supplierId.optional(),
  })
  .openapi("CreateKanbanCardRequest");
export const updateKanbanBody = z
  .object({ ...kanbanFields, active: z.boolean() })
  .omit({ itemId: true, siteId: true })
  .partial()
  .openapi("UpdateKanbanCardRequest");
export const scanKanbanBody = z
  .object({ idempotencyKey: z.string().min(8).max(200).optional() })
  .openapi("RequestKanbanRefillRequest");
