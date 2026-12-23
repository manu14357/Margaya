import { useQuery } from "@tanstack/react-query";
import getPlantSummary, {
  type PlantSummary,
} from "@/fetchers/home/get-plant-summary";

export type { PlantSummary };

/** Refetched by module hints (components/home/plant-realtime.ts). */
export function plantSummaryQueryKey(workspaceId: string) {
  return ["plant-summary", workspaceId] as const;
}

/**
 * The plant dashboard's counts. Live through the workspace hints; the
 * minute refetch only catches the day turning over and missed hints.
 */
function usePlantSummary({
  workspaceId,
  enabled = true,
}: {
  workspaceId: string;
  enabled?: boolean;
}) {
  return useQuery({
    queryKey: plantSummaryQueryKey(workspaceId),
    queryFn: () => getPlantSummary(workspaceId),
    enabled: enabled && Boolean(workspaceId),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export default usePlantSummary;
