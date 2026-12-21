import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type ContractorQuery,
  getContractor,
  listContractors,
  listTaskContractors,
} from "@/fetchers/people/contractors";

export const contractorKeys = {
  all: (workspaceId: string) => ["people", workspaceId, "contractors"] as const,
};

export function useContractors(
  workspaceId: string,
  query: ContractorQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: [...contractorKeys.all(workspaceId), "list", query],
    queryFn: () => listContractors(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useContractor(workspaceId: string, contractorId: string) {
  return useQuery({
    queryKey: [...contractorKeys.all(workspaceId), "one", contractorId],
    queryFn: () => getContractor(workspaceId, contractorId),
  });
}

export function useTaskContractors(
  workspaceId: string,
  taskId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: [...contractorKeys.all(workspaceId), "task", taskId],
    queryFn: () => listTaskContractors(workspaceId, taskId),
    enabled,
  });
}
