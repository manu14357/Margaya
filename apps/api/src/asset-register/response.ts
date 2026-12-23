import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { importProblemFields } from "../record-import/problems";
import { itemKindSchema, itemPropertySchema, itemStatusSchema } from "./schema";

export const assetSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    kind: itemKindSchema,
    name: z.string(),
    code: z.string(),
    parentId: z.string().nullable(),
    status: itemStatusSchema,
    properties: z.array(itemPropertySchema),
    notes: z.string().nullable(),
    externalRef: z.string().nullable(),
    externalUrl: z.string().nullable(),
    projectIds: z.array(z.string()).openapi({
      description:
        "Projects whose tasks may link to it, without those the caller cannot see; empty means every one.",
    }),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("Asset");

export const assetListItemSchema = assetSchema
  .extend({
    openTaskCount: z.number().openapi({
      description: "Open linked tasks in projects the caller can see.",
    }),
  })
  .openapi("AssetListItem");

export const assetListSchema = z
  .object({
    items: z.array(assetListItemSchema),
    truncated: z.boolean().openapi({
      description: "More items match than the limit; narrow the search.",
    }),
  })
  .openapi("AssetList");

const assetRefSchema = z
  .object({
    id: z.string(),
    kind: itemKindSchema,
    name: z.string(),
    code: z.string(),
  })
  .openapi("AssetRef");

export const linkedAssetSchema = assetRefSchema
  .extend({
    status: itemStatusSchema,
    parentId: z.string().nullable(),
  })
  .openapi("LinkedAsset");

export const assetDetailSchema = assetSchema
  .extend({
    path: z.array(assetRefSchema).openapi({
      description: "The locations holding it, from the top down.",
    }),
    children: z.array(assetRefSchema.extend({ status: itemStatusSchema })),
  })
  .openapi("AssetDetail");

export const assetHistorySchema = z
  .object({
    tasks: z.array(
      z.object({
        id: z.string(),
        key: z.string(),
        title: z.string(),
        projectId: z.string(),
        projectName: z.string(),
        status: z.string(),
        columnName: z.string().nullable(),
        priority: z.string().nullable(),
        dueDate: nullableResponseTimestamp,
        completedAt: nullableResponseTimestamp,
        createdAt: responseTimestamp,
        archived: z.boolean(),
        state: z.enum(["open", "done"]),
      }),
    ),
    inspections: z.array(
      z.object({
        id: z.string(),
        taskId: z.string(),
        taskKey: z.string(),
        taskTitle: z.string(),
        projectId: z.string(),
        checklistName: z.string(),
        status: z.string(),
        outcome: z.string().nullable(),
        score: z.number().nullable(),
        failedCount: z.number(),
        completedAt: nullableResponseTimestamp,
        createdAt: responseTimestamp,
      }),
    ),
    requests: z.array(
      z.object({
        id: z.string(),
        taskId: z.string(),
        projectId: z.string(),
        title: z.string(),
        status: z.string(),
        source: z.string(),
        createdAt: responseTimestamp,
      }),
    ),
    openTaskCount: z.number(),
  })
  .openapi("AssetHistory", {
    description:
      "Linked tasks (open first), the inspections run on them and the intake requests linked to the item, newest first, at most 200 of each, from projects the caller can see. Requests need intake:read.",
  });

export const taskAssetsSchema = z
  .object({ items: z.array(linkedAssetSchema) })
  .openapi("TaskAssets");

export const importResultSchema = z
  .object({
    rows: z.number(),
    created: z.number(),
    updated: z.number(),
    problems: z.array(
      z.object({ ...importProblemFields, column: z.string().nullable() }),
    ),
    problemCount: z.number(),
    applied: z.boolean().openapi({
      description:
        "Whether anything was written: false for a dry run or while any row has a problem.",
    }),
  })
  .openapi("AssetImportResult");

export const reportLinksSchema = z
  .object({
    formEnabled: z.boolean().openapi({
      description:
        "Whether the request form is on; the links only open while it is.",
    }),
    links: z.array(
      z.object({
        assetId: z.string(),
        presetId: z.string(),
        path: z.string().openapi({
          description: "The prefilled form's path on the web app.",
        }),
      }),
    ),
  })
  .openapi("AssetReportLinks");
