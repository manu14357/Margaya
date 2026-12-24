import { z } from "../openapi";
import { signatureBodySchema } from "../signature/schema";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { acknowledgedWarningsField } from "../utils/posting/preflight";
import {
  CHANGE_REQUEST_ITEM_TYPES,
  CHANGE_REQUEST_STAGES,
  DEFAULT_LIST_LIMIT,
  ITEM_SUPERSESSION_MODES,
  MAX_APPROVAL_REASON,
  MAX_APPROVERS,
  MAX_CATEGORY_NAME,
  MAX_ITEMS_PER_CHANGE,
  MAX_LIST_LIMIT,
  MAX_NOTE,
  MAX_REASON,
  MAX_TITLE,
} from "./types";

const id = z.string().min(1).max(64);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE)
  .openapi({ description: "A calendar date, YYYY-MM-DD." });

export const workspaceIdParam = z.object({ workspaceId: z.string() });
export const changeRequestIdParam = z.object({ changeRequestId: z.string() });
export const changeItemIdParam = z.object({ changeItemId: z.string() });
export const categoryIdParam = z.object({ categoryId: z.string() });
export const taskIdParam = z.object({ taskId: z.string() });

export const stageSchema = z.enum(CHANGE_REQUEST_STAGES).openapi({
  description:
    "draft (editable), in_review (frozen, waiting for approval), approved (frozen, ready to release), released (final), cancelled (drafts kept; reopen to draft).",
});

export const changeTypeSchema = z.enum(CHANGE_REQUEST_ITEM_TYPES).openapi({
  description:
    "version: a new method version of the same item; revision: a new revision of the item (the next revision label); new_part: a new item made by this change, optionally replacing an existing one.",
});

export const supersessionModeSchema = z.enum(ITEM_SUPERSESSION_MODES).openapi({
  description:
    "For a new part that replaces an item: how the old item gives way after release. consume_first uses up the old one first; prefer_new switches at once; stock_only keeps the old one for stock; no_stock discontinues it.",
});

export const listChangeRequestsQuery = z.object({
  stage: z
    .enum(["open", "all", ...CHANGE_REQUEST_STAGES])
    .default("open")
    .openapi({
      description:
        "open (draft, in review, approved; the default), all, or one stage.",
    }),
  categoryId: id.optional(),
  itemId: id.optional().openapi({
    description:
      "Only change requests that change this item (or created it as a new revision or part).",
  }),
  q: z.string().trim().max(200).optional().openapi({
    description: "Matches the number or the task title.",
  }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_LIST_LIMIT)
    .default(DEFAULT_LIST_LIMIT),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

const newPartFields = z.object({
  name: z.string().trim().min(1).max(200),
  kind: z
    .enum(["part", "material", "tool", "consumable", "service"])
    .default("part"),
  number: z.string().trim().min(1).max(64).optional().openapi({
    description:
      "The new item's number. Left out: the next number of the item sequence (refused when the Items settings ask for typed numbers).",
  }),
  unitId: id.optional(),
  supply: z.enum(["make", "buy", "stock"]).default("make"),
  categoryId: id.nullable().optional(),
  description: z.string().max(10_000).nullable().optional(),
});

export const addChangeItemBody = z
  .object({
    changeType: changeTypeSchema,
    itemId: id.optional().openapi({
      description:
        "The item to change; required for version and revision. For new_part, the item the new part replaces (optional).",
    }),
    newPart: newPartFields.optional().openapi({
      description: "The new item; required for new_part.",
    }),
    note: z.string().trim().max(MAX_NOTE).nullable().optional(),
  })
  .superRefine((body, ctx) => {
    if (body.changeType === "new_part") {
      if (!body.newPart) {
        ctx.addIssue({
          code: "custom",
          path: ["newPart"],
          message: "Required for a new part",
        });
      }
      return;
    }
    if (!body.itemId) {
      ctx.addIssue({
        code: "custom",
        path: ["itemId"],
        message: "Required for a version or a revision",
      });
    }
    if (body.newPart) {
      ctx.addIssue({
        code: "custom",
        path: ["newPart"],
        message: "Only a new part takes new item fields",
      });
    }
  });

export const createChangeRequestBody = z.object({
  title: z.string().trim().min(1).max(MAX_TITLE),
  reason: z.string().trim().max(MAX_REASON).nullable().optional(),
  categoryId: id.nullable().optional(),
  description: z.string().max(50_000).optional().openapi({
    description: "The task's description.",
  }),
  dueDate: day.optional(),
  assigneeIds: z.array(id).max(20).optional(),
  items: z
    .array(
      z.object({
        itemId: id,
        changeType: z.enum(["version", "revision"]),
      }),
    )
    .max(20)
    .optional()
    .openapi({
      description:
        "Items to attach at once (for example when raised from an item).",
    }),
});

export const updateChangeRequestBody = z
  .object({
    reason: z.string().trim().max(MAX_REASON).nullable().optional(),
    categoryId: id.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: "Nothing to update",
  });

export const deleteChangeRequestQuery = z.object({
  keepTask: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true")
    .openapi({
      description:
        "true keeps the task as a plain task; by default it goes to the trash.",
    }),
});

export const updateChangeItemBody = z
  .object({
    changeType: z.enum(["version", "revision"]).optional().openapi({
      description:
        "Switch between version and revision. The draft is discarded and made again from the item's active method.",
    }),
    supersessionMode: supersessionModeSchema.nullable().optional(),
    discontinuedOn: day.nullable().optional(),
    effectiveFrom: day.nullable().optional(),
    note: z.string().trim().max(MAX_NOTE).nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: "Nothing to update",
  });

export const STAGE_ACTIONS = [
  "submit",
  "back_to_draft",
  "cancel",
  "reopen",
] as const;

export const changeStageBody = z.object({
  action: z.enum(STAGE_ACTIONS).openapi({
    description:
      "submit (draft to in_review), back_to_draft (in_review or approved to draft), cancel, reopen (cancelled to draft). Approval and release have their own paths.",
  }),
  expectedStage: stageSchema.openapi({
    description:
      "The stage the caller saw. A change request moved on since answers 409 and changes nothing.",
  }),
  approval: z
    .object({
      approverIds: z.array(id).min(1).max(MAX_APPROVERS),
      requiredCount: z.number().int().min(1).max(MAX_APPROVERS).optional(),
      ordered: z.boolean().optional(),
      reason: z.string().trim().min(1).max(MAX_APPROVAL_REASON),
    })
    .optional()
    .openapi({
      description:
        "submit only: ask these people to approve the task. Left out, the workspace's approval policy for change requests applies; without one, ask for approval on the task afterwards.",
    }),
});

export const releaseBody = z.object({
  expectedStage: z.literal("approved"),
  acknowledgedWarnings: acknowledgedWarningsField,
  idempotencyKey: z
    .string()
    .min(8)
    .max(200)
    .optional()
    .openapi({ description: "A repeat with the same key changes nothing." }),
  signature: signatureBodySchema.optional().openapi({
    description:
      "Needed when the workspace asks for electronic signatures on change request releases; meaning released.",
  }),
});

export const categoryBody = z.object({
  name: z.string().trim().min(1).max(MAX_CATEGORY_NAME),
});

export { MAX_ITEMS_PER_CHANGE };
