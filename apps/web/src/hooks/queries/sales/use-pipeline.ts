import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getOpportunity,
  getPipeline,
  listPipelineRequests,
  type PipelineQuery,
} from "@/fetchers/sales/pipeline";

export const pipelineKeys = {
  all: (workspaceId: string) => ["sales", workspaceId, "pipeline"],
  one: (workspaceId: string, taskId: string) => [
    ...pipelineKeys.all(workspaceId),
    "one",
    taskId,
  ],
  requests: (workspaceId: string) => [
    ...pipelineKeys.all(workspaceId),
    "requests",
  ],
};

export function usePipeline(workspaceId: string, query: PipelineQuery) {
  return useQuery({
    queryKey: [...pipelineKeys.all(workspaceId), "board", query],
    queryFn: () => getPipeline(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

export function useOpportunity(
  workspaceId: string,
  taskId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: pipelineKeys.one(workspaceId, taskId),
    queryFn: () => getOpportunity(workspaceId, taskId),
    enabled: enabled && Boolean(workspaceId && taskId),
  });
}

export function usePipelineRequests(workspaceId: string, enabled: boolean) {
  return useQuery({
    queryKey: pipelineKeys.requests(workspaceId),
    queryFn: () => listPipelineRequests(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}
