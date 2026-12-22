import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import {
  ITEM_KINDS,
  ITEM_REVISION_STATUSES,
  ITEM_SUPERSESSION_MODES,
  ITEM_SUPPLIES,
  ITEM_TRACKINGS,
  NUMBER_MODES,
  RELEASE_CONTROLS,
  TASK_ITEM_ROLES,
} from "./types";

// Responses of the Items app. No cost or price appears in any of them (D4).

const kind = z.enum(ITEM_KINDS);
const supply = z.enum(ITEM_SUPPLIES);
const tracking = z.enum(ITEM_TRACKINGS);
const revisionStatus = z.enum(ITEM_REVISION_STATUSES);

const unitRef = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});
const userRef = z.object({ id: z.string(), name: z.string() }).nullable();

export const itemSummarySchema = z
  .object({
    id: z.string(),
    number: z.string(),
    revision: z
      .string()
      .openapi({ description: '"" is the initial revision.' }),
    isCurrentRevision: z.boolean(),
    kind,
    name: z.string(),
    supply,
    tracking,
    active: z.boolean(),
    revisionStatus,
    thumbnailFileId: z.string().nullable(),
    picture: z
      .object({
        fileId: z.string(),
        source: z.enum(["thumbnail", "model"]),
      })
      .nullable()
      .openapi({
        description:
          "The picture to show: the chosen thumbnail (the record file itself), or without one the picture the server drew of the item's newest 3D model (the file's /poster). Null when there is none the caller may open.",
      }),
    fromChange: z
      .boolean()
      .openapi({ description: "Created by a change request." }),
    superseded: z.boolean(),
    unit: unitRef,
    category: z.object({ id: z.string(), name: z.string() }).nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("ItemSummary");

export const itemListSchema = z
  .object({
    items: z.array(itemSummarySchema),
    nextCursor: z.string().nullable(),
  })
  .openapi("ItemList");

export const itemRevisionSchema = z
  .object({
    id: z.string(),
    revision: z.string(),
    revisionStatus,
    isCurrentRevision: z.boolean(),
    active: z.boolean(),
    fromChange: z.boolean(),
    createdAt: responseTimestamp,
    releasedAt: nullableResponseTimestamp,
  })
  .openapi("ItemRevision");

export const itemDetailSchema = itemSummarySchema
  .extend({
    description: z.string().nullable(),
    externalRef: z.string().nullable(),
    externalUrl: z.string().nullable(),
    properties: z.record(z.string(), z.string()),
    weightKg: z.number().nullable().openapi({
      description: "Net weight of one unit, in kg.",
    }),
    createdByChangeId: z.string().nullable(),
    createdBy: userRef,
    releasedAt: nullableResponseTimestamp,
    releasedBy: userRef,
    revisions: z.array(itemRevisionSchema),
    taskCount: z.number().int(),
    outdatedBomLines: z.number().int().openapi({
      description:
        "On the current, released revision: BOM lines that still use another revision of this number and that use-in-boms would move here. On a draft or obsolete revision: the lines that releasing it with useInBoms would move. 0 otherwise.",
    }),
    releaseControl: z.enum(RELEASE_CONTROLS),
    engineeringLocked: z.boolean().openapi({
      description:
        "Unit, supply and tracking are refused on this revision (released or obsolete, with release control enforce).",
    }),
    allowedActions: z.array(
      z.enum(["release", "obsolete", "new_revision", "delete"]),
    ),
  })
  .openapi("ItemDetail");

export const itemRevisionListSchema = z
  .object({ revisions: z.array(itemRevisionSchema) })
  .openapi("ItemRevisionList");

export const createdRevisionSchema = z
  .object({
    item: itemDetailSchema,
    methodId: z
      .string()
      .nullable()
      .openapi({ description: "The draft method copied onto the revision." }),
  })
  .openapi("CreatedItemRevision");

export const bulkUpdateResultSchema = z
  .object({ updated: z.number().int() })
  .openapi("BulkUpdateItemsResult");

export const useInBomsResultSchema = z
  .object({
    updatedLines: z.number().int(),
    updatedItems: z.number().int(),
    skippedLines: z.number().int().openapi({
      description:
        "Lines left alone: drafts of change requests, released items under enforced release control, and lines counted in another unit.",
    }),
  })
  .openapi("UseRevisionInBomsResult");

export const deletedItemSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedItem");

export const itemCategorySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    defaultKind: kind.nullable(),
    defaultSupply: supply.nullable(),
    defaultTracking: tracking.nullable(),
    defaultUnitId: z.string().nullable(),
    archived: z.boolean(),
    itemCount: z.number().int(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("ItemCategory");

export const itemCategoryListSchema = z
  .object({ categories: z.array(itemCategorySchema) })
  .openapi("ItemCategoryList");

export const deletedCategorySchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedItemCategory");

export const itemSettingsSchema = z
  .object({
    releaseControl: z.enum(RELEASE_CONTROLS),
    numberMode: z.enum(NUMBER_MODES),
    updatedAt: nullableResponseTimestamp,
  })
  .openapi("ItemSettings");

export const supersessionSchema = z
  .object({
    supersession: z
      .object({
        id: z.string(),
        predecessorItemId: z.string(),
        mode: z.enum(ITEM_SUPERSESSION_MODES),
        discontinuedOn: z.string().nullable(),
        effectiveFrom: z.string().nullable(),
        factor: z.string(),
        note: z.string().nullable(),
        successor: z
          .object({
            id: z.string(),
            number: z.string(),
            kind,
            revision: z.string(),
            name: z.string(),
          })
          .nullable(),
      })
      .nullable(),
    supersedes: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        revision: z.string(),
        name: z.string(),
        mode: z.enum(ITEM_SUPERSESSION_MODES),
      }),
    ),
  })
  .openapi("ItemSupersession");

export const taskItemsSchema = z
  .object({
    items: z.array(
      z.object({
        item: z.object({
          id: z.string(),
          number: z.string(),
          revision: z.string(),
          name: z.string(),
          kind,
          revisionStatus,
          active: z.boolean(),
        }),
        quantity: z.string().nullable(),
        unit: z.object({ id: z.string(), code: z.string() }),
        role: z.enum(TASK_ITEM_ROLES),
      }),
    ),
  })
  .openapi("TaskItems");

export const itemTasksSchema = z
  .object({
    tasks: z.array(
      z.object({
        task: z.object({ id: z.string(), title: z.string(), key: z.string() }),
        project: z.object({ id: z.string(), name: z.string() }),
        quantity: z.string().nullable(),
        role: z.enum(TASK_ITEM_ROLES),
      }),
    ),
  })
  .openapi("ItemTasks");
