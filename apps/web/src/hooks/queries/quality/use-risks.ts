import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type FmeaListQuery,
  getFmea,
  getRisk,
  listFmeas,
  listRisks,
  type RiskListQuery,
} from "@/fetchers/quality/risks";

// Under ["quality", workspaceId], so the QUALITY_CHANGED hint and every
// Quality mutation refresh them with one prefix.
export const riskKeys = {
  risks: (workspaceId: string) => ["quality", workspaceId, "risks"] as const,
  list: (workspaceId: string, query: RiskListQuery) =>
    ["quality", workspaceId, "risks", "list", query] as const,
  risk: (workspaceId: string, riskId: string) =>
    ["quality", workspaceId, "risks", "detail", riskId] as const,
  fmeas: (workspaceId: string) => ["quality", workspaceId, "fmeas"] as const,
  fmeaList: (workspaceId: string, query: FmeaListQuery) =>
    ["quality", workspaceId, "fmeas", "list", query] as const,
  fmea: (workspaceId: string, fmeaId: string) =>
    ["quality", workspaceId, "fmeas", "detail", fmeaId] as const,
};

export function useRisks(
  workspaceId: string,
  query: RiskListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: riskKeys.list(workspaceId, query),
    queryFn: () => listRisks(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useRisk(workspaceId: string, riskId: string) {
  return useQuery({
    queryKey: riskKeys.risk(workspaceId, riskId),
    queryFn: () => getRisk(riskId),
    enabled: Boolean(workspaceId && riskId),
  });
}

export function useFmeas(
  workspaceId: string,
  query: FmeaListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: riskKeys.fmeaList(workspaceId, query),
    queryFn: () => listFmeas(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useFmea(workspaceId: string, fmeaId: string) {
  return useQuery({
    queryKey: riskKeys.fmea(workspaceId, fmeaId),
    queryFn: () => getFmea(fmeaId),
    enabled: Boolean(workspaceId && fmeaId),
  });
}
