import { z } from "../openapi";
import {
  APPROVAL_DECISIONS,
  MAX_APPROVERS,
  MAX_COMMENT_LENGTH,
  MAX_REASON_LENGTH,
} from "./state";

export const taskIdParam = z.object({
  taskId: z.string().min(1).openapi({ description: "Task ID" }),
});

export const projectIdParam = z.object({
  projectId: z.string().min(1).openapi({ description: "Project ID" }),
});

export const requestApprovalBody = z
  .object({
    approverIds: z.array(z.string().min(1)).min(1).max(MAX_APPROVERS).openapi({
      description:
        "The people asked to approve, in order. Each must be a person (not an AI agent) who can see the task's project and may change its tasks (task:update, within their project role where one applies). Duplicates are ignored.",
    }),
    requiredCount: z
      .number()
      .int()
      .min(1)
      .max(MAX_APPROVERS)
      .optional()
      .openapi({
        description:
          'How many approvals make the request approved ("any N of"). Omitted, or more than the approver count, means all of them.',
      }),
    ordered: z.boolean().optional().openapi({
      description:
        "Approvers decide one after another, in the given order. Default false: everyone may decide at once.",
    }),
    reason: z.string().trim().min(1).max(MAX_REASON_LENGTH).openapi({
      description: "Why approval is needed, shown to the approvers",
    }),
  })
  .openapi("RequestTaskApprovalBody");

export const decideApprovalBody = z
  .object({
    requestId: z.string().min(1).openapi({
      description:
        "The pending request being decided; a request that is no longer pending answers 409",
    }),
    decision: z.enum(APPROVAL_DECISIONS).openapi({
      description: "approved, rejected or changes_requested",
    }),
    comment: z.string().trim().max(MAX_COMMENT_LENGTH).optional().openapi({
      description: "Optional note kept with the decision",
    }),
    expectedFingerprint: z.string().min(1).max(200).optional().openapi({
      description:
        "The fingerprint from the approval read the approver looked at. When it no longer matches the task, the decision is refused with 409, so nobody approves a version they did not see. Omitted, the task is taken as it is at the moment of the decision.",
    }),
  })
  .openapi("DecideTaskApprovalBody");

export const cancelApprovalBody = z
  .object({
    requestId: z.string().min(1).openapi({
      description: "The pending request to withdraw",
    }),
  })
  .openapi("CancelTaskApprovalBody");

export const reopenTaskBody = z
  .object({
    status: z.string().min(1).openapi({
      description:
        "The slug of the column to reopen the task into; it must be an open (not completed or cancelled) column of the task's project",
    }),
    reason: z.string().trim().min(1).max(MAX_REASON_LENGTH).openapi({
      description: "Why the task is reopened, recorded in its activity",
    }),
  })
  .openapi("ReopenLockedTaskBody");

export const updateApprovalSettingsBody = z
  .object({
    columns: z
      .array(
        z.object({
          columnId: z.string().min(1),
          requiresApproval: z.boolean().openapi({
            description:
              "Tasks enter this column only with a current approved approval record",
          }),
          locksTasks: z.boolean().openapi({
            description:
              "Tasks in this column are read-only until reopened; only for completed or cancelled columns",
          }),
        }),
      )
      .max(200),
  })
  .openapi("UpdateApprovalSettingsBody");

export const myApprovalsQuery = z.object({
  workspaceId: z.string().min(1).openapi({ description: "Workspace ID" }),
  filter: z.enum(["awaiting", "requested"]).optional().openapi({
    description:
      "awaiting (default): pending requests where it is your turn to decide; requested: pending requests you asked for",
  }),
});
