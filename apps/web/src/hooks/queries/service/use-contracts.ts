import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type ContractQuery,
  getContract,
  listContracts,
} from "@/fetchers/service/contracts";
import {
  jobSignatureImage,
  listReturnLimits,
  listVans,
} from "@/fetchers/service/field";
import { listPlans, type PlanQuery } from "@/fetchers/service/plans";
import { HttpError } from "@/lib/http-error";

// Under ["service", workspaceId]: the SERVICE_CHANGED hint refetches
// whatever is open.

export const contractKeys = {
  all: (workspaceId: string) => ["service", workspaceId, "contracts"],
  list: (workspaceId: string, query: ContractQuery) => [
    ...contractKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, contractId: string) => [
    ...contractKeys.all(workspaceId),
    "one",
    contractId,
  ],
};

export const planKeys = {
  all: (workspaceId: string) => ["service", workspaceId, "plans"],
  list: (workspaceId: string, query: PlanQuery) => [
    ...planKeys.all(workspaceId),
    "list",
    query,
  ],
};

export const fieldKeys = {
  vans: (workspaceId: string) => ["service", workspaceId, "vans"],
  limits: (workspaceId: string) => ["service", workspaceId, "return-limits"],
  signature: (workspaceId: string, jobId: string, signedAt: string) => [
    "service",
    workspaceId,
    "signature",
    jobId,
    signedAt,
  ],
};

/** A job's drawn signature; the key changes whenever it is signed again. */
export function useJobSignatureImage(
  workspaceId: string,
  jobId: string,
  signedAt: string | null,
) {
  return useQuery({
    queryKey: fieldKeys.signature(workspaceId, jobId, signedAt ?? ""),
    queryFn: () => jobSignatureImage({ workspaceId, jobId }),
    enabled: Boolean(signedAt),
    staleTime: Number.POSITIVE_INFINITY,
    retry: keepRefusals,
  });
}

const keepRefusals = (count: number, error: unknown) =>
  !(error instanceof HttpError && error.status < 500) && count < 2;

export function useContracts(
  workspaceId: string,
  query: ContractQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: contractKeys.list(workspaceId, query),
    queryFn: () => listContracts(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useContract(workspaceId: string, contractId: string) {
  return useQuery({
    queryKey: contractKeys.one(workspaceId, contractId),
    queryFn: () => getContract({ workspaceId, contractId }),
    enabled: Boolean(workspaceId && contractId),
    retry: keepRefusals,
  });
}

export function usePlans(
  workspaceId: string,
  query: PlanQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: planKeys.list(workspaceId, query),
    queryFn: () => listPlans(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useVans(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: fieldKeys.vans(workspaceId),
    queryFn: () => listVans(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useReturnLimits(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: fieldKeys.limits(workspaceId),
    queryFn: () => listReturnLimits(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}
