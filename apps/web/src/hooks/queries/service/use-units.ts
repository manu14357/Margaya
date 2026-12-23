import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  getUnit,
  listUnits,
  type UnitListQuery,
} from "@/fetchers/service/units";
import { HttpError } from "@/lib/http-error";

// Under ["service", workspaceId]: the SERVICE_CHANGED hint refetches
// whatever is open.

export const unitKeys = {
  all: (workspaceId: string) => ["service", workspaceId, "units"],
  list: (workspaceId: string, query: UnitListQuery) => [
    ...unitKeys.all(workspaceId),
    "list",
    query,
  ],
  options: (workspaceId: string, query: UnitListQuery) => [
    ...unitKeys.all(workspaceId),
    "options",
    query,
  ],
  one: (workspaceId: string, unitId: string) => [
    ...unitKeys.all(workspaceId),
    "one",
    unitId,
  ],
};

export function useUnits(workspaceId: string, query: UnitListQuery) {
  return useInfiniteQuery({
    queryKey: unitKeys.list(workspaceId, query),
    queryFn: ({ pageParam }) => listUnits(workspaceId, query, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

/** The first matches, for a picker. */
export function useUnitOptions(
  workspaceId: string,
  query: UnitListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: unitKeys.options(workspaceId, query),
    queryFn: () => listUnits(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useUnit(workspaceId: string, unitId: string | null) {
  return useQuery({
    queryKey: unitKeys.one(workspaceId, unitId ?? ""),
    queryFn: () => getUnit({ workspaceId, unitId: unitId ?? "" }),
    enabled: Boolean(workspaceId && unitId),
    // A missing or forbidden unit stays so.
    retry: (count, error) =>
      !(error instanceof HttpError && error.status < 500) && count < 2,
  });
}
