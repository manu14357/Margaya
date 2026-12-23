import type {
  BillingPreviewQuery,
  CostEntriesQuery,
  ExpensesQuery,
} from "@/fetchers/costing/costing";

// Every costing query sits under ["costing", workspaceId], so one prefix
// invalidation (COSTING_UPDATED on the user socket, or a mutation) refreshes
// the whole app for a workspace. Project and task queries carry their own
// id after it, for the project socket's COSTS_CHANGED.
export const costingKeys = {
  all: ["costing"] as const,
  workspace: (workspaceId: string) => ["costing", workspaceId] as const,
  settings: (workspaceId: string) =>
    ["costing", workspaceId, "settings"] as const,
  lockPreview: (workspaceId: string, date: string) =>
    ["costing", workspaceId, "lock-preview", date] as const,
  rates: (workspaceId: string) => ["costing", workspaceId, "rates"] as const,
  exchangeRates: (workspaceId: string) =>
    ["costing", workspaceId, "exchange-rates"] as const,
  projects: (workspaceId: string) =>
    ["costing", workspaceId, "projects"] as const,
  project: (workspaceId: string, projectId: string) =>
    ["costing", workspaceId, "project", projectId] as const,
  projectSummary: (workspaceId: string, projectId: string) =>
    ["costing", workspaceId, "project", projectId, "summary"] as const,
  projectEntries: (
    workspaceId: string,
    projectId: string,
    query: CostEntriesQuery,
  ) =>
    ["costing", workspaceId, "project", projectId, "entries", query] as const,
  task: (workspaceId: string, taskId: string) =>
    ["costing", workspaceId, "task", taskId] as const,
  expenses: (workspaceId: string, query: ExpensesQuery) =>
    ["costing", workspaceId, "expenses", query] as const,
  exports: (workspaceId: string) =>
    ["costing", workspaceId, "exports"] as const,
  billing: (workspaceId: string, query: BillingPreviewQuery) =>
    ["costing", workspaceId, "billing", query] as const,
};

/** Whether a costing query key is about the project (its pages, its tasks). */
export function isProjectCostQuery(
  queryKey: readonly unknown[],
  projectId: string,
) {
  return (
    queryKey[0] === "costing" &&
    ((queryKey[2] === "project" && queryKey[3] === projectId) ||
      // A task's card can't tell its project from the key; task cards are
      // few and only mounted ones refetch.
      queryKey[2] === "task" ||
      queryKey[2] === "projects" ||
      queryKey[2] === "expenses")
  );
}
