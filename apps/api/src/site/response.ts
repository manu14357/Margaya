import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const siteSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    code: z.string(),
    name: z.string(),
    timezone: z.string().nullable(),
    registerItemId: z.string().nullable(),
    archivedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("Site");

export const siteListSchema = z.array(siteSchema).openapi("SiteList");

export const deletedSiteSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedSite");
