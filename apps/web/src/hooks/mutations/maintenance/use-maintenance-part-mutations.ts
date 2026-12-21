import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AddMaintenancePartInput,
  addMaintenancePart,
  type IssueMaintenancePartInput,
  issueMaintenancePart,
  type MaintenancePartList,
  type PartOwner,
  type ReturnMaintenancePartInput,
  removeMaintenancePart,
  returnMaintenancePart,
  type UpdateMaintenancePartInput,
  updateMaintenancePart,
} from "@/fetchers/maintenance/parts";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { maintenancePartKeys } from "@/hooks/queries/maintenance/use-maintenance-parts";

// Writes answer the refreshed list, which goes straight into the cache.
// Reservations and stock move with them: those refresh too.
function useSettle(owner: PartOwner) {
  const queryClient = useQueryClient();
  const history = () => {
    if (owner.kind !== "order") return;
    void queryClient.invalidateQueries({
      queryKey: appRecordKeys.history("maintenance_order", owner.id),
    });
  };
  return {
    list: (list: MaintenancePartList) => {
      history();
      queryClient.setQueryData(maintenancePartKeys.list(owner), list);
      void queryClient.invalidateQueries({
        queryKey: ["maintenance", "reserved"],
      });
    },
    stock: () => {
      history();
      void queryClient.invalidateQueries({
        queryKey: maintenancePartKeys.list(owner),
      });
      void queryClient.invalidateQueries({
        queryKey: ["maintenance", "reserved"],
      });
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
  };
}

export function useMaintenancePartMutations(owner: PartOwner) {
  const settle = useSettle(owner);
  return {
    add: useMutation({
      mutationFn: (input: AddMaintenancePartInput) =>
        addMaintenancePart(owner, input),
      onSuccess: settle.list,
    }),
    update: useMutation({
      mutationFn: ({
        partId,
        input,
      }: {
        partId: string;
        input: UpdateMaintenancePartInput;
      }) => updateMaintenancePart(owner, partId, input),
      onSuccess: settle.list,
    }),
    remove: useMutation({
      mutationFn: (partId: string) => removeMaintenancePart(owner, partId),
      onSuccess: settle.list,
    }),
    issue: useMutation({
      mutationFn: ({
        partId,
        input,
      }: {
        partId: string;
        input: IssueMaintenancePartInput;
      }) => issueMaintenancePart(owner.id, partId, input),
      onSuccess: settle.stock,
    }),
    bringBack: useMutation({
      mutationFn: ({
        partId,
        input,
      }: {
        partId: string;
        input: ReturnMaintenancePartInput;
      }) => returnMaintenancePart(owner.id, partId, input),
      onSuccess: settle.stock,
    }),
  };
}
export type MaintenancePartMutations = ReturnType<
  typeof useMaintenancePartMutations
>;
