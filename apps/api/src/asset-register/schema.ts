import { z } from "../openapi";
import { MAX_REPORT_LINKS } from "./report-links";
import { MAX_LIST_LIMIT } from "./service";
import {
  MAX_ASSETS_PER_TASK,
  MAX_EXTERNAL_REF,
  MAX_EXTERNAL_URL,
  MAX_ITEM_CODE,
  MAX_ITEM_NAME,
  MAX_ITEM_NOTES,
  MAX_ITEM_PROJECTS,
  MAX_PROPERTIES,
  MAX_PROPERTY_KEY,
  MAX_PROPERTY_VALUE,
  REGISTER_ITEM_KINDS,
  REGISTER_ITEM_STATUSES,
} from "./types";

export const itemKindSchema = z.enum(REGISTER_ITEM_KINDS).openapi({
  description:
    "asset: a machine, vehicle, tool or other thing. location: a site, area, line, zone or other place that can hold items.",
});
export const itemStatusSchema = z.enum(REGISTER_ITEM_STATUSES);

export const itemPropertySchema = z
  .object({
    key: z.string().max(MAX_PROPERTY_KEY),
    value: z.string().max(MAX_PROPERTY_VALUE),
  })
  .openapi("AssetProperty");

const itemFields = {
  name: z.string().max(MAX_ITEM_NAME * 2),
  code: z
    .string()
    .max(MAX_ITEM_CODE * 2)
    .openapi({
      description:
        "Unique in the workspace, ignoring case; printed on labels. Letters, digits, dots, dashes, underscores and slashes.",
    }),
  parentId: z.string().max(64).nullable().optional().openapi({
    description:
      "A location of the same workspace that holds this item; locations nest at most 5 levels deep.",
  }),
  status: itemStatusSchema.optional(),
  properties: z.array(itemPropertySchema).max(MAX_PROPERTIES).optional(),
  notes: z.string().max(MAX_ITEM_NOTES).nullable().optional(),
  externalRef: z.string().max(MAX_EXTERNAL_REF).nullable().optional().openapi({
    description:
      "The item's id in its system of record (ERP, CMMS, WMS), for reference only.",
  }),
  externalUrl: z.string().max(MAX_EXTERNAL_URL).nullable().optional().openapi({
    description: "An http or https link to the item in that system.",
  }),
  projectIds: z
    .array(z.string().max(64))
    .max(MAX_ITEM_PROJECTS)
    .optional()
    .openapi({
      description:
        "Projects whose tasks may link to it; empty or left out means every project.",
    }),
};

export const createItemBody = z
  .object({
    workspaceId: z.string(),
    kind: itemKindSchema,
    ...itemFields,
  })
  .openapi("CreateAsset");

export const updateItemBody = z
  .object({
    kind: itemKindSchema.optional(),
    name: itemFields.name.optional(),
    code: itemFields.code.optional(),
    parentId: itemFields.parentId,
    status: itemFields.status,
    properties: itemFields.properties,
    notes: itemFields.notes,
    externalRef: itemFields.externalRef,
    externalUrl: itemFields.externalUrl,
    projectIds: itemFields.projectIds,
  })
  .openapi("UpdateAsset");

export const itemIdParam = z.object({ id: z.string() });
export const workspaceIdParam = z.object({ workspaceId: z.string() });
export const taskIdParam = z.object({ taskId: z.string() });

export const listItemsQuery = z.object({
  q: z.string().max(200).optional().openapi({
    description: "Matches name, code or external id.",
  }),
  kind: itemKindSchema.optional(),
  status: itemStatusSchema.optional(),
  parentId: z.string().max(64).optional().openapi({
    description:
      "Items directly inside this location; `none` for the top level.",
  }),
  projectId: z.string().max(64).optional().openapi({
    description:
      "Only items offered in this project (items without a project limit included).",
  }),
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).optional(),
});

export const setTaskItemsBody = z
  .object({
    assetIds: z.array(z.string().max(64)).max(MAX_ASSETS_PER_TASK),
  })
  .openapi("SetTaskAssets");

export const importItemsBody = z
  .object({
    csv: z.string().openapi({
      description:
        "The CSV text (UTF-8, at most 1 MB and 2,000 rows). Header row with code and name, and optionally kind, parent_code, status, external_ref, external_url and notes.",
    }),
    dryRun: z.boolean().optional().openapi({
      description:
        "Check the file and report what would change, writing nothing.",
    }),
  })
  .openapi("ImportAssets");

export const reportLinksBody = z
  .object({
    projectId: z.string(),
    assetIds: z.array(z.string().max(64)).min(1).max(MAX_REPORT_LINKS),
  })
  .openapi("CreateAssetReportLinks");
