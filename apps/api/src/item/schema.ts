import { z } from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting";
import { readAtField } from "../utils/read-at";
import {
  ITEM_KINDS,
  ITEM_REVISION_STATUSES,
  ITEM_SUPERSESSION_MODES,
  ITEM_SUPPLIES,
  ITEM_TRACKINGS,
  MAX_BULK_ITEMS,
  MAX_CATEGORY_NAME,
  MAX_DESCRIPTION,
  MAX_EXTERNAL_REF,
  MAX_EXTERNAL_URL,
  MAX_ITEMS_PER_TASK,
  MAX_LIST_LIMIT,
  MAX_NAME,
  MAX_NOTE,
  MAX_NUMBER,
  MAX_PROPERTIES,
  MAX_PROPERTY_VALUE,
  MAX_REVISION,
  MAX_WEIGHT_KG,
  NUMBER_MODES,
  RELEASE_CONTROLS,
  TASK_ITEM_ROLES,
} from "./types";

const id = z.string().min(1).max(64);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({ description: "A calendar date, YYYY-MM-DD." });

export const workspaceIdParam = z.object({ workspaceId: z.string() });
export const itemIdParam = z.object({ itemId: z.string() });
export const categoryIdParam = z.object({ categoryId: z.string() });
export const taskIdParam = z.object({ taskId: z.string() });

export const kindSchema = z.enum(ITEM_KINDS).openapi({
  description: "part, material, tool, consumable or service.",
});
export const supplySchema = z.enum(ITEM_SUPPLIES).openapi({
  description:
    "How the item is supplied: made in house, bought, or taken from stock.",
});
export const trackingSchema = z.enum(ITEM_TRACKINGS).openapi({
  description:
    "none, quantity, batch or serial. Batch and serial need the Lots app on; services are never tracked.",
});
const quantitySchema = z
  .union([z.string().max(32), z.number().positive()])
  .openapi({ description: "A decimal above zero, as text or a number." });

const properties = z
  .record(z.string().max(60), z.string().max(MAX_PROPERTY_VALUE))
  .refine((value) => Object.keys(value).length <= MAX_PROPERTIES, {
    message: `At most ${MAX_PROPERTIES} properties`,
  })
  .openapi({ description: "Free text properties (key: value). Never costs." });

const editable = {
  name: z.string().max(MAX_NAME * 2),
  description: z.string().max(MAX_DESCRIPTION).nullable(),
  unitId: id,
  supply: supplySchema,
  tracking: trackingSchema,
  categoryId: id.nullable(),
  active: z.boolean(),
  externalRef: z.string().max(MAX_EXTERNAL_REF).nullable(),
  externalUrl: z.string().max(MAX_EXTERNAL_URL).nullable(),
  properties,
};

export const listItemsQuery = z.object({
  q: z.string().max(200).optional(),
  kind: kindSchema.optional(),
  categoryId: id.optional(),
  supply: supplySchema.optional(),
  status: z.enum(ITEM_REVISION_STATUSES).optional(),
  active: z.enum(["active", "inactive", "all"]).optional().openapi({
    description: "active (default), inactive or all.",
  }),
  allRevisions: z.enum(["true", "false"]).optional().openapi({
    description: "true lists every revision, not only the current one.",
  }),
  changeId: id.optional().openapi({
    description:
      "Also lists the unreleased parts and revisions this change request made, which its own drafts may use.",
  }),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
});

const weightKg = z
  .number()
  .positive()
  .max(MAX_WEIGHT_KG)
  .nullable()
  .openapi({ description: "Net weight of one unit, in kg." });

export const createItemBody = z
  .object({
    number: z.string().max(MAX_NUMBER).nullable().optional().openapi({
      description:
        "The part number. Left out, the next number of the item sequence is taken (refused when the workspace types numbers).",
    }),
    revision: z.string().max(MAX_REVISION).optional().openapi({
      description: 'The first revision label; "" or "0" for the initial one.',
    }),
    kind: kindSchema,
    name: editable.name,
    description: editable.description.optional(),
    unitId: id.nullable().optional().openapi({
      description:
        "A unit of the workspace; the category's default, else Each, when left out.",
    }),
    supply: supplySchema.optional(),
    tracking: trackingSchema.optional(),
    categoryId: id.nullable().optional(),
    active: z.boolean().optional(),
    externalRef: editable.externalRef.optional(),
    externalUrl: editable.externalUrl.optional(),
    properties: properties.optional(),
    weightKg: weightKg.optional(),
  })
  .openapi("CreateItemRequest");

export const updateItemBody = z
  .object({
    name: editable.name.optional(),
    description: editable.description.optional(),
    unitId: editable.unitId.optional(),
    supply: editable.supply.optional(),
    tracking: editable.tracking.optional(),
    categoryId: editable.categoryId.optional(),
    active: editable.active.optional(),
    externalRef: editable.externalRef.optional(),
    externalUrl: editable.externalUrl.optional(),
    properties: properties.optional(),
    weightKg: weightKg.optional(),
    thumbnailFileId: id.nullable().optional().openapi({
      description:
        "The record file shown as the item's picture; null clears it.",
    }),
    acknowledgedWarnings: acknowledgedWarningsField,
    readAt: readAtField,
  })
  .openapi("UpdateItemRequest");

export const bulkUpdateItemsBody = z
  .object({
    itemIds: z.array(id).min(1).max(MAX_BULK_ITEMS),
    categoryId: editable.categoryId.optional(),
    supply: editable.supply.optional(),
    tracking: editable.tracking.optional(),
    active: editable.active.optional(),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("BulkUpdateItemsRequest");

export const createRevisionBody = z
  .object({
    revision: z.string().max(MAX_REVISION).nullable().optional().openapi({
      description:
        "The new label; the next one (A, B ... or 2, 3 ...) when left out.",
    }),
  })
  .openapi("CreateItemRevisionRequest");

export const obsoleteItemBody = z
  .object({ acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("ObsoleteItemRequest");

export const useInBomsBody = z
  .object({ acknowledgedWarnings: acknowledgedWarningsField })
  .openapi("UseRevisionInBomsRequest");

export const releaseItemBody = z
  .object({
    acknowledgedWarnings: acknowledgedWarningsField,
    useInBoms: z.boolean().optional().openapi({
      description:
        "Also move the bills of materials that use an older revision of this number to this one, in the same step (as POST /item/{itemId}/use-in-boms, without asking again). Off when left out.",
    }),
  })
  .openapi("ReleaseItemRequest");

const categoryFields = {
  name: z.string().max(MAX_CATEGORY_NAME * 2),
  description: z.string().max(MAX_DESCRIPTION).nullable(),
  defaultKind: kindSchema.nullable(),
  defaultSupply: supplySchema.nullable(),
  defaultTracking: trackingSchema.nullable(),
  defaultUnitId: id.nullable(),
};

export const createCategoryBody = z
  .object({
    name: categoryFields.name,
    description: categoryFields.description.optional(),
    defaultKind: categoryFields.defaultKind.optional(),
    defaultSupply: categoryFields.defaultSupply.optional(),
    defaultTracking: categoryFields.defaultTracking.optional(),
    defaultUnitId: categoryFields.defaultUnitId.optional(),
  })
  .openapi("CreateItemCategoryRequest");

export const updateCategoryBody = z
  .object({
    name: categoryFields.name.optional(),
    description: categoryFields.description.optional(),
    defaultKind: categoryFields.defaultKind.optional(),
    defaultSupply: categoryFields.defaultSupply.optional(),
    defaultTracking: categoryFields.defaultTracking.optional(),
    defaultUnitId: categoryFields.defaultUnitId.optional(),
    archived: z.boolean().optional(),
  })
  .openapi("UpdateItemCategoryRequest");

export const listCategoriesQuery = z.object({
  includeArchived: z.enum(["true", "false"]).optional(),
});

export const updateSettingsBody = z
  .object({
    releaseControl: z.enum(RELEASE_CONTROLS).optional().openapi({
      description:
        "What a method or engineering-field write on a released revision does: off allows it, warn asks to acknowledge, enforce refuses.",
    }),
    numberMode: z.enum(NUMBER_MODES).optional().openapi({
      description:
        "auto takes the next item number unless one is typed; manual needs a typed number.",
    }),
  })
  .openapi("UpdateItemSettingsRequest");

export const setSupersessionBody = z
  .object({
    mode: z.enum(ITEM_SUPERSESSION_MODES).openapi({
      description:
        "consume_first: use up the old item first; prefer_new: switch as soon as effective; stock_only: the old item is only taken from stock; no_stock: discontinued without a successor.",
    }),
    successorItemId: id.nullable().optional(),
    discontinuedOn: day.nullable().optional(),
    effectiveFrom: day.nullable().optional(),
    factor: z
      .union([z.string().max(32), z.number().positive()])
      .optional()
      .openapi({ description: "Successor units per old unit (default 1)." }),
    note: z.string().max(MAX_NOTE).nullable().optional(),
  })
  .openapi("SetItemSupersessionRequest");

export const setTaskItemsBody = z
  .object({
    items: z
      .array(
        z.object({
          itemId: id,
          quantity: quantitySchema.nullable().optional(),
          unitId: id.nullable().optional().openapi({
            description:
              "The quantity's unit; the item's own unit when left out.",
          }),
          role: z.enum(TASK_ITEM_ROLES).optional().openapi({
            description:
              "output (the task makes it), material (default, it uses it) or reference.",
          }),
        }),
      )
      .max(MAX_ITEMS_PER_TASK),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("SetTaskItemsRequest");
