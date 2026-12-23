import { useQuery } from "@tanstack/react-query";
import {
  getGaugeStudy,
  listGaugeStudies,
} from "@/fetchers/quality/gauge-studies";

// Under ["quality", workspaceId], so the QUALITY_CHANGED hint and every
// Quality write refresh them.
export const gaugeStudyKeys = {
  list: (workspaceId: string, registerItemId: string) =>
    ["quality", workspaceId, "gauge-studies", registerItemId] as const,
  one: (workspaceId: string, studyId: string) =>
    ["quality", workspaceId, "gauge-study", studyId] as const,
};

export function useGaugeStudies(
  workspaceId: string,
  registerItemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: gaugeStudyKeys.list(workspaceId, registerItemId),
    queryFn: () => listGaugeStudies(registerItemId),
    enabled: enabled && Boolean(workspaceId && registerItemId),
  });
}

export function useGaugeStudy(
  workspaceId: string,
  registerItemId: string,
  studyId: string,
) {
  return useQuery({
    queryKey: gaugeStudyKeys.one(workspaceId, studyId),
    queryFn: () => getGaugeStudy(registerItemId, studyId),
    enabled: Boolean(workspaceId && registerItemId && studyId),
    retry: false,
  });
}
