import type { InspectionRunFilters } from "@/fetchers/inspection/inspection";

// Inspection checklists. Every key starts with "inspections", so one prefix
// invalidation (a mutation, or the project socket's INSPECTIONS_CHANGED
// hint) refreshes the whole feature.
export const inspectionKeys = {
  all: ["inspections"] as const,
  checklists: (projectId: string, includeArchived = false) =>
    ["inspections", "checklists", projectId, includeArchived] as const,
  task: (taskId: string) => ["inspections", "task", taskId] as const,
  run: (runId: string) => ["inspections", "run", runId] as const,
  projectRuns: (projectId: string, filters: InspectionRunFilters) =>
    ["inspections", "project", projectId, filters] as const,
};
