import { useQuery } from "@tanstack/react-query";
import { listUnits } from "@/fetchers/unit/unit";

export const unitKeys = {
  all: (workspaceId: string) => ["units", workspaceId] as const,
};

/** Units and conversions; the first read seeds the standard list. */
export function useUnits(workspaceId: string | undefined) {
  return useQuery({
    queryKey: unitKeys.all(workspaceId ?? ""),
    queryFn: () => listUnits(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
    staleTime: 5 * 60 * 1000,
  });
}
