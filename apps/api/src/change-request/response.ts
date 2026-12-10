import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import { allowedActionsField } from "../utils/posting/status-machine";
import {
  changeTypeSchema,
  stageSchema,
  supersessionModeSchema,
} from "./schema";

// Responses never carry costs or prices (D4): items show number, revision,
// name and status only.

const personSchema = z
  .object({ id: z.string(), name: z.string() })
  .openapi("ChangeRequestPerson");

export const changeItemRefSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    revision: z.string(),
    name: z.string(),
    kind: z.string(),
    revisionStatus: z.string(),
    active: z.boolean(),
  })
  .openapi("ChangeRequestItemRef");

const methodRefSchema = z
  .object({
    id: z.string(),
    version: z.number(),
    status: z.string(),
  })
  .openapi("ChangeRequestMethodRef");

export const categorySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    position: z.number(),
    inUse: z.number().openapi({
      description: "How many change requests use the category.",
    }),
  })
  .openapi("ChangeRequestCategory");

export const categoryListSchema = z
  .object({ categories: z.array(categorySchema) })
  .openapi("ChangeRequestCategoryList");

export const changeItemSchema = z
  .object({
    id: z.string(),
    changeType: changeTypeSchema,
    position: z.number(),
    note: z.string().nullable(),
    item: changeItemRefSchema.nullable().openapi({
      description: "The item changed; null for a new part.",
    }),
    newItem: changeItemRefSchema.nullable().openapi({
      description: "The revision or new part this change made.",
    }),
    draftMethod: methodRefSchema.nullable(),
    baseMethod: methodRefSchema.nullable(),
    supersessionMode: supersessionModeSchema.nullable(),
    discontinuedOn: z.string().nullable(),
    effectiveFrom: z.string().nullable(),
    releasedAt: nullableResponseTimestamp,
  })
  .openapi("ChangeRequestAffectedItem");

const approvalStateSchema = z
  .object({
    state: z.enum([
      "none",
      "pending",
      "approved",
      "rejected",
      "changes_requested",
    ]),
    requestId: z.string().nullable(),
  })
  .openapi("ChangeRequestApprovalState");

export const changeRequestSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    number: z.string(),
    stage: stageSchema,
    title: z.string(),
    taskId: z.string(),
    taskNumber: z.number().nullable(),
    projectId: z.string(),
    projectSlug: z.string(),
    category: z.object({ id: z.string(), name: z.string() }).nullable(),
    reason: z.string().nullable(),
    stageChangedAt: nullableResponseTimestamp,
    releasedAt: nullableResponseTimestamp,
    releasedBy: personSchema.nullable(),
    createdBy: personSchema.nullable(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
    items: z.array(changeItemSchema),
    approval: approvalStateSchema,
    allowedActions: allowedActionsField,
    canEditItems: z.boolean().openapi({
      description:
        "The caller may add, change and remove affected items now (draft stage and change_request:update).",
    }),
    canDelete: z.boolean(),
    releaseProgress: z
      .object({ released: z.number(), total: z.number() })
      .openapi({
        description: "Affected items already released, of all of them.",
      }),
  })
  .openapi("ChangeRequest");

export const taskChangeRequestSchema = z
  .object({ changeRequest: changeRequestSchema.nullable() })
  .openapi("TaskChangeRequest");

export const changeRequestListItemSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    stage: stageSchema,
    title: z.string(),
    taskId: z.string(),
    projectId: z.string(),
    category: z.object({ id: z.string(), name: z.string() }).nullable(),
    items: z.array(
      z.object({
        changeType: changeTypeSchema,
        number: z.string(),
        revision: z.string(),
        name: z.string(),
        newRevision: z.string().nullable(),
      }),
    ),
    itemCount: z.number(),
    stageChangedAt: nullableResponseTimestamp,
    releasedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("ChangeRequestListItem");

export const changeRequestListSchema = z
  .object({
    changeRequests: z.array(changeRequestListItemSchema),
    total: z.number(),
  })
  .openapi("ChangeRequestList");

export const deletedSchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("ChangeRequestDeleted");

// --- diff ---------------------------------------------------------------

const fieldChangeSchema = z
  .object({
    field: z.string(),
    from: z.union([z.string(), z.number(), z.boolean(), z.null()]),
    to: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  })
  .openapi("ChangeRequestFieldChange");

const diffFileSchema = z
  .object({ id: z.string(), mimeType: z.string(), size: z.number() })
  .openapi("ChangeRequestDiffFile");

const rowChangeSchema = z
  .object({
    kind: z.enum(["added", "removed", "changed"]),
    key: z.string().openapi({
      description: "What the row is: the component number, or the operation.",
    }),
    label: z.string(),
    fields: z.array(fieldChangeSchema).openapi({
      description:
        "changed: the fields that differ; added and removed: the row's values.",
    }),
    file: z
      .object({
        from: diffFileSchema.nullable(),
        to: diffFileSchema.nullable(),
      })
      .optional()
      .openapi({
        description:
          "files only: the old and the new record file, to open them.",
      }),
  })
  .openapi("ChangeRequestRowChange");

export const itemDiffSchema = z
  .object({
    changeItemId: z.string(),
    changeType: changeTypeSchema,
    item: changeItemRefSchema.nullable(),
    newItem: changeItemRefSchema.nullable(),
    baseVersion: z.number().nullable(),
    draftVersion: z.number().nullable(),
    properties: z.array(fieldChangeSchema),
    bomLines: z.array(rowChangeSchema),
    operations: z.array(rowChangeSchema),
    files: z.array(rowChangeSchema),
    filesAvailable: z.boolean().openapi({
      description: "False when record files can't be compared here.",
    }),
    unchanged: z.boolean().openapi({
      description: "The draft is the same as what it replaces.",
    }),
  })
  .openapi("ChangeRequestItemDiff");

export const diffSchema = z
  .object({ changeRequestId: z.string(), items: z.array(itemDiffSchema) })
  .openapi("ChangeRequestDiff");

// --- impact -------------------------------------------------------------

const usageSchema = z
  .object({
    type: z.enum(["bom", "tool", "task", "inspection", "change_request"]),
    id: z.string(),
    label: z.string(),
    detail: z.string().nullable().openapi({
      description:
        "tool: the operation; task: its column; change_request: its stage.",
    }),
    projectId: z.string().nullable(),
    taskId: z.string().nullable().openapi({
      description: "task and change_request: the task to open.",
    }),
    method: z
      .object({
        version: z.number(),
        status: z.string(),
        quantity: z.string().nullable(),
        changeNumber: z.string().nullable(),
      })
      .nullable()
      .openapi({
        description:
          "bom and tool: the version that uses it, how many per unit (bom), and the change request a draft belongs to.",
      }),
  })
  .openapi("ChangeRequestUsage");

export const impactSchema = z
  .object({
    changeRequestId: z.string(),
    items: z.array(
      z.object({
        changeItemId: z.string(),
        item: changeItemRefSchema,
        usages: z.array(usageSchema).openapi({
          description:
            "Where the item is used now; tasks, checklists and change requests in projects the caller can't see are left out.",
        }),
        truncated: z.boolean().openapi({
          description: "More uses exist than listed (each kind is capped).",
        }),
      }),
    ),
  })
  .openapi("ChangeRequestImpact");
