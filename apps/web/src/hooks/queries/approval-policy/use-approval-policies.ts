import { useQuery } from "@tanstack/react-query";
import { listApprovalPolicies } from "@/fetchers/approval-policy/approval-policy";

export const approvalPolicyKeys = {
  all: (workspaceId: string) => ["approval-policies", workspaceId] as const,
};

/** The workspace's approval policies and the record types they can cover. */
export function useApprovalPolicies(
  workspaceId: string | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: approvalPolicyKeys.all(workspaceId ?? ""),
    queryFn: () => listApprovalPolicies(workspaceId ?? ""),
    enabled: Boolean(workspaceId) && enabled,
  });
}
