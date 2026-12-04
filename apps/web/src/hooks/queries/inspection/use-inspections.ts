import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  getInspection,
  getTaskInspections,
  type InspectionRunFilters,
  listChecklists,
  listProjectInspections,
} from "@/fetchers/inspection/inspection";
import { inspectionKeys } from "./inspection-query-keys";

export function useInspectionChecklists(
  projectId: string,
  { enabled = true, includeArchived = false } = {},
) {
  return useQuery({
    queryKey: inspectionKeys.checklists(projectId, includeArchived),
    queryFn: () => listChecklists(projectId, includeArchived),
    enabled: enabled && Boolean(projectId),
  });
}

export function useTaskInspections(taskId: string, enabled = true) {
  return useQuery({
    queryKey: inspectionKeys.task(taskId),
    queryFn: () => getTaskInspections(taskId),
    enabled: enabled && Boolean(taskId),
  });
}

export function useInspection(runId: string, enabled = true) {
  return useQuery({
    queryKey: inspectionKeys.run(runId),
    queryFn: () => getInspection(runId),
    enabled: enabled && Boolean(runId),
  });
}

export function useProjectInspections(
  projectId: string,
  filters: InspectionRunFilters,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: inspectionKeys.projectRuns(projectId, filters),
    queryFn: ({ pageParam }) =>
      listProjectInspections(projectId, filters, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: enabled && Boolean(projectId),
  });
}
