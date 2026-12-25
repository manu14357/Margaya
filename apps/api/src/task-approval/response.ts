import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";
import {
  APPROVAL_DECISIONS,
  APPROVAL_STATUSES,
  FINGERPRINT_PARTS,
} from "./state";

const changedPartsSchema = z.array(z.enum(FINGERPRINT_PARTS)).openapi({
  description:
    "Parts of the task (title, description, fields, attachments) that changed since this point; empty when nothing changed",
});

export const approvalApproverSchema = z
  .object({
    id: z.string(),
    userId: z.string().nullable(),
    name: z.string(),
    image: z.string().nullable(),
    position: z.number().int(),
    decision: z.enum(APPROVAL_DECISIONS).nullable(),
    comment: z.string().nullable(),
    decidedAt: nullableResponseTimestamp,
    statusName: z.string().nullable().openapi({
      description: "The task's column when this person decided",
    }),
    isTurn: z.boolean().openapi({
      description: "This approver may decide now",
    }),
    changedSinceDecision: changedPartsSchema,
  })
  .openapi("TaskApprovalApprover");

export const approvalRequestSchema = z
  .object({
    id: z.string(),
    taskId: z.string(),
    status: z.enum(APPROVAL_STATUSES),
    reason: z.string(),
    requiredCount: z.number().int(),
    ordered: z.boolean(),
    requestedBy: z
      .object({
        id: z.string(),
        name: z.string(),
        image: z.string().nullable(),
      })
      .nullable(),
    cancelledBy: z.string().nullable(),
    createdAt: responseTimestamp,
    resolvedAt: nullableResponseTimestamp,
    approvedCount: z.number().int(),
    approvers: z.array(approvalApproverSchema),
    changedSinceApproval: changedPartsSchema,
  })
  .openapi("TaskApprovalRequest");

export const taskApprovalsSchema = z
  .object({
    taskId: z.string(),
    state: z
      .enum(["none", "pending", "approved", "rejected", "changes_requested"])
      .openapi({
        description:
          "The newest request's status (cancelled requests aside), or none",
      }),
    changedSinceApproval: changedPartsSchema,
    fingerprint: z.string().nullable().openapi({
      description:
        "An opaque token for the task's approval-relevant state now (title, description, custom field values, attachments). Send it back as expectedFingerprint when deciding, so a decision on a task that changed in the meantime is refused.",
    }),
    current: approvalRequestSchema.nullable(),
    requests: z.array(approvalRequestSchema).openapi({
      description: "Every request on the task, newest first",
    }),
    locked: z.boolean().openapi({
      description:
        "The task is in a column that locks closed tasks; it is read-only until reopened",
    }),
    lockedColumnName: z.string().nullable(),
    can: z.object({
      request: z.boolean(),
      requestSelf: z.boolean().openapi({
        description:
          "On a change request: nobody else in the workspace may approve, so you may name yourself.",
      }),
      decide: z.boolean(),
      cancel: z.boolean(),
      reopen: z.boolean(),
    }),
  })
  .openapi("TaskApprovals");

export const approvalSummaryRowSchema = z
  .object({
    taskId: z.string(),
    state: z.enum(["pending", "approved", "rejected", "changes_requested"]),
    changedSinceApproval: z.boolean(),
    awaitingMe: z.boolean(),
  })
  .openapi("TaskApprovalSummaryRow");

export const approvalSummarySchema = z.array(approvalSummaryRowSchema);

export const approverCandidateSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    image: z.string().nullable(),
  })
  .openapi("TaskApprovalCandidate");

export const approverCandidatesSchema = z.array(approverCandidateSchema);

export const myApprovalRowSchema = z
  .object({
    requestId: z.string(),
    taskId: z.string(),
    taskKey: z.string(),
    taskTitle: z.string(),
    projectId: z.string(),
    projectName: z.string(),
    reason: z.string(),
    requestedByName: z.string().nullable(),
    createdAt: responseTimestamp,
    isTurn: z.boolean(),
    approvedCount: z.number().int(),
    requiredCount: z.number().int(),
  })
  .openapi("MyTaskApproval");

export const myApprovalsSchema = z.array(myApprovalRowSchema);

export const approvalSettingsSchema = z
  .object({
    columns: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        slug: z.string().openapi({
          description: "The column's status value, as tasks carry it",
        }),
        group: z.string(),
        position: z.number().int(),
        requiresApproval: z.boolean(),
        locksTasks: z.boolean(),
      }),
    ),
  })
  .openapi("ApprovalSettings");
