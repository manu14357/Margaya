import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  getReturn,
  listReturns,
  type ReturnListQuery,
} from "@/fetchers/service/returns";
import { HttpError } from "@/lib/http-error";

// Under ["service", workspaceId]: the SERVICE_CHANGED hint refetches
// whatever is open.

export const returnKeys = {
  all: (workspaceId: string) => ["service", workspaceId, "returns"],
  list: (workspaceId: string, query: ReturnListQuery) => [
    ...returnKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, returnId: string) => [
    ...returnKeys.all(workspaceId),
    "one",
    returnId,
  ],
};

export function useReturns(workspaceId: string, query: ReturnListQuery) {
  return useInfiniteQuery({
    queryKey: returnKeys.list(workspaceId, query),
    queryFn: ({ pageParam }) => listReturns(workspaceId, query, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

export function useReturn(workspaceId: string, returnId: string) {
  return useQuery({
    queryKey: returnKeys.one(workspaceId, returnId),
    queryFn: () => getReturn({ workspaceId, returnId }),
    enabled: Boolean(workspaceId && returnId),
    // A missing or forbidden return stays so.
    retry: (count, error) =>
      !(error instanceof HttpError && error.status < 500) && count < 2,
  });
}
