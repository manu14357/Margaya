import { z } from "../openapi";

export const MAX_POLICY_APPROVERS = 20;
export const MAX_POLICY_ROLES = 10;
export const MAX_POLICY_DEPARTMENTS = 10;
export const MAX_POLICY_GROUPS = 10;

export const workspaceParam = z.object({ workspaceId: z.string() });

export const policyParam = z.object({
  workspaceId: z.string(),
  policyId: z.string().max(64),
});

const amount = z
  .string()
  .trim()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, "Use a number with up to 4 decimals")
  .nullable()
  .openapi({
    description:
      "The lowest record total the policy covers. Null covers every record of the type, including records without a total.",
    example: "5000",
  });

const currency = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, "Use a three-letter currency code")
  .transform((value) => value.toUpperCase())
  .nullable()
  .openapi({ description: "ISO 4217 code of minAmount, for example EUR." });

const fields = {
  name: z.string().trim().min(1).max(120),
  minAmount: amount,
  currency,
  approverUserIds: z
    .array(z.string().min(1).max(64))
    .max(MAX_POLICY_APPROVERS)
    .openapi({ description: "Members asked by name, in order." }),
  approverRoles: z
    .array(z.string().trim().min(1).max(64))
    .max(MAX_POLICY_ROLES)
    .openapi({
      description:
        "Role names (built-in or custom). Every member holding one is asked, after the named members.",
    }),
  approverDepartmentIds: z
    .array(z.string().min(1).max(64))
    .max(MAX_POLICY_DEPARTMENTS)
    .openapi({
      description:
        "Departments (People app). Their people and their lead are asked, after the named members; a department inside one of them counts only when it is named too.",
    }),
  approverGroupIds: z
    .array(z.string().min(1).max(64))
    .max(MAX_POLICY_GROUPS)
    .openapi({
      description:
        "Workspace groups. Every person in them who is still a member is asked, after the named members; any one of them may approve.",
    }),
  requiredCount: z
    .number()
    .int()
    .min(1)
    .max(MAX_POLICY_APPROVERS)
    .nullable()
    .openapi({
      description:
        "Approvals needed. Null means every approver. Capped at the approvers who can approve a given record.",
    }),
  ordered: z.boolean().openapi({
    description: "Approvers decide one at a time, in order.",
  }),
  active: z.boolean(),
};

export const createPolicyBody = z.object({
  recordType: z.string().min(1).max(64).openapi({
    description: "A record type with approvals, for example change_request.",
  }),
  name: fields.name,
  minAmount: fields.minAmount.optional().default(null),
  currency: fields.currency.optional().default(null),
  approverUserIds: fields.approverUserIds.optional().default([]),
  approverRoles: fields.approverRoles.optional().default([]),
  approverDepartmentIds: fields.approverDepartmentIds.optional().default([]),
  approverGroupIds: fields.approverGroupIds.optional().default([]),
  requiredCount: fields.requiredCount.optional().default(null),
  ordered: fields.ordered.optional().default(false),
  active: fields.active.optional().default(true),
});

export const updatePolicyBody = z
  .object({
    name: fields.name,
    minAmount: fields.minAmount,
    currency: fields.currency,
    approverUserIds: fields.approverUserIds,
    approverRoles: fields.approverRoles,
    approverDepartmentIds: fields.approverDepartmentIds,
    approverGroupIds: fields.approverGroupIds,
    requiredCount: fields.requiredCount,
    ordered: fields.ordered,
    active: fields.active,
  })
  .partial();
