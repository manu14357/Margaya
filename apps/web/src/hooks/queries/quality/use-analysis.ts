import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getCalibrationImpact,
  getSpcChart,
  listSpcCharacteristics,
} from "@/fetchers/quality/analysis";

// Under ["quality", workspaceId], so a new measurement or calibration
// refreshes them with the rest of Quality.

export function useSpcCharacteristics(workspaceId: string, q: string) {
  return useQuery({
    queryKey: ["quality", workspaceId, "spc", "list", q],
    queryFn: () => listSpcCharacteristics(workspaceId, q),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

/** One characteristic's chart; another number of lots keeps the drawn one. */
export function useSpcChart(
  workspaceId: string,
  query: { familyId: string; key: string; lots: number },
) {
  return useQuery({
    queryKey: ["quality", workspaceId, "spc", "chart", query],
    queryFn: () => getSpcChart(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useCalibrationImpact(
  workspaceId: string,
  registerItemId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["quality", workspaceId, "calibration-impact", registerItemId],
    queryFn: () => getCalibrationImpact(registerItemId),
    enabled: enabled && Boolean(workspaceId && registerItemId),
  });
}
