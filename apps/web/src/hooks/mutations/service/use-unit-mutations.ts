import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateUnitInput,
  changeUnitStatus,
  createUnit,
  deleteUnit,
  dropUnitAsset,
  giveUnitAsset,
  type ImportUnitsInput,
  importUnits,
  type MoveUnitInput,
  moveUnit,
  type UnitAssetInput,
  type UnitStatusInput,
  type UpdateUnitInput,
  updateUnit,
} from "@/fetchers/service/units";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { unitKeys } from "@/hooks/queries/service/use-units";

/** Lists, pages and the history all show what a unit is now. */
function useServiceChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of [["service", workspaceId], appRecordKeys.all]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

export function useCreateUnit(workspaceId: string) {
  return useMutation({
    mutationFn: (input: CreateUnitInput) => createUnit(workspaceId, input),
    onSuccess: useServiceChanged(workspaceId),
  });
}

export function useImportUnits(workspaceId: string) {
  const changed = useServiceChanged(workspaceId);
  return useMutation({
    mutationFn: (input: ImportUnitsInput) => importUnits(workspaceId, input),
    onSuccess: (report) => {
      if (report.committed) changed();
    },
  });
}

export function useUnitMutations(workspaceId: string, unitId: string) {
  const queryClient = useQueryClient();
  const changed = useServiceChanged(workspaceId);
  const ref = { workspaceId, unitId };
  // The answer is the unit as it is now: the page shows it at once.
  const onSuccess = (unit: unknown) => {
    queryClient.setQueryData(unitKeys.one(workspaceId, unitId), unit);
    changed();
  };
  return {
    update: useMutation({
      mutationFn: (input: UpdateUnitInput) => updateUnit(ref, input),
      onSuccess,
    }),
    move: useMutation({
      mutationFn: (input: MoveUnitInput) => moveUnit(ref, input),
      onSuccess,
    }),
    status: useMutation({
      mutationFn: (input: UnitStatusInput) => changeUnitStatus(ref, input),
      onSuccess,
    }),
    giveAsset: useMutation({
      mutationFn: (input: UnitAssetInput) => giveUnitAsset(ref, input),
      onSuccess,
    }),
    dropAsset: useMutation({
      mutationFn: () => dropUnitAsset(ref),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: () => deleteUnit(ref),
      onSuccess: changed,
    }),
  };
}
export type UnitMutations = ReturnType<typeof useUnitMutations>;
