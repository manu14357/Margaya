import { responseTimestamp, z } from "../openapi";

const approverUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  image: z.string().nullable(),
});

export const approvalPolicySchema = z
  .object({
    id: z.string(),
    recordType: z.string(),
    name: z.string(),
    minAmount: z.string().nullable(),
    currency: z.string().nullable(),
    approverUsers: z.array(approverUserSchema).openapi({
      description: "Named approvers who are still members, in order.",
    }),
    removedApproverCount: z.number().int().openapi({
      description: "Named approvers who have left the workspace since.",
    }),
    approverRoles: z.array(z.string()),
    approverDepartments: z
      .array(z.object({ id: z.string(), name: z.string() }))
      .openapi({
        description: "Their people and their lead are asked.",
      }),
    approverGroups: z
      .array(z.object({ id: z.string(), name: z.string() }))
      .openapi({
        description:
          "Workspace groups whose people are asked; any one of them may approve.",
      }),
    requiredCount: z.number().int().nullable(),
    ordered: z.boolean(),
    active: z.boolean(),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("ApprovalPolicy");

export const approvalPolicyListSchema = z
  .object({
    policies: z.array(approvalPolicySchema),
    recordTypes: z
      .array(
        z.object({
          type: z.string(),
          appKey: z.string(),
          hasAmount: z.boolean(),
          appEnabled: z.boolean(),
        }),
      )
      .openapi({
        description:
          "Record types that can have policies; a policy applies only while its app is on.",
      }),
  })
  .openapi("ApprovalPolicyList");

export const deletedPolicySchema = z
  .object({ id: z.string(), deleted: z.literal(true) })
  .openapi("DeletedApprovalPolicy");
