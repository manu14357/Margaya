import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  findFloorParts,
  findOnFloor,
  getDispatchBoard,
  getEstimateDraft,
  getJob,
  getJobCosts,
  getServiceSettings,
  getTaskJob,
  listJobs,
  type ServiceJobQuery,
} from "@/fetchers/service/jobs";
import { HttpError } from "@/lib/http-error";

// Under ["service", workspaceId]: the SERVICE_CHANGED hint refetches
// whatever is open.

export const jobKeys = {
  all: (workspaceId: string) => ["service", workspaceId, "jobs"],
  list: (workspaceId: string, query: ServiceJobQuery) => [
    ...jobKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, jobId: string) => [
    ...jobKeys.all(workspaceId),
    "one",
    jobId,
  ],
  costs: (workspaceId: string, jobId: string) => [
    ...jobKeys.one(workspaceId, jobId),
    "costs",
  ],
  task: (workspaceId: string, taskId: string) => [
    ...jobKeys.all(workspaceId),
    "task",
    taskId,
  ],
  dispatch: (workspaceId: string, from: string, days: number) => [
    "service",
    workspaceId,
    "dispatch",
    from,
    days,
  ],
  settings: (workspaceId: string) => ["service", workspaceId, "settings"],
};

/** A missing or forbidden record stays so. */
const retry = (count: number, error: unknown) =>
  !(error instanceof HttpError && error.status < 500) && count < 2;

export function useJobs(
  workspaceId: string,
  query: ServiceJobQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: jobKeys.list(workspaceId, query),
    queryFn: () => listJobs(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useJob(workspaceId: string, jobId: string) {
  return useQuery({
    queryKey: jobKeys.one(workspaceId, jobId),
    queryFn: () => getJob({ workspaceId, jobId }),
    enabled: Boolean(workspaceId && jobId),
    retry,
  });
}

export function useJobCosts(
  workspaceId: string,
  jobId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: jobKeys.costs(workspaceId, jobId),
    queryFn: () => getJobCosts({ workspaceId, jobId }),
    enabled,
    retry,
  });
}

/** The job whose card a task is; null for any other task. */
export function useTaskJob(
  workspaceId: string,
  taskId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: jobKeys.task(workspaceId, taskId),
    queryFn: () => getTaskJob(workspaceId, taskId),
    enabled: enabled && Boolean(workspaceId && taskId),
    retry,
  });
}

/** What the estimate's email says until someone changes it; asked each time. */
export function useEstimateDraft(
  workspaceId: string,
  jobId: string,
  locale: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...jobKeys.one(workspaceId, jobId), "estimate-draft", locale],
    queryFn: () => getEstimateDraft({ workspaceId, jobId }, locale),
    enabled,
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
    retry,
  });
}

export function useDispatchBoard(
  workspaceId: string,
  from: string,
  days: number,
) {
  return useQuery({
    queryKey: jobKeys.dispatch(workspaceId, from, days),
    queryFn: () => getDispatchBoard(workspaceId, { from, days }),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

export function useServiceSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: jobKeys.settings(workspaceId),
    queryFn: () => getServiceSettings(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

/** Jobs, units and customers a typed or scanned text names. */
export function useFloorFind(workspaceId: string, q: string) {
  return useQuery({
    queryKey: ["service", workspaceId, "floor-find", q],
    queryFn: () => findOnFloor(workspaceId, q),
    enabled: Boolean(workspaceId && q),
    retry,
  });
}

/** Items for a job's lines; the first ones while nothing is typed. */
export function useFloorParts(workspaceId: string, q: string, enabled = true) {
  return useQuery({
    queryKey: ["service", workspaceId, "floor-parts", q],
    queryFn: () => findFloorParts(workspaceId, q),
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
    retry,
  });
}
