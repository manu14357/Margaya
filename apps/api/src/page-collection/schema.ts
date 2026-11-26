import { z } from "../openapi";
import { PAGE_COLLECTION_LIMITS as LIMITS } from "./types";

// Request schemas for /api/page-collection.

export const workspaceCollectionsParam = z.object({ workspaceId: z.string() });

export const pageCollectionParam = z.object({ id: z.string() });

const ids = (description: string) =>
  z
    .array(z.string().min(1).max(64))
    .max(LIMITS.ruleValues)
    .optional()
    .openapi({ description });

export const pageCollectionRulesSchema = z
  .object({
    tagIds: ids(
      "Pages carrying these workspace tags (any of them, or all with tagMode all).",
    ),
    tagMode: z.enum(["any", "all"]).optional(),
    createdByIds: ids("Pages owned by these people (shown as Created by)."),
    projectIds: ids("Pages in these projects."),
    updatedWithinDays: z
      .number()
      .int()
      .min(1)
      .max(LIMITS.maxUpdatedWithinDays)
      .optional()
      .openapi({ description: "Pages updated within the last N days." }),
  })
  .strict()
  .openapi("PageCollectionRules", {
    description:
      "Every rule that is set must match; within a list any value matches (tags: all of them with tagMode all). No rules: only the pages added by hand.",
  });

const name = z
  .string()
  .trim()
  .min(1, "Name the collection")
  .max(LIMITS.nameLength, "Keep the name under 80 characters");

const pageIds = (description: string) =>
  z
    .array(z.string().min(1).max(64))
    .max(LIMITS.manualPages)
    .optional()
    .openapi({ description });

export const createPageCollectionBody = z
  .object({
    name,
    rules: pageCollectionRulesSchema.optional(),
    includedPageIds: pageIds("Pages always in the collection."),
    excludedPageIds: pageIds(
      "Pages never in the collection, even when a rule matches.",
    ),
  })
  .strict();

export const updatePageCollectionBody = z
  .object({
    name: name.optional(),
    rules: pageCollectionRulesSchema.optional(),
    includedPageIds: pageIds("Replaces the pages added by hand."),
    excludedPageIds: pageIds("Replaces the pages left out by hand."),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, {
    message: "Provide at least one field to change",
  });
