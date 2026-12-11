import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { getLot, type LotListQuery, listLots } from "@/fetchers/lots/lots";
import {
  getRecall,
  listRecalls,
  previewRecall,
  type RecallListQuery,
  traceLot,
} from "@/fetchers/lots/recalls";
import { HttpError } from "@/lib/http-error";

// Every Lots key starts with ["lots", workspaceId]: the LOTS_CHANGED and
// STOCK_CHANGED hints refetch whatever is open under it.

export const lotKeys = {
  all: (workspaceId: string) => ["lots", workspaceId],
  list: (workspaceId: string, query: LotListQuery) => [
    ...lotKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, lotId: string) => [
    ...lotKeys.all(workspaceId),
    "one",
    lotId,
  ],
  trace: (workspaceId: string, lotId: string) => [
    ...lotKeys.all(workspaceId),
    "trace",
    lotId,
  ],
  recalls: (workspaceId: string, query: RecallListQuery) => [
    ...lotKeys.all(workspaceId),
    "recalls",
    query,
  ],
  recall: (workspaceId: string, recallId: string) => [
    ...lotKeys.all(workspaceId),
    "recall",
    recallId,
  ],
  preview: (workspaceId: string, lotIds: readonly string[]) => [
    ...lotKeys.all(workspaceId),
    "recall-preview",
    [...lotIds].sort(),
  ],
};

/** A missing or forbidden record stays so; only a lost answer is asked again. */
const retry = (count: number, error: Error) =>
  !(error instanceof HttpError && error.status < 500) && count < 2;

export function useLots(
  workspaceId: string,
  query: LotListQuery,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: lotKeys.list(workspaceId, query),
    queryFn: ({ pageParam }) => listLots(workspaceId, query, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useLot(workspaceId: string, lotId: string) {
  return useQuery({
    queryKey: lotKeys.one(workspaceId, lotId),
    queryFn: () => getLot({ workspaceId, lotId }),
    enabled: Boolean(workspaceId && lotId),
    retry,
  });
}

export function useLotTrace(
  workspaceId: string,
  lotId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: lotKeys.trace(workspaceId, lotId),
    queryFn: () => traceLot({ workspaceId, lotId }),
    enabled: enabled && Boolean(workspaceId && lotId),
    retry,
  });
}

export function useRecalls(workspaceId: string, query: RecallListQuery) {
  return useInfiniteQuery({
    queryKey: lotKeys.recalls(workspaceId, query),
    queryFn: ({ pageParam }) => listRecalls(workspaceId, query, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

export function useRecall(workspaceId: string, recallId: string) {
  return useQuery({
    queryKey: lotKeys.recall(workspaceId, recallId),
    queryFn: () => getRecall({ workspaceId, recallId }),
    enabled: Boolean(workspaceId && recallId),
    retry,
  });
}

/** What a recall of these lots would reach, before it is opened. */
export function useRecallPreview(
  workspaceId: string,
  lotIds: readonly string[],
  enabled: boolean,
) {
  return useQuery({
    queryKey: lotKeys.preview(workspaceId, lotIds),
    queryFn: () => previewRecall(workspaceId, [...lotIds]),
    enabled: enabled && lotIds.length > 0,
    retry,
  });
}
