import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type BillingPreviewQuery,
  type CostEntriesQuery,
  type ExpensesQuery,
  getCostingSettings,
  getProjectCosts,
  getTaskCosts,
  listCostExports,
  listCostingProjects,
  listCostRates,
  listExchangeRates,
  listExpenses,
  listProjectCostEntries,
  previewBilling,
  previewCostingLock,
} from "@/fetchers/costing/costing";
import { costingKeys } from "./costing-query-keys";

/** Currency, billable default and lock date; any member may read them. */
export function useCostingSettings(
  workspaceId: string | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: costingKeys.settings(workspaceId ?? ""),
    queryFn: () => getCostingSettings(workspaceId ?? ""),
    enabled: enabled && Boolean(workspaceId),
    // Off-app workspaces answer 403; nothing to retry.
    retry: false,
  });
}

export function useCostingLockPreview(
  workspaceId: string,
  date: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: costingKeys.lockPreview(workspaceId, date ?? ""),
    queryFn: () => previewCostingLock(workspaceId, date ?? ""),
    enabled: enabled && Boolean(workspaceId && date),
  });
}

export function useCostRates(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: costingKeys.rates(workspaceId),
    queryFn: () => listCostRates(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useExchangeRates(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: costingKeys.exchangeRates(workspaceId),
    queryFn: () => listExchangeRates(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useCostingProjects(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: costingKeys.projects(workspaceId),
    queryFn: () => listCostingProjects(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useProjectCosts(
  workspaceId: string,
  projectId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: costingKeys.projectSummary(workspaceId, projectId),
    queryFn: () => getProjectCosts(projectId),
    enabled: enabled && Boolean(workspaceId && projectId),
  });
}

export function useProjectCostEntries(
  workspaceId: string,
  projectId: string,
  query: CostEntriesQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: costingKeys.projectEntries(workspaceId, projectId, query),
    queryFn: () => listProjectCostEntries(projectId, query),
    enabled: enabled && Boolean(workspaceId && projectId),
    placeholderData: keepPreviousData,
  });
}

export function useTaskCosts(
  workspaceId: string,
  taskId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: costingKeys.task(workspaceId, taskId),
    queryFn: () => getTaskCosts(taskId),
    enabled: enabled && Boolean(workspaceId && taskId),
    retry: false,
  });
}

export function useExpenses(
  workspaceId: string,
  query: ExpensesQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: costingKeys.expenses(workspaceId, query),
    queryFn: () => listExpenses(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useCostExports(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: costingKeys.exports(workspaceId),
    queryFn: () => listCostExports(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

/** What a billing run would draft; null query: nothing chosen yet. */
export function useBillingPreview(
  workspaceId: string,
  query: BillingPreviewQuery | null,
) {
  return useQuery({
    queryKey: costingKeys.billing(
      workspaceId,
      query ?? { customerId: "", projectIds: "", from: "", to: "" },
    ),
    queryFn: () => previewBilling(workspaceId, query as BillingPreviewQuery),
    enabled: Boolean(workspaceId && query),
    retry: false,
  });
}
