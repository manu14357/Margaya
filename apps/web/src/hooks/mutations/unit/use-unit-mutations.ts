import type { UnitSystem } from "@margaya/apps";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateConversionInput,
  type CreateUnitInput,
  createConversion,
  createUnit,
  deleteConversion,
  deleteUnit,
  setUnitSystem,
  type UpdateUnitInput,
  updateConversion,
  updateUnit,
} from "@/fetchers/unit/unit";
import { unitKeys } from "@/hooks/queries/unit/use-units";

function useInvalidateUnits(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: unitKeys.all(workspaceId) });
}

export function useCreateUnit(workspaceId: string) {
  const invalidate = useInvalidateUnits(workspaceId);
  return useMutation({
    mutationFn: (input: CreateUnitInput) => createUnit(workspaceId, input),
    onSuccess: invalidate,
  });
}

export function useUpdateUnit(workspaceId: string) {
  const invalidate = useInvalidateUnits(workspaceId);
  return useMutation({
    mutationFn: (input: { unitId: string; json: UpdateUnitInput }) =>
      updateUnit(input.unitId, input.json),
    onSuccess: invalidate,
  });
}

export function useDeleteUnit(workspaceId: string) {
  const invalidate = useInvalidateUnits(workspaceId);
  return useMutation({
    mutationFn: (unitId: string) => deleteUnit(unitId),
    onSuccess: invalidate,
  });
}

export function useSetUnitSystem(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (system: UnitSystem) => setUnitSystem(workspaceId, system),
    onSuccess: (list) => {
      queryClient.setQueryData(unitKeys.all(workspaceId), list);
    },
  });
}

export function useCreateConversion(workspaceId: string) {
  const invalidate = useInvalidateUnits(workspaceId);
  return useMutation({
    mutationFn: (input: CreateConversionInput) =>
      createConversion(workspaceId, input),
    onSuccess: invalidate,
  });
}

export function useUpdateConversion(workspaceId: string) {
  const invalidate = useInvalidateUnits(workspaceId);
  return useMutation({
    mutationFn: (input: { conversionId: string; factor: string }) =>
      updateConversion(input.conversionId, input.factor),
    onSuccess: invalidate,
  });
}

export function useDeleteConversion(workspaceId: string) {
  const invalidate = useInvalidateUnits(workspaceId);
  return useMutation({
    mutationFn: (conversionId: string) => deleteConversion(conversionId),
    onSuccess: invalidate,
  });
}
