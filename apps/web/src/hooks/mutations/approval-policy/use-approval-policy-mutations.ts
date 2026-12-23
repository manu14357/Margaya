import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateApprovalPolicyInput,
  createApprovalPolicy,
  deleteApprovalPolicy,
  type UpdateApprovalPolicyInput,
  updateApprovalPolicy,
} from "@/fetchers/approval-policy/approval-policy";
import { approvalPolicyKeys } from "@/hooks/queries/approval-policy/use-approval-policies";

function useInvalidatePolicies(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: approvalPolicyKeys.all(workspaceId),
    });
}

export function useCreateApprovalPolicy(workspaceId: string) {
  const invalidate = useInvalidatePolicies(workspaceId);
  return useMutation({
    mutationFn: (json: CreateApprovalPolicyInput) =>
      createApprovalPolicy(workspaceId, json),
    onSuccess: invalidate,
  });
}

export function useUpdateApprovalPolicy(workspaceId: string) {
  const invalidate = useInvalidatePolicies(workspaceId);
  return useMutation({
    mutationFn: (input: {
      policyId: string;
      json: UpdateApprovalPolicyInput;
    }) => updateApprovalPolicy(workspaceId, input.policyId, input.json),
    onSuccess: invalidate,
  });
}

export function useDeleteApprovalPolicy(workspaceId: string) {
  const invalidate = useInvalidatePolicies(workspaceId);
  return useMutation({
    mutationFn: (policyId: string) =>
      deleteApprovalPolicy(workspaceId, policyId),
    onSuccess: invalidate,
  });
}
