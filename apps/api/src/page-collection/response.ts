import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { PAGE_ACCESS, PAGE_LOGO_KINDS } from "../page/types";
import { pageCollectionRulesSchema } from "./schema";

export const pageCollectionSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    ownerId: z.string(),
    name: z.string(),
    rules: pageCollectionRulesSchema,
    includedPageIds: z.array(z.string()),
    excludedPageIds: z.array(z.string()),
    position: z.number().int(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("PageCollection", {
    description:
      "A personal saved page list: pages matching its rules plus the ones added by hand, minus the ones left out.",
  });

export const pageCollectionListSchema = z.array(pageCollectionSchema);

export const deletedPageCollectionSchema = z
  .object({ id: z.string() })
  .openapi("DeletedPageCollection");

export const pageCollectionPageSchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    projectName: z.string(),
    title: z.string(),
    logoKind: z.enum(PAGE_LOGO_KINDS).nullable(),
    logoValue: z.string().nullable(),
    access: z.enum(PAGE_ACCESS),
    ownerId: z.string().nullable(),
    tagIds: z.array(z.string()),
    journalDate: z.string().nullable(),
    archivedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
    manual: z.boolean().openapi({
      description: "Added by hand (it may match the rules too).",
    }),
  })
  .openapi("PageCollectionPage");

export const pageCollectionPagesSchema = z
  .object({
    collection: pageCollectionSchema,
    pages: z.array(pageCollectionPageSchema).openapi({
      description:
        "Up to 200 pages the caller can see, most recently updated first. Archived pages, trashed ones and pages in projects with Pages off are left out.",
    }),
  })
  .openapi("PageCollectionPages");
