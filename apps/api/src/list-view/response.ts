import { responseTimestamp, z } from "../openapi";
import { LIST_KEYS } from "./lists";

export const listViewSchema = z
  .object({
    id: z.string(),
    list: z.enum(LIST_KEYS),
    name: z.string(),
    filters: z.record(z.string(), z.string()),
    hiddenColumns: z.array(z.string()).nullable(),
    shared: z.boolean(),
    mine: z.boolean().openapi({ description: "The caller made it." }),
    canEdit: z.boolean().openapi({
      description: "The caller may rename, change or delete it.",
    }),
    ownerName: z.string().nullable(),
    updatedAt: responseTimestamp,
  })
  .openapi("ListView");

export const listViewsSchema = z
  .object({
    views: z.array(listViewSchema),
    canShare: z.boolean().openapi({
      description: "The caller may share views (workspace:manage_settings).",
    }),
  })
  .openapi("ListViews");

export const bulkUpdateResultSchema = z
  .object({
    updated: z.number().int(),
    failed: z.number().int(),
    results: z.array(
      z.object({
        id: z.string(),
        ok: z.boolean(),
        status: z.number().int().optional(),
        message: z.string().optional().openapi({
          description: "Why the row was not changed.",
        }),
      }),
    ),
  })
  .openapi("BulkUpdateListRowsResult");
