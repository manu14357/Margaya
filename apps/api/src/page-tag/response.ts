import { responseTimestamp, z } from "../openapi";
import { PAGE_TAG_COLORS } from "./types";

export const pageTagSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    name: z.string(),
    color: z.enum(PAGE_TAG_COLORS),
    createdById: z.string().nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("PageTag", { description: "A workspace-wide page tag." });

export const pageTagListSchema = z.array(pageTagSchema);

export const deletedPageTagSchema = z
  .object({ id: z.string() })
  .openapi("DeletedPageTag");

export const pageTagIdsSchema = z
  .object({
    pageId: z.string(),
    tagIds: z.array(z.string()),
  })
  .openapi("PageTagIds", { description: "The page's tags after the change." });
