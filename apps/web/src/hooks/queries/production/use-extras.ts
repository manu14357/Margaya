import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type BatchStatus,
  getBatches,
  getMaterialRequests,
  getOperationExtras,
  getOrderExtras,
  getProcessSuppliers,
  getReworkRoutings,
  getSupplierProcesses,
  getTimeAnalysis,
  type MaterialRequestQuery,
} from "@/fetchers/production/extras";

// Production keys start with ["production", workspaceId], the prefix a
// production hint refreshes; supplier processes sit under ["purchasing", …]
// and rework routings under ["items", …] for the same reason.
export const extrasKeys = {
  operation: (workspaceId: string, operationId: string) =>
    ["production", workspaceId, "extras", "operation", operationId] as const,
  order: (workspaceId: string, orderId: string) =>
    ["production", workspaceId, "extras", "order", orderId] as const,
  batches: (workspaceId: string, status?: BatchStatus) =>
    ["production", workspaceId, "batches", status ?? "all"] as const,
  requests: (workspaceId: string, query: MaterialRequestQuery) =>
    ["production", workspaceId, "material-requests", query] as const,
  analysis: (workspaceId: string, query: { itemId?: string; days?: number }) =>
    ["production", workspaceId, "analysis", "time", query] as const,
  supplierProcesses: (workspaceId: string, supplierId: string) =>
    ["purchasing", workspaceId, "supplier-processes", supplierId] as const,
  processSuppliers: (workspaceId: string, processId: string) =>
    ["purchasing", workspaceId, "process-suppliers", processId] as const,
  reworks: (workspaceId: string, methodId: string) =>
    ["items", workspaceId, "methods", "reworks", methodId] as const,
};

export function useOperationExtras(
  workspaceId: string,
  operationId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: extrasKeys.operation(workspaceId, operationId),
    queryFn: () => getOperationExtras({ workspaceId, operationId }),
    enabled: Boolean(workspaceId && operationId) && enabled,
  });
}

export function useOrderExtras(
  workspaceId: string,
  orderId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: extrasKeys.order(workspaceId, orderId),
    queryFn: () => getOrderExtras(workspaceId, orderId),
    enabled: Boolean(workspaceId && orderId) && enabled,
  });
}

export function useOperationBatches(
  workspaceId: string,
  status?: BatchStatus,
  enabled = true,
) {
  return useQuery({
    queryKey: extrasKeys.batches(workspaceId, status),
    queryFn: () => getBatches(workspaceId, status),
    enabled: Boolean(workspaceId) && enabled,
    placeholderData: keepPreviousData,
  });
}

export function useMaterialRequests(
  workspaceId: string,
  query: MaterialRequestQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: extrasKeys.requests(workspaceId, query),
    queryFn: () => getMaterialRequests(workspaceId, query),
    enabled: Boolean(workspaceId) && enabled,
    placeholderData: keepPreviousData,
  });
}

export function useTimeAnalysis(
  workspaceId: string,
  query: { itemId?: string; days?: number },
  enabled = true,
) {
  return useQuery({
    queryKey: extrasKeys.analysis(workspaceId, query),
    queryFn: () => getTimeAnalysis(workspaceId, query),
    enabled: Boolean(workspaceId) && enabled,
    placeholderData: keepPreviousData,
  });
}

export function useSupplierProcesses(
  workspaceId: string,
  supplierId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: extrasKeys.supplierProcesses(workspaceId, supplierId),
    queryFn: () => getSupplierProcesses(workspaceId, supplierId),
    enabled: Boolean(workspaceId && supplierId) && enabled,
  });
}

export function useProcessSuppliers(
  workspaceId: string,
  processId: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: extrasKeys.processSuppliers(workspaceId, processId ?? ""),
    queryFn: () => getProcessSuppliers(workspaceId, processId ?? ""),
    enabled: Boolean(workspaceId && processId) && enabled,
  });
}

export function useReworkRoutings(
  workspaceId: string,
  methodId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: extrasKeys.reworks(workspaceId, methodId),
    queryFn: () => getReworkRoutings(methodId),
    enabled: Boolean(methodId) && enabled,
  });
}
